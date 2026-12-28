import { chatText } from '../../shared/canvasChatCopy'
import { APICallError, InvalidToolArgumentsError, NoSuchToolError, UnsupportedFunctionalityError,
  type CoreMessage, type ToolCallPart, type ToolSet } from 'ai'
import { asksForCanvasFile, requestsWorkspaceOutput } from '../../shared/canvasFileRequest'
import type { NativeCanvasResult } from '../../shared/nativeCanvas'
import type { ScriptRouting } from '../../shared/scriptRouting'
import { capAgentHistory, maxStepsForSkill } from '../agentChatHarness'
import { runAgentLoop } from '../agentLoop'
import type { CanvasMcpClient } from '../nativeCanvas/mcpClient'
import { directCanvasModel } from './model'
import { CanvasOperations, directCanvasTools } from './operations'
import { directToolFailure } from './toolError'

export type DirectCanvasInput = {
  vendorKey: string
  modelKey: string
  message: string
  system: string
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  client: CanvasMcpClient
  plainChat: boolean
  signal: AbortSignal
  onDelta: (delta: string) => void
  onStatus: (label: string) => void
  reasoningEffort?: string
  expectsDelivery?: boolean
  scriptRouting?: ScriptRouting
}

const maxSteps = maxStepsForSkill('workbench.generation.canvas-planner')
const maxText = 96_000
type Model = ReturnType<typeof directCanvasModel>
type Usage = NonNullable<NativeCanvasResult['usage']>
class TurnError extends Error {}

// Never forward the provider error (it can contain URL credentials, headers, a
// copy of the input, or an arbitrary response body) to chat or persistent logs.
function modelError(error: unknown, timedOut: boolean, withTools: boolean, priorToolCalls: boolean) {
  if (timedOut) return new Error(chatText('直连模型响应超时，请检查网络或更换模型。', 'The model timed out. Check your connection or switch models.'))
  if (error instanceof TurnError) return error
  if (InvalidToolArgumentsError.isInstance(error) || NoSuchToolError.isInstance(error)) {
    return new Error(chatText('模型返回了无效的工具调用，本批未执行。请检查模型的工具调用能力。', 'Invalid tool call. This batch did not run. Check whether the model supports tool calls.'))
  }
  if (UnsupportedFunctionalityError.isInstance(error)) return new Error(chatText('所选接口不支持这项请求，请检查模型和接口设置。', 'The API does not support this request. Check the model and API settings.'))
  if (APICallError.isInstance(error)) {
    const status = error.statusCode
    if (status === 401 || status === 403) return new Error(chatText('直连模型授权失败，请检查 API 密钥和模型权限。', 'Authorization failed. Check the API key and model permissions.'))
    if (status === 429) return new Error(chatText('直连模型繁忙或额度不足，请检查额度或稍后再试。', 'The model is busy or out of credits. Check your balance or retry later.'))
    const failure = withTools && directToolFailure(error, priorToolCalls)
    if (failure) return failure
    if (Number.isInteger(status)) return new Error(chatText('直连模型请求失败（HTTP {1}），请检查 API 和模型设置。', 'Request failed (HTTP {1}). Check API and model settings.', status))
  }
  return new Error(chatText('未收到完整的模型回复，请检查网络和 API 设置。', 'Incomplete reply. Check your connection and API settings.'))
}

function addUsage(total: Usage, step: Usage) {
  for (const field of ['promptTokens', 'completionTokens', 'totalTokens'] as const) {
    if (Number.isSafeInteger(step[field]) && step[field] > 0) total[field] += step[field]
  }
}

/** Let the shared SDK loop stream one reply. Its transient network retries can
 * only reissue a model request, never invoke a host tool or switch providers. */
