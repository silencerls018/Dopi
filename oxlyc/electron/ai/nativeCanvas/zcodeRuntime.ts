import { createHash } from 'node:crypto'
import path from 'node:path'
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope'
import { getSettingsRoot } from '../../settings/settingsRoot'
import type { NativeCanvasResult } from '../../shared/nativeCanvas'
import { acpAbortable } from './acpRpc'
import { canvasMcpTimeoutMs, createCanvasMcpClient } from './mcpClient'
import { providerCanvasTools } from './providerCanvasTools'
import { replyWaitNotice } from './replyWaitNotice'
import type { NativeCanvasTurnInput } from './runtime'
import { nativeCanvasSessionStore } from './sessionStore'
import { prepareNativeCanvasSkills } from './skillWorkspace'
import { nativeCanvasToolsHash } from './toolCatalogCompatibility'
import { TRAE_DESKTOP_SKILL_TOOL, withTraeDesktopSkills as withReadOnlySkills } from './traeDesktopSkills'
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay'
import { resolveZCodeRuntime } from './zcodeInstallation'
import { decodeZCodeModel } from './zcodeModelInventory'
import { runZCodeProtocol } from './zcodeProtocol'
import { feedbackOperation, restrictNativeTools } from './canvasToolPolicy'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments'
import { countWritingCharacters } from './workbuddyWritingTools'
import { draftSkillTool } from './draftSkillResources'

type Dependencies = {
  locate?: typeof resolveZCodeRuntime
  run?: typeof runZCodeProtocol
  beginTurn?: typeof beginCanvasAssistantTurn
  createClient?: typeof createCanvasMcpClient
}

// ZCode asks about the exact MCP tool before forwarding it to the local relay.
// This acknowledges the transport only. Attachment handles, relative paths and
// per-turn canvas permissions are still checked by the tool on every invocation.
function isScopedOperation(name: string, args: unknown, mode: NativeCanvasTurnInput['assetFeedback']) {
  if (name !== 'oxlyc_canvas_run') return [draftSkillTool, TRAE_DESKTOP_SKILL_TOOL, CANVAS_CHAT_ATTACHMENT_TOOL,
    countWritingCharacters, 'oxlyc_canvas_directory'].includes(name)
  if (!args || typeof args !== 'object' || !('name' in args) || typeof args.name !== 'string') return false
  // The directory itself validates its per-turn allowlist. Recognize this
  // transport for ordinary canvas turns even when the local shell is off.
  return mode ? feedbackOperation(mode, args.name, 'arguments' in args ? args.arguments : undefined)
    : /^oxlyc_[a-z0-9_]+$/u.test(args.name)
}

