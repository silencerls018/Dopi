import { CANVAS_ASSISTANT_ID } from '../../../electron/shared/canvasAssistant'
import type { CanvasChatActivity } from '../../../electron/shared/canvasChat'
import type { AgentAttachmentPayload, AgentsChatResponseDto, AgentChatV2Session } from '../../api/desktopClient'
import { sendWorkbenchAiMessage } from './workbenchAiClient'
import { useAgentUsageStore } from './agentUsageStore'
import { readWindowUrlParam } from '../windowUrlParam'
import {
  assistantSessionKey,
  DEFAULT_ASSISTANT_ROLE_ID,
  getAssistantRole,
  type AssistantArea,
  type AssistantRoleId,
} from './assistantRoles'
import { useWorkbenchStore } from '../workbenchStore'
import { extractWorkbenchDocumentText } from '../creation/creationAiModes'
import { resolveAssistantModelPref } from './assistantModelPref'
import { migrateTextApiPreferences } from './textApiPreferenceMigration'

/**
 * One shared agent runner for both workbench panels (创作区 + 生成区).
 *
 * The backend engine (`runAgentChatV2`) is identical for both areas; only the
 * tool group differs (selected by skillKey). This runner owns the common
 * plumbing: send the message, stream content back via `onContent`, and surface
 * each LLM tool call as a `ToolCallEvent` whose `confirm` callback feeds the
 * user's decision back into the IPC session so the loop can continue.
 *
 * Read tools are auto-confirmed by the caller; write/destructive tools render a
 * confirmation card and confirm only after the user approves.
 */

export type WorkbenchAgentArea = AssistantArea

/**
 * 后端对话记忆键。按 project × area × role 隔离；可见 threadId 在角色会话持久化
 * 升级后追加。默认导演只用于迁移期，角色选择器接入后调用方必须显式传 roleId。
 */
export function workbenchSessionKey(
  area: WorkbenchAgentArea,
  roleId: AssistantRoleId = DEFAULT_ASSISTANT_ROLE_ID,
  threadId = 'active',
): string {
  // readWindowUrlParam 兼容 prod 的 hash 路由——只读 search 段曾让打包版全部落 `local` 桶。
  const projectId = readWindowUrlParam('projectId')
  return assistantSessionKey({ projectId, area, roleId, threadId })
}

export type ToolCallEvent = {
  toolCallId: string
  toolName: string
  args: unknown
  /** Resolve with the user's decision; main process feeds the result back to the model.
   *  S6-0: ok 分支可带 effectiveArgs/overridesDelta(对账快照+偏好增量),透传至 proposal.approved。
   *  S6-1: ok.silent=只读直通不记 approved;false.denied=gate 拒绝走 gate.denied。
   *  S6-2: ok.proposalId=提议事务标注,approved 事件级字段。 */
  confirm: (
    decision:
      | {
          ok: true
          result?: unknown
          effectiveArgs?: Record<string, unknown>
          overridesDelta?: Record<string, unknown>
          silent?: boolean
          proposalId?: string
        }
      | { ok: false; message?: string; denied?: boolean },
  ) => Promise<void>
}

export type RunWorkbenchAgentInput = {
  /** Full prompt handed to the model (system context is added by the backend skill). */
  prompt: string
  /** T2 token 优化:会话内稳定的静态段(身份/规则/模型清单/记忆),走 system 槽吃 vendor 前缀缓存。 */
  systemPrompt?: string
  canvasTurnContext?: string
  canvasSelectionIds?: string[]
  canvasToolMode?: 'agent' | 'refine'
  crewInput?: { label: string; text: string; scope: 'page' | 'script' }
  /** explicit=调用方已按角色/当前页面提供剧本范围，公共层不得再次注入全文。 */
  documentContext?: 'full' | 'explicit'
  /** Short text shown in the user's chat bubble / thread history. */
  displayPrompt: string
  /** Shared backend memory key. Both areas use `oxlyc:workbench:<projectId|local>`. */
  sessionKey: string
  /** Selects the backend tool group + system prompt. */
  skillKey: string
  skillName: string
  canvasId?: string
  canvasTextApi?: import('../../../electron/catalog/textApiSelectionContract').TextApiDefault
  canvasSkillId?: string
  assetFeedback?: import('../../../electron/shared/canvasAssetFeedback').AssetFeedbackMode
  assetFeedbackCardId?: string
  promptEdit?: import('../../../electron/shared/canvasPromptEdit').CanvasPromptEdit
  draftToken?: string
  canvasTurnToken?: string
  roleId?: AssistantRoleId
  projectId?: string
  mode?: 'auto'
  /** 待发附件（图片走原生多模态；文件 S4 抽文本）。 */
  attachments?: AgentAttachmentPayload[]
  priorDocuments?: AgentAttachmentPayload[]
  onContent?: (delta: string, text: string) => void
  onCanvasActivity?: (activity: CanvasChatActivity) => void
  onStatus?: (label: string) => void
  /**
   * Called whenever the LLM issues a tool call. The caller shows UI (or
   * auto-executes for read tools) and must invoke `event.confirm(...)`.
   */
  onToolCall?: (event: ToolCallEvent) => void
  /** Called once the backend session exists, exposing a cancel handle (user "Stop"). */
  onCancelReady?: (cancel: (waitForRelease?: boolean) => void | Promise<void>) => void
  onAccepted?: () => void
  onSteerReady?: (steer: ((messageId: string, text: string) => Promise<void>) | null) => void
  onSteerPending?: (messageIds: string[]) => void
}

