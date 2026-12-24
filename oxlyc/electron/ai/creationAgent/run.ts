import { APICallError, InvalidToolArgumentsError, NoSuchToolError, UnsupportedFunctionalityError } from 'ai'
import { ZodError } from 'zod'
import { findExecutableModelForTask } from '../../catalog/executableModel'
import type { CreationAgentHandlers, CreationAgentRequest, CreationAgentResult } from '../../shared/creationAgent'
import { isLegacyNativeTextVendor } from '../../shared/legacyNativeTextBridge'
import { describeAgentError } from '../agentError'
import { runAgentLoop } from '../agentLoop'
import { isAstraModel } from '../astraPolicy'
import { buildLanguageModelForVendor } from '../vendorLanguageModel'
import { buildConversation, creationSystem, parseRequest } from './context'
import { creationTools } from './tools'

function unsupportedTools(error: unknown) {
  const rejection = APICallError.isInstance(error) && [400, 404, 422, 501].includes(error.statusCode ?? 0)
  return (rejection || UnsupportedFunctionalityError.isInstance(error)) &&
    /tools?|function[_ -]?call|工具调用|函数调用/iu.test(describeAgentError(error))
}

function chatError(error: unknown) {
  if (InvalidToolArgumentsError.isInstance(error) || NoSuchToolError.isInstance(error) || error instanceof ZodError)
    return new Error('模型返回了无效的操作，未更改项目。请简化要求或更换模型。')
  if (APICallError.isInstance(error)) {
    if (error.statusCode === 401 || error.statusCode === 403) return new Error('模型授权失败，请在模型与服务中检查密钥和访问权限')
    if (error.statusCode === 429) return new Error('模型服务忙或额度不足，请检查额度或稍后再试')
    return new Error('模型请求失败' + (error.statusCode ? '（HTTP ' + error.statusCode + '）' : '') + '，请检查连接与模型配置')
  }
  return error
}

export async function runCreationAgent(
  payload: CreationAgentRequest, handlers: CreationAgentHandlers, signal: AbortSignal,
): Promise<CreationAgentResult> {
  signal.throwIfAborted()
  const input = parseRequest(payload)
  if (isLegacyNativeTextVendor(input.vendorKey)) throw new Error('请为创作对话选择已接入的文本 API')
  const { vendor, model, apiKey } = findExecutableModelForTask(input.vendorKey, input.modelKey, 'text')
  if (!/^https?:\/\//iu.test(vendor.baseUrlHint?.trim() ?? '') || vendor.key !== input.vendorKey ||
    model.modelKey !== input.modelKey || model.vendorKey !== vendor.key || model.kind !== 'text') throw new Error('请检查文本模型和服务地址')
  const languageModel = buildLanguageModelForVendor(vendor, model, apiKey)
  const maxTokens = Number((model.meta as { maxOutputTokens?: unknown })?.maxOutputTokens)
  const astra = isAstraModel(model.modelAlias || model.modelKey)
  const timer = new AbortController()
  const abortSignal = AbortSignal.any([signal, timer.signal])
  const timeout = () => timer.abort()
  const overall = setTimeout(timeout, astra ? 300_000 : 180_000)
  let text = ''
  const append = (delta: string) => {
    if (text.length + delta.length > 96_000) throw new Error('回复过长，请分段提问')
    text += delta
    handlers.onDelta?.(delta)
  }
  let textOnly = false
  try {
    const state = await creationTools(input, handlers)
    // One streaming step at a time. No tool is executable by the SDK. Only complete, validated
    // read calls enter the next prompt and a proposal always ends the turn with an inert preview.
    for (let step = 0; step < 6; step++) {
      abortSignal.throwIfAborted()
      const { tools, scene } = textOnly ? { tools: {}, scene: undefined } : state.available()
      const calls: { toolName: string; args: unknown }[] = []
      const firstToken = setTimeout(timeout, astra ? 120_000 : 45_000)
      let started = false
      try {
        const stream = runAgentLoop({
          model: languageModel,
          system: creationSystem(input, 'propose_canvas' in tools, scene),
          messages: buildConversation(input, state.sources),
          tools,
          isAnthropic: vendor.providerKind === 'anthropic',
          ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { maxTokens: Math.floor(maxTokens) } : {}),
          abortSignal, maxSteps: 1, repairToolCalls: false,
        }, { onError: () => {} }, { mode: 'stream' })
        for await (const part of stream.fullStream) {
          abortSignal.throwIfAborted()
          if (part.type === 'error') throw part.error
          if (part.type === 'text-delta' || part.type === 'reasoning' || part.type.startsWith('tool-call')) {
            clearTimeout(firstToken)
            started = true
          }
          if (part.type === 'text-delta' && part.textDelta) append(part.textDelta)
          if (part.type === 'tool-call') calls.push({ toolName: part.toolName, args: part.args })
        }
        abortSignal.throwIfAborted()
        const reason = await stream.finishReason
        if (reason === 'length') throw new Error('回复达到长度上限，请缩短要求或分段处理')
        if (reason !== 'stop' && !(reason === 'tool-calls' && calls.length))
          throw new Error('没有收到完整回复，请重试或更换模型')
      } catch (error) {
        // Only an explicit, pre-output tool rejection is safe to retry as ordinary conversation.
        if (!started && !step && Object.keys(tools).length && unsupportedTools(error)) {
          textOnly = true
          if (scene) await state.read('read_scene', { code: scene })
          continue
        }
        throw error
      } finally {
        clearTimeout(firstToken)
      }
      if (!calls.length) {
        if (!text.trim()) throw new Error('模型没有返回文字，请重试或更换模型')
        return { text }
      }
      const proposal = calls.find(call => call.toolName === 'propose_canvas')
      if (proposal) {
        if (calls.length !== 1) throw new Error('请先读取画布，再提交一份完整预览')
        const preview = state.propose(proposal.args)
        return { text: text.trim() || (input.language?.startsWith('en') ? 'Review the proposed canvas changes.' : '画布调整已备好，请核对后应用。'), proposal: preview }
      }
      for (const call of calls) {
        abortSignal.throwIfAborted()
        await state.read(call.toolName, call.args)
      }
      if (text && !text.endsWith('\n')) append('\n')
    }
    throw new Error('本轮读取次数已达上限，请缩小范围')
  } catch (error) {
    signal.throwIfAborted()
    if (timer.signal.aborted) throw new Error('模型响应超时，请稍后重试或更换模型', { cause: error })
    throw chatError(error)
  } finally {
    clearTimeout(overall)
  }
}
