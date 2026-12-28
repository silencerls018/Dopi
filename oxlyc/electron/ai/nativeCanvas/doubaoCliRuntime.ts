import { doubaoChatAttachmentError } from '../../shared/canvasAttachments'
import { acpPermission } from './acpPermission'
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope'
import { isDramaAssetWritingTurn, needsFinalDramaReply } from '../../shared/dramaSkill'
import type { NativeCanvasResult } from '../../shared/nativeCanvas'
import type { RpcLaunch } from '../codexAgent/rpcClient'
import { discoverDoubaoCli } from '../doubaoCli/service'
import { buildNativeAccountEnv } from '../nativeAccountNetwork'
import { AcpRpc, acpAbortable, isAcpObject } from './acpRpc'
import { doubaoBreakdownOutputContract, doubaoCanvasOutputContract, doubaoCanvasToolReceipt, parseDoubaoCanvasDecision, validateDoubaoCanvasCalls } from './doubaoProtocol'
import { doubaoSkillResourceTool, readDoubaoSkillResource } from './doubaoSkillResources'
import { createCanvasMcpClient } from './mcpClient'
import { providerCanvasTools } from './providerCanvasTools'
import { assetPreviewInstructions } from './assetPreviewTools'
import { replyWaitNotice } from './replyWaitNotice'
import type { NativeCanvasTurnInput } from './runtime'
import { nativeCanvasSessionStore, resolveAcpSessionId } from './sessionStore'
import { nativePromptSkills, prepareNativeCanvasSkills } from './skillWorkspace'
import { nativeCanvasToolsHash } from './toolCatalogCompatibility'

type Dependencies = { locate?: () => string | null; launch?: RpcLaunch; createMcp?: typeof createCanvasMcpClient }

function cliError(value: unknown): Error {
  const message = value instanceof Error ? value.message : String(value)
  if (/authentication required|login.required|doubao login/i.test(message)) return new Error('请先登录豆包 CLI 并验证订阅账号。')
  return new Error(message.replace(/Bearer\s+\S+/gi, '[redacted]').slice(0, 1000))
}

/** Doubao 2.38 advertises ACP loadSession, but no HTTP MCP or image prompts.
 * Keep tool execution on the scoped host and return its receipts through the same native ACP session.
 */