export async function runWorkbenchAgent(input: RunWorkbenchAgentInput): Promise<AgentsChatResponseDto> {
  const role = input.roleId === CANVAS_ASSISTANT_ID ? { id: CANVAS_ASSISTANT_ID } : getAssistantRole(input.roleId || DEFAULT_ASSISTANT_ROLE_ID)
  const projectId = input.projectId || readWindowUrlParam('projectId') || ''
  const migrated = await migrateTextApiPreferences(projectId)
  const sharedApi = migrated || role.id === CANVAS_ASSISTANT_ID ? null : resolveAssistantModelPref(role.id)
  const fullScript = input.documentContext === 'explicit'
    ? undefined : extractWorkbenchDocumentText(useWorkbenchStore.getState().workbenchDocument)
  const systemPrompt = input.assetFeedback === 'independent' ? '' : [
    `当前工作方法：${input.skillName}`,
    input.systemPrompt,
    input.documentContext === 'explicit'
      ? ''
      : ['当前完整剧本（每轮实时读取，以此为项目事实依据）：', fullScript || '（当前剧本为空）'].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n')
  const request = {
    prompt: input.prompt,
    ...(input.canvasTurnContext && { canvasTurnContext: input.canvasTurnContext }),
    ...(input.canvasSelectionIds && { canvasSelectionIds: input.canvasSelectionIds }),
    ...(input.canvasToolMode && { canvasToolMode: input.canvasToolMode }),
    systemPrompt,
    crewInput: input.crewInput,
    displayPrompt: input.displayPrompt,
    sessionKey: input.sessionKey,
    ...(input.draftToken && { draftToken: input.draftToken }),
    ...(input.canvasTurnToken && { canvasTurnToken: input.canvasTurnToken }),
    canvasId: input.canvasId,
    canvasTextApi: input.canvasTextApi,
    canvasSkillId: input.canvasSkillId,
    assetFeedback: input.assetFeedback,
    assetFeedbackCardId: input.assetFeedbackCardId,
    ...(input.promptEdit && { promptEdit: input.promptEdit }),
    projectId,
    roleId: role.id,
    agentVendorKey: sharedApi?.vendorKey || '',
    agentModelKey: sharedApi?.modelKey || '',
    flowId: '',
    projectName: '',
    skillKey: input.skillKey,
    skillName: input.skillName,
    mode: input.mode || ('auto' as const),
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    ...(input.priorDocuments?.length ? { priorDocuments: input.priorDocuments } : {}),
  }

  let activeSession: AgentChatV2Session | null = null
  let ready = false
  const publishSteer = () => {
    const session = activeSession
    input.onSteerReady?.(session && ready ? async (id, text) => {
      if (!ready || activeSession !== session) throw new Error('当前任务已结束')
      const receipt = await session.steer(text, id)
      if (!receipt.ok) throw new Error(receipt.error || 'Hermes 未确认补充消息')
    } : null)
  }
  const handlers = {
    onContent: input.onContent,
    onSession: (session: AgentChatV2Session) => {
      activeSession = session
      input.onAccepted?.()
      if (ready) publishSteer()
      input.onCancelReady?.(session.cancel)
    },
    onEvent: (event: { event: string; data: Record<string, unknown> | Record<string, never> }) => {
      if (event.event === 'steer-ready') {
        ready = event.data.ready === true
        publishSteer()
        return
      }
      if (event.event === 'steer-pending') {
        if (Array.isArray(event.data.messageIds)) input.onSteerPending?.(event.data.messageIds)
        return
      }
      if (ready && ['result', 'done', 'error'].includes(event.event)) { ready = false; publishSteer() }
      if (event.event === 'canvas-activity') { input.onCanvasActivity?.(event.data.activity as CanvasChatActivity); return }
      if (event.event === 'runtime-status') { input.onStatus?.(String(event.data.label || '')); return }
      if (event.event !== 'tool-call') return
      const data = event.data as { toolCallId: string; toolName: string; args: unknown }
      input.onToolCall?.({
        toolCallId: data.toolCallId,
        toolName: data.toolName,
        args: data.args,
        confirm: async (decision) => {
          if (!activeSession) return
          await activeSession.confirmTool(data.toolCallId, decision)
        },
      })
    },
  }

  const response = await sendWorkbenchAiMessage(request, handlers)
  // Accumulate token usage for both panels here (single feed point) so a
  // token/cost readout can render it; previously usage was dropped (audit #8).
  useAgentUsageStore.getState().addUsage(response.usage)
  return response
}
