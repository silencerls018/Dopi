import type { ComposerAttachment } from './composer/composerAttachmentTypes'
import type { AgentUsage } from '../../api/desktopClient'
import type { NativeCanvasMessageSkill } from '../../../electron/shared/nativeCanvas'
import type { CanvasChatActivity, CanvasChatReference, CanvasChoiceReply } from '../../../electron/shared/canvasChat'
import type { BlockingShotTarget, CanvasAttachmentAction } from '../../../electron/shared/canvasAssistantQueue'

export type WorkbenchAiMessage = {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  /** 气泡进入时间线的时间；旧会话没有该字段时由活动排序层兼容。 */
  createdAt?: number
  /** assistant 消息生命周期状态。undefined 兼容旧 session 消息，视为 done。
   *  pending   = 已发送、等待首 token（显示 spinner）
   *  streaming = 流式 token 到达中（显示内容 + 动画点）
   *  done      = 完成（显示内容 + 操作按钮）
   *  error     = 出错（显示错误文本）
   *  cancelled = 用户主动「停止」（显示已生成的部分 + 「已停止」，非错误）
   */
  status?: 'pending' | 'streaming' | 'done' | 'error' | 'cancelled'
  /** 用户消息携带的附件（仅展示用；已上传为 oxlyc-local）。 */
  attachments?: ComposerAttachment[]
  /** Skill selected for this user message only; display metadata, not model text. */
  nativeSkill?: NativeCanvasMessageSkill
  canvasChoice?: CanvasChoiceReply
  canvasRequest?: import('../../../electron/shared/canvasAssistantQueue').CanvasRequestTarget
  attachmentAction?: CanvasAttachmentAction
  /** A staged one-shot request must still target that video on retry, even in a shared project chat. */
  blockingShotTarget?: BlockingShotTarget
  /** Additional selected nodes for retrying a canvas turn that failed before submission. */
  retrySelectedNodeIds?: string[]
  /** Real tool receipts and stable canvas targets; never inferred from assistant prose. */
  canvasActivity?: CanvasChatActivity[]
  canvasReferences?: CanvasChatReference[]
  /** This assistant turn's model usage, persisted with the message for per-reply display. */
  usage?: AgentUsage
  /** Validated production-design payload retained for zero-token canvas restoration. */
  productionDesignCanvas?: unknown
  /** A platform receipt confirms storage, never model acknowledgement or adoption. */
  directorHandoff?: { taskId: string; delivery: 'task_note' | 'revision' }
  directorHandoffError?: string
  /** Incomplete model output must never be forwarded as a finished proposal. */
  truncated?: boolean
  /** 跨面板动作卡：assistant 消息携带可一键触发的动作（拆镜头/立角色卡）。
   *  识别到意图后不再静默开跑，而是推这张卡让用户看见并点击才落画布。
   *  prompt = 原始用户输入（按钮点击时传给 launch，供编辑器为空时抠故事）。 */
  action?: { kind: 'storyboard' | 'fixation'; prompt: string }
}
