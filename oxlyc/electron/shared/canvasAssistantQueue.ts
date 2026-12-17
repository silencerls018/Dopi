import { sanitizeCanvasAttachments, type CanvasAssistantAttachment } from './canvasAttachments'
import { isContextTokens } from './canvasContextWindow'
import { sanitizeCanvasChoiceReply, type CanvasChoiceReply } from './canvasChat'

// Persist the action, never the expanded model instruction. A retry must keep
// its purpose without interpreting ordinary user text as a shortcut.
const attachmentActions = ['reverse', 'optimize', 'assets', 'storyboard', 'imageNodes', 'videoNodes', 'readScript'] as const
export type CanvasAttachmentAction = typeof attachmentActions[number]
function attachmentAction(value: unknown) {
  return attachmentActions.find(action => action === value)
}
/** Pending authored messages are stored with their conversation, never in model history. */
export type CanvasQueuedMessage = {
  id: string; canvasId: string; text: string; createdAt: number
  model?: string; reasoningEffort?: string; contextWindow?: number; selectedNodeIds?: string[]
  pinnedNodeId?: string
  /** Presentation of this queued pin only. Never part of the model input. */
  pinnedWireSide?: 'left' | 'right'
  hermesModel?: import('../catalog/textApiSelectionContract').TextApiDefault
  attachments?: CanvasAssistantAttachment[]
  attachmentError?: string
  nativeSkill?: { id: string; name: string }
  canvasChoice?: CanvasChoiceReply
  attachmentAction?: CanvasAttachmentAction
  state: 'queued' | 'held' | 'sending' | 'editing'
  error?: string
}
export const CANVAS_QUEUE_LIMIT = 20
const text = (value: unknown, max: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= max && !value.includes('\0')

export function sanitizeCanvasSelection(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => text(id, 200)).slice(0, 20_000) : []
}

export type BlockingShotTarget = { canvasId: string; nodeId: string }

export function canvasRetrySelection(message: { role?: unknown; status?: unknown; retrySelectedNodeIds?: unknown; blockingShotTarget?: unknown; attachmentAction?: unknown }) {
  const action = message.role === 'user' && attachmentAction(message.attachmentAction)
  if (action) return { attachmentAction: action }
  const shot = message.blockingShotTarget
  if (message.role === 'user' && shot && typeof shot === 'object' && !Array.isArray(shot) &&
    'canvasId' in shot && 'nodeId' in shot && text(shot.canvasId, 200) && text(shot.nodeId, 200)) {
    return { blockingShotTarget: { canvasId: shot.canvasId, nodeId: shot.nodeId } }
  }
  const ids = message.role === 'assistant' && message.status === 'error' ? sanitizeCanvasSelection(message.retrySelectedNodeIds) : []
  return ids.length ? { retrySelectedNodeIds: ids } : {}
}

const legacySwitched = '会话已切换，点击立刻发送继续。'
const unconfirmed = '上次发送未确认，请核对聊天记录后再决定是否重发。'
type QueueHistoryMessage = { id: string; role: string; status?: string; createdAt?: number }

function restoreQueueRow(state: CanvasQueuedMessage['state'], error: string | undefined, id: string,
  createdAt: number, messages: readonly QueueHistoryMessage[]): Pick<CanvasQueuedMessage, 'state' | 'error'> {
  if (state === 'sending') return { state: 'held', error: unconfirmed }
  if (state === 'editing') return { state: 'held', error: error || '修改尚未发送，请核对后继续。' }
  if (state === 'held' && error === legacySwitched) {
    if (messages.some(message => message.role === 'user' && message.id === id)) return { state: 'held', error: unconfirmed }
    const last = messages.at(-1)
    // A later successful turn cannot acknowledge the turn that owned this queued message.
    let owner: QueueHistoryMessage | undefined
    for (const message of messages) {
      if (message.createdAt !== undefined && message.createdAt <= createdAt) owner = message
    }
    if (last?.role === 'assistant' && last.status === 'done' && owner?.role === 'assistant' && owner.status === 'done') {
      return { state: 'queued' }
    }
  }
  return { state: 'held', error: error || '已恢复排队消息，点击立刻发送继续。' }
}