// Session IDs survive restarts. Tool permissions and the relay only live for one turn.
export async function runZCodeCanvasTurn(input: NativeCanvasTurnInput, deps: Dependencies = {}): Promise<NativeCanvasResult> {
  input.signal.throwIfAborted()
  if (!input.message.trim()) throw new Error('请输入消息')
  if (input.contextWindow !== undefined) throw new Error('ZCode 未提供可调的上下文档位，本轮未发送')
  const entry = await (deps.locate ?? resolveZCodeRuntime)()
  input.signal.throwIfAborted()
  if (!entry) throw new Error('未找到 ZCode 桌面客户端，请安装后重新检测。')
  if (!input.model) throw new Error('请从 ZCode 的可用模型中选择一个模型。')
  const model = decodeZCodeModel(input.model, input.reasoningEffort)
  const identity = { ...input, agent: 'zcode' as const }
  const store = nativeCanvasSessionStore(identity)
  const saved = store.read()
  // ZCode ties a persisted session to its original absolute cwd. Keep that directory
  // stable across project renames, separate from files supplied by an imported project.
  const { workspace } = nativeCanvasSessionStore({ ...identity, projectRoot: path.resolve(getSettingsRoot()) })
  const workspaceKey = createHash('sha256').update(JSON.stringify([
    'dopi-zcode', input.scope ?? 'canvas', input.projectId, input.canvasId, input.threadId,
  ])).digest('hex')
  const release = input.execution?.beginTurn() ?? (deps.beginTurn ?? beginCanvasAssistantTurn)(identity,
    activity => input.onEvent({ type: 'canvas-activity', activity }))
  const lifetime = new AbortController()
  const signal = AbortSignal.any([input.signal, lifetime.signal])
  signal.addEventListener('abort', release, { once: true })
  let relay: Awaited<ReturnType<typeof createWorkBuddyMcpRelay>> | undefined
  let waiting: ReturnType<typeof replyWaitNotice> | undefined
  const status = (label: string) => {
    if (!signal.aborted) input.onEvent({ type: 'runtime-status', label })
  }
  try {
    const skills = prepareNativeCanvasSkills(input.execution ? [] : input.skills, store.workspace)
    const host = providerCanvasTools(input, () => (deps.createClient ?? createCanvasMcpClient)(identity, signal))
    const client = skills.length ? withReadOnlySkills(host.client, skills, signal) : host.client
    const tools = host.plainChat ? [] : await acpAbortable(client.listTools(), signal)
    const pagedSkill = await acpAbortable(host.pagedSkillInstruction(skills), signal)
    const toolsHash = nativeCanvasToolsHash(tools)
    const instructions = [
      input.execution?.instructions ?? host.instructions,
      tools.length && '本轮只使用 DOPI 提供的 oxlyc_canvas MCP 工具。工具在 ZCode 中可能带 mcp__oxlyc_canvas__ 前缀。以本轮工具回执为准。',
      !input.execution && !host.previewInstructions && host.selection,
      input.hostContext,
      !input.execution && (pagedSkill || (skills.length
        ? '仅以下 Skill 被选用于本轮。用 oxlyc_read_skill_resource 读取包内引用，传 skillId 和 relativePath。\n'
          + skills.map(skill => 'skillId=' + skill.id + '\n' + skill.content).join('\n')
        : '本轮未手选 Skill，以前附加的 Skill 不再生效。')),
      '用户本轮消息：\n' + input.message,
    ].filter(Boolean).join('\n\n')
    status(saved ? '正在恢复 ZCode 对话' : '正在连接本机 ZCode')
    if (tools.length) {
      relay = await createWorkBuddyMcpRelay(client, tools, signal, (name, active) => {
        waiting?.progress()
        if (active) status('ZCode 正在使用画布工具：' + name)
      })
    }
    signal.throwIfAborted()
    const relayName = relay?.server.name
    const result = await (deps.run ?? runZCodeProtocol)({
      command: entry.command, args: entry.args, env: entry.env, cwd: workspace, workspaceKey,
      sessionId: saved?.nativeThreadId, model, message: instructions, signal,
      toolNames: tools.map(tool => tool.name),
      ...(relayName && restrictNativeTools(input) && {
        allowsRelayOperation: (qualifiedName: string, args: unknown) => !signal.aborted && tools.some(({ name }) =>
          qualifiedName === `mcp__${relayName}__${name}` && isScopedOperation(name, args, input.assetFeedback)),
      }),
      mcpServers: relay ? [{ ...relay.server, type: 'http', alwaysLoad: true, timeoutMs: canvasMcpTimeoutMs('oxlyc_generate') }] : [],
      async beforeSend() {
        // Do not submit a billable message when the scoped tools failed to connect.
        if (!relay) return
        const timeout = AbortSignal.timeout(12_000)
        try { await acpAbortable(relay.listed, AbortSignal.any([signal, timeout])) }
        catch (error) {
          signal.throwIfAborted()
          throw new Error('ZCode 未能连接画布工具，本轮消息未发送。请重试。', { cause: error })
        }
      },
      onSession(id) {
        signal.throwIfAborted()
        if (saved && saved.nativeThreadId !== id) throw new Error('ZCode 返回了其他会话，请新建对话。')
        if (!saved || saved.toolsHash !== toolsHash) store.write(id, toolsHash)
      },
      onSubmitted() {
        input.onPromptSubmitted?.()
        if (!pagedSkill) for (const skill of skills) input.onEvent({ type: 'skill-loaded', skillId: skill.id })
        waiting = replyWaitNotice('ZCode', status)
      },
      onEvent(event) {
        waiting?.progress()
        if (!signal.aborted) input.onEvent(event)
      },
      onApproval: input.onApproval,
    })
    signal.throwIfAborted()
    if (!result.text.trim()) throw new Error('ZCode 本轮未返回回复正文，请检查模型连接后重试。')
    return result
  } finally {
    waiting?.clear()
    lifetime.abort()
    relay?.close()
  }
}