async function readStep(input: DirectCanvasInput, config: Model, tools: ToolSet,
  messages: CoreMessage[], usage: Usage, streamText: boolean) {
  const timeout = new AbortController()
  const signal = AbortSignal.any([input.signal, timeout.signal])
  const expire = () => timeout.abort()
  const firstToken = setTimeout(expire, config.astra ? 120_000 : 45_000)
  const overall = setTimeout(expire, config.astra ? 300_000 : 180_000)
  const calls: ToolCallPart[] = []
  const unfinished = new Set<string>()
  let text = ''
  let argsLength = 0
  try {
    const stream = runAgentLoop({
      model: config.model, isAnthropic: config.isAnthropic, maxTokens: config.maxTokens,
      system: config.strictTools && !input.plainChat
        ? input.system + '\n本接口的目录查询中未使用的字段填 null。调用 oxlyc_canvas_run 时，arguments 必须是参数对象序列化一次的 JSON 字符串。'
        : input.system,
      messages, tools, abortSignal: signal,
      maxSteps: 1, repairToolCalls: false,
    }, { onError: () => {} }, { mode: 'stream' })
    for await (const part of stream.fullStream) {
      signal.throwIfAborted()
      if (part.type === 'error') throw part.error
      if (part.type === 'reasoning' || part.type === 'text-delta' || part.type.startsWith('tool-call')) clearTimeout(firstToken)
      if (part.type === 'text-delta' && part.textDelta) {
        text += part.textDelta
        if (text.length > maxText) throw new TurnError(chatText('模型回复过长，请分段处理。', 'The reply is too long. Split the task into smaller parts.'))
        if (streamText) input.onDelta(part.textDelta)
      }
      if (part.type === 'tool-call-streaming-start') unfinished.add(part.toolCallId)
      if (part.type === 'tool-call-delta') {
        argsLength += part.argsTextDelta.length
        if (argsLength > 512_000) throw new TurnError(chatText('模型返回的操作参数过长，本批未执行。', 'Tool arguments are too long. This batch did not run.'))
      }
      if (part.type === 'tool-call') {
        unfinished.delete(part.toolCallId)
        if (input.plainChat || !Object.hasOwn(tools, part.toolName)) throw new TurnError(chatText('本轮未开放该工具，本批未执行。', 'This tool is unavailable for this turn. This batch did not run.'))
        calls.push({ type: 'tool-call', toolName: part.toolName, toolCallId: part.toolCallId, args: part.args })
      }
    }
    signal.throwIfAborted()
    const reason = await stream.finishReason
    if (reason === 'length') throw new TurnError(chatText('模型回复达到长度上限，本批未执行。请分段处理。', 'The reply reached its length limit. This batch did not run. Split the task into smaller parts.'))
    if (unfinished.size || reason !== 'stop' && !(reason === 'tool-calls' && calls.length)) {
      throw new TurnError(chatText('没有收到完整的模型回复，本批未执行。', 'Incomplete reply. This batch did not run.'))
    }
    addUsage(usage, await stream.usage)
    return { calls, text }
  } catch (error) {
    input.signal.throwIfAborted()
    const timedOut = timeout.signal.aborted
    timeout.abort()
    throw modelError(error, timedOut, !input.plainChat, messages.some(item => item.role === 'tool'))
  } finally {
    clearTimeout(firstToken)
    clearTimeout(overall)
  }
}

export async function runDirectCanvas(input: DirectCanvasInput): Promise<NativeCanvasResult> {
  input.signal.throwIfAborted()
  const config = directCanvasModel(input.vendorKey, input.modelKey, input.reasoningEffort)
  const messages = capAgentHistory([...input.history.flatMap<CoreMessage>(({ role, content }) =>
    (role === 'user' || role === 'assistant') && typeof content === 'string' && content.trim() ? [{ role, content }] : []),
  { role: 'user', content: input.message }])
  while (messages[0]?.role === 'assistant') messages.shift()
  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
  const finish = (text: string): NativeCanvasResult => ({ text, ...(usage.totalTokens && { usage }) })
  const tools = await directCanvasTools(input.client, input.plainChat, config.strictTools)
  const operations = new CanvasOperations(config.strictTools, input.scriptRouting)
  const wantsFile = input.expectsDelivery || asksForCanvasFile(input.message) ||
    /(?:skill|技能)/iu.test(input.message) && requestsWorkspaceOutput(input.message) ||
    /(?:打包|导出|生成|给我|发我|制作|export|create|make).{0,32}(?:压缩包|\bzip\b|\.zip)/iu.test(input.message)
  for (let step = 0; operations.allowsStep(step, maxSteps); step++) {
    input.signal.throwIfAborted()
    input.onStatus(chatText('正在思考', 'Thinking'))
    const { text, calls } = await readStep(input, config, tools, messages, usage, !wantsFile)
    input.signal.throwIfAborted()
    if (!calls.length) {
      if (!text.trim()) throw new Error(chatText('模型未返回有效内容，请检查模型设置。', 'The model returned no usable content. Check its settings.'))
      // Without a host receipt the model cannot deliver a file or a download link.
      if (wantsFile && /已(?:为你|经|成功|帮你)*(?:导出|生成|保存|交付|写入|创建|压缩|打包|转码|剪辑|处理完)|下载(?:链接|文件)|\]\(|sandbox:|(?:file|exports)[/\\]|(?:saved|created|download)\b/iu.test(text)) {
        throw new Error(chatText('没有收到文件交付回执，本轮未确认生成文件。请检查模型的工具调用能力。', 'No file delivery receipt. Check whether the model supports tool calls.'))
      }
      if (wantsFile) input.onDelta(text)
      return finish(text)
    }
    input.onStatus(chatText('正在调用画布工具', 'Running canvas tools'))
    const stop = await operations.handle(calls, messages, input.client, input.signal, config.vision, step, step >= maxSteps)
    input.signal.throwIfAborted()
    if (stop) {
      input.onDelta(stop)
      return finish(stop)
    }
  }
  throw new Error(chatText('本轮已达操作步数上限，请先核对进度。已完成的操作会保留。', 'This turn reached the step limit. Review progress before continuing. Completed actions were kept.'))
}