export function sanitizeCanvasQueue(value: unknown, restoring = false, messages: readonly QueueHistoryMessage[] = []): CanvasQueuedMessage[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.slice(0, CANVAS_QUEUE_LIMIT).flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const row = item as Record<string, unknown>
    if (!text(row.id, 80) || seen.has(row.id) || !text(row.canvasId, 200) || !text(row.text, 256_000)) return []
    seen.add(row.id)
    const canvasChoice = sanitizeCanvasChoiceReply(row.canvasChoice)
    const action = attachmentAction(row.attachmentAction)
    const state: CanvasQueuedMessage['state'] = row.state === 'sending' || row.state === 'held' || row.state === 'editing' ? row.state : 'queued'
    let attachments: CanvasAssistantAttachment[] | undefined
    let attachmentError = text(row.attachmentError, 2000) ? row.attachmentError : undefined
    if (row.contextWindow !== undefined && !isContextTokens(row.contextWindow)) attachmentError = '上下文设置记录无效，请删除这条排队消息后重新发送；文字仍保留在这里。'
    if (row.attachments !== undefined) {
      try { attachments = sanitizeCanvasAttachments(row.attachments) }
      catch { attachmentError = '附件记录已不可用，请删除这条排队消息并重新添加文件；文字仍保留在这里。' }
    }
    const error = text(row.error, 2000) ? row.error : undefined
    const createdAt = Number.isFinite(row.createdAt) ? row.createdAt as number : 0
    const delivery: Pick<CanvasQueuedMessage, 'state' | 'error'> = restoring ? restoreQueueRow(state, error, row.id, createdAt, messages) : { state, error }
    return [{ id: row.id, canvasId: row.canvasId, text: row.text, createdAt,
      state: attachmentError ? 'held' as const : delivery.state,
      ...(canvasChoice ? { canvasChoice } : {}),
      ...(action ? { attachmentAction: action } : {}),
      ...(text(row.model, 200) ? { model: row.model } : {}),
      ...(row.hermesModel && typeof row.hermesModel === 'object' && text((row.hermesModel as Record<string, unknown>).vendorKey, 200) && text((row.hermesModel as Record<string, unknown>).modelKey, 200)
        ? { hermesModel: { vendorKey: (row.hermesModel as { vendorKey: string }).vendorKey, modelKey: (row.hermesModel as { modelKey: string }).modelKey,
          ...(text((row.hermesModel as Record<string, unknown>).reasoningEffort, 32) ? { reasoningEffort: (row.hermesModel as { reasoningEffort: string }).reasoningEffort } : {}) } } : {}),
      ...(text(row.reasoningEffort, 32) ? { reasoningEffort: row.reasoningEffort } : {}),
      ...(isContextTokens(row.contextWindow) ? { contextWindow: row.contextWindow } : {}),
      ...(Array.isArray(row.selectedNodeIds) ? { selectedNodeIds: sanitizeCanvasSelection(row.selectedNodeIds) } : {}),
      ...(text(row.pinnedNodeId, 200) ? { pinnedNodeId: row.pinnedNodeId,
        ...(row.pinnedWireSide === 'left' || row.pinnedWireSide === 'right' ? { pinnedWireSide: row.pinnedWireSide } : {}) } : {}),
      ...(attachments ? { attachments } : {}),
      ...(attachmentError ? { attachmentError } : {}),
      ...(row.nativeSkill && typeof row.nativeSkill === 'object' && text((row.nativeSkill as Record<string, unknown>).id, 200) && text((row.nativeSkill as Record<string, unknown>).name, 300)
        ? { nativeSkill: { id: (row.nativeSkill as { id: string }).id, name: (row.nativeSkill as { name: string }).name } } : {}),
      ...(attachmentError || delivery.error ? { error: attachmentError || delivery.error } : {}) }]
  })
}