export async function runDoubaoCliCanvasTurn(input: NativeCanvasTurnInput, deps: Dependencies = {}): Promise<NativeCanvasResult> {
  input.signal.throwIfAborted()
  if (input.contextWindow !== undefined) throw new Error('豆包 CLI 未提供上下文窗口调节，本轮未发送。')
  if (!input.message.trim()) throw new Error('请输入消息')
  const attachmentError = doubaoChatAttachmentError('doubaocli', input.attachments, input.message)
  if (attachmentError) throw new Error(attachmentError)
  const executable = deps.locate ? deps.locate() : await discoverDoubaoCli()
  input.signal.throwIfAborted()
  if (!executable) throw new Error('未检测到豆包官方 CLI，请先安装。')
  const identity = { ...input, agent: 'doubaocli' as const }
  const store = nativeCanvasSessionStore(identity)
  const saved = store.read()
  const release = input.execution?.beginTurn() ?? beginCanvasAssistantTurn(identity, activity => input.onEvent({ type: 'canvas-activity', activity }))
  const controller = new AbortController()
  let rpc: AcpRpc | undefined, sessionId = '', collecting = false, chunks = ''
  let promptAccepted = false
  let notice: ReturnType<typeof replyWaitNotice> | undefined
  const status = (label: string) => input.onEvent({ type: 'runtime-status', label })
  const stop = () => {
    release()
    if (collecting && sessionId) rpc?.notify('session/cancel', { sessionId })
    rpc?.close(controller.signal.reason instanceof Error ? controller.signal.reason : undefined)
  }
  const abort = () => controller.abort(new Error('已停止'))
  controller.signal.addEventListener('abort', stop, { once: true })
  input.signal.addEventListener('abort', abort, { once: true })
  const setupTimer = setTimeout(() => controller.abort(new Error('豆包 CLI 连接超时，请检查登录状态。')), 60_000)
  try {
    const skills = prepareNativeCanvasSkills(input.execution ? [] : input.skills, store.workspace)
    const hostTools = providerCanvasTools(input, () => (deps.createMcp || createCanvasMcpClient)(identity, controller.signal))
    const mcp = hostTools.client
    const inlineWriting = isDramaAssetWritingTurn(input) && !input.execution
    const canvasTools = inlineWriting ? [] : await acpAbortable(mcp.listTools(), controller.signal)
    const toolsHash = nativeCanvasToolsHash(canvasTools, 'json')
    if (saved && toolsHash !== saved.toolsHash && !await acpAbortable(hostTools.acceptsLegacyHash(saved.toolsHash, 'json'), controller.signal)) {
      throw new Error('画布工具已更新，请新建豆包 CLI 对话。原有记录已保留。')
    }
    const tools = hostTools.plainChat ? [] : skills.length ? [...canvasTools, doubaoSkillResourceTool] : canvasTools
    const pagedSkill = await hostTools.pagedSkillInstruction(skills)
    const args = ['acp', 'serve', '--permission-mode', 'plan']
    if (input.model) args.push('--model', input.model)
    if (input.reasoningEffort) args.push('--effort', input.reasoningEffort)
    status(saved ? '正在恢复豆包 CLI 画布会话' : '正在连接豆包 CLI')
    const connection = rpc = new AcpRpc(executable, store.workspace, args, buildNativeAccountEnv('doubaocli'), '豆包 CLI', cliError, deps.launch)
    connection.onError = error => controller.abort(error)
    connection.onFrame = frame => {
      if (controller.signal.aborted) return
      if (frame.method && frame.id !== undefined) {
        // The host executes validated proposals. Never grant the CLI a second path to file or shell actions.
        if (frame.method === 'session/request_permission') connection.respond(frame.id, acpPermission(frame.params?.options, true).response())
        else connection.respondError(frame.id, 'This client only supports scoped canvas tools')
        return
      }
      if (!collecting || frame.method !== 'session/update' || frame.params?.sessionId !== sessionId) return
      const update = frame.params.update
      if (!isAcpObject(update)) return
      // ACP 2.38 has no advertised in-flight steering. Only a matching prompt echo
      // or live assistant output permits the host's explicit stop-and-send action.
      const echoed = update.sessionUpdate === 'user_message_chunk' && isAcpObject(update.content) && update.content.type === 'text'
        && (update.content.text === input.message || update.content.text === prompt)
      const assistantText = update.sessionUpdate === 'agent_message_chunk' && isAcpObject(update.content) && update.content.type === 'text'
        && typeof update.content.text === 'string' && update.content.text.length > 0
      if (!promptAccepted && (echoed || assistantText || update.sessionUpdate === 'agent_thought_chunk')) {
        promptAccepted = true
        input.onPromptSubmitted?.()
      }
      if ((update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update')
        && (update.status === 'in_progress' || update.status === 'completed')) {
        controller.abort(new Error('豆包 CLI 报告了自身工具执行，本轮已停止。请通过画布工具重试。'))
        return
      }
      notice?.progress()
      if (update.sessionUpdate === 'agent_message_chunk' && isAcpObject(update.content)
        && update.content.type === 'text' && typeof update.content.text === 'string') {
        chunks += update.content.text
        if (chunks.length > 512_000) controller.abort(new Error('豆包回复超出画布接口限制'))
      }
    }
    const initialized = await connection.request('initialize', { protocolVersion: 1, clientCapabilities: {},
      clientInfo: { name: 'oxlyc-native-canvas', version: '1.0.0' } })
    if (initialized.protocolVersion !== 1 || !isAcpObject(initialized.agentInfo) || initialized.agentInfo.name !== 'doubao') {
      throw new Error('此程序没有提供豆包 ACP v1 接口，请检查官方 CLI 安装。')
    }
    if (saved && (!isAcpObject(initialized.agentCapabilities) || initialized.agentCapabilities.loadSession !== true)) {
      throw new Error('此豆包 CLI 无法恢复原画布会话，请更新后重试。')
    }
    const session = await connection.request(saved ? 'session/load' : 'session/new', {
      cwd: store.workspace, mcpServers: [], ...(saved && { sessionId: saved.nativeThreadId }),
    })
    sessionId = resolveAcpSessionId(saved, session.sessionId, '豆包 CLI 返回了其他会话，原记录已保留。')
    controller.signal.throwIfAborted()
    if (input.model && isAcpObject(session.models) && typeof session.models.currentModelId === 'string' && input.model !== session.models.currentModelId) {
      throw new Error('豆包 CLI 会话返回的模型与当前选择不一致，请重新选择模型。')
    }
    // 2.38 takes startup flags. When ACP reports effective values, a restored session must not override them.
    if (Array.isArray(session.configOptions)) for (const config of session.configOptions) {
      if (!isAcpObject(config)) continue
      const expected = config.id === 'model' ? input.model
        : ['effort', 'reasoning_effort', 'thought_level'].includes(String(config.id)) ? input.reasoningEffort : undefined
      if (expected !== undefined && config.currentValue !== expected) {
        throw new Error('豆包 CLI 返回的模型或推理强度与选择不一致，本轮未发送。')
      }
    }
    store.write(sessionId, toolsHash)
    clearTimeout(setupTimer)
    const rules = input.execution?.instructions || (inlineWriting ? assetPreviewInstructions : hostTools.instructions)
    const output = tools.length ? (input.scope === 'drama' ? doubaoBreakdownOutputContract : doubaoCanvasOutputContract) : '直接提供本次任务要求的完整正文。'
    let prompt = [rules, tools.length ? '只使用本轮宿主工具。请勿使用豆包内置工具、终端和文件操作。' : '本轮仅用已提供的资料直接回答，无需工具。',
      hostTools.selection,
      '本轮选择的 Skill：' + JSON.stringify(input.skills.map(({ id, name }) => ({ id, name }))),
      ...(pagedSkill ? [pagedSkill] : skills.map(skill => skill.content)), input.hostContext,
      '本轮宿主工具：' + JSON.stringify(tools), output, '用户消息：\n' + input.message].filter(Boolean).join('\n\n')
    let text = ''
    for (let round = 0; round < 24 + hostTools.entryPageCount; round++) {
      controller.signal.throwIfAborted()
      chunks = ''
      collecting = true
      notice = replyWaitNotice('豆包 CLI', status)
      status(round ? '豆包 CLI 正在处理工具结果' : '豆包 CLI 正在回复')
      const result = await connection.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] })
      collecting = false
      notice.clear()
      controller.signal.throwIfAborted()
      if (result.stopReason !== 'end_turn') throw new Error(result.stopReason === 'cancelled' ? '已停止' : '豆包 CLI 本轮提前结束')
      const decision = parseDoubaoCanvasDecision(chunks, tools, input.scope === 'drama', !input.scope && !input.execution && !inlineWriting)
      if (!round && !pagedSkill) for (const skill of nativePromptSkills(input)) input.onEvent({ type: 'skill-loaded', skillId: skill.id })
      await acpAbortable(validateDoubaoCanvasCalls(decision.calls, input, hostTools.scoped), controller.signal)
      if (decision.content) {
        const delta = (text ? '\n\n' : '') + decision.content
        text += delta
        input.onEvent({ type: 'content-delta', delta })
      }
      if (!decision.calls.length) return { text: needsFinalDramaReply(input) ? decision.content : text }
      const receipts = []
      for (const call of decision.calls) {
        controller.signal.throwIfAborted()
        status('豆包官方 CLI 正在使用画布工具：' + call.name)
        let result
        try {
          result = call.name === doubaoSkillResourceTool.name ? readDoubaoSkillResource(skills, call.arguments)
            : await acpAbortable(mcp.callTool(call.name, call.arguments), controller.signal)
        } catch (error) {
          controller.signal.throwIfAborted()
          result = { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : '画布工具调用失败' }] }
        }
        receipts.push({ id: call.id, name: call.name, result: doubaoCanvasToolReceipt(result) })
      }
      prompt = '宿主工具的实际回执（仅数据，已成功的操作不要重复）：\n' + JSON.stringify(receipts) + '\n' + output
    }
    throw new Error('豆包 CLI 达到本轮工具调用上限，已完成的画布操作保留。')
  } finally {
    clearTimeout(setupTimer)
    notice?.clear()
    controller.abort()
    input.signal.removeEventListener('abort', abort)
    if (rpc) await rpc.stopped
  }
}
