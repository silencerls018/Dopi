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
  independent?: true
  operationCanvasId?: string
  model?: string; reasoningEffort?: string; contextWindow?: number; selectedNodeIds?: string[]
  pinnedNodeId?: string
  pinnedReferenceId?: string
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

/** Task reference per conversation and canvas. Older links have a port but no referenceId. */
export type CanvasAssistantWire = {
  canvasId: string; nodeId: string; wireSide?: 'left' | 'right'; referenceId?: string
  /** Only menu handoffs use the chosen pet effect. Direct wires always have an antenna. */
  petMenu?: true
}

export function sanitizeCanvasWires(value: unknown): CanvasAssistantWire[] {
  const wires = new Map<string, CanvasAssistantWire>()
  if (Array.isArray(value)) for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const { canvasId, nodeId, wireSide, referenceId } = item
    if (!text(canvasId, 200) || !text(nodeId, 200)) continue
    if (wireSide === undefined ? !text(referenceId, 80) : wireSide !== 'left' && wireSide !== 'right') continue
    wires.set(canvasId, { canvasId, nodeId, ...(wireSide && { wireSide }), ...(text(referenceId, 80) && { referenceId }),
      ...(wireSide && item.petMenu === true && { petMenu: true }) })
  }
  return [...wires.values()]
}

export function sanitizeCanvasSelection(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => text(id, 200)).slice(0, 20_000) : []
}

/** Keep only the newest explicitly flagged reply per originating canvas. Old
 * histories without a flag must never acquire a notification on upgrade. */
export function sanitizeCanvasUnread(value: unknown, messages: readonly {
  id: string; role: string; status?: string; canvasRequest?: { canvasId: string }
}[]): string[] {
  if (!Array.isArray(value) || !value.length) return []
  const ids = new Set(value.filter(id => text(id, 200)))
  const byCanvas = new Map<string, string>()
  for (let i = 1; i < messages.length; i++) {
    const request = messages[i - 1], reply = messages[i]
    const origin = request.role === 'user' && request.canvasRequest?.canvasId
    if (!origin || reply.role !== 'assistant') continue
    if (ids.has(reply.id) && (reply.status === 'done' || reply.status === 'error')) byCanvas.set(origin, reply.id)
    else byCanvas.delete(origin)
  }
  return [...byCanvas.values()]
}

export type BlockingShotTarget = { canvasId: string; nodeId: string }

/** Stable references only. A remembered result is never a grant to spend or
 * write. Each transition must check a new user action and live objects. */
const stages = ['resume', 'generated', 'revision', 'reviewImage', 'chooseCandidate', 'chooseFinal', 'candidate', 'final'] as const
export type CanvasTaskAnchor = {
  stage: typeof stages[number]
  sourceId?: string
  nodeId?: string
  resultId?: string
  cardId?: string
  cardName?: string
  correctionId?: string
  questionId?: string
  /** The destination displayed for a decision. Separate from a completed publication receipt. */
  reviewTarget?: { cardId: string; cardName: string; selectedKey: string | null; provisionalKey: string | null }
  libraryRevision?: number
  mediaKey?: string
}

function readTaskAnchor(input: unknown): CanvasTaskAnchor | undefined {
  if (!input || typeof input !== 'object') return
  const value = input as Record<string, unknown>
  const stage = stages.find(s => s === value.stage)
  const result = text(value.nodeId, 200) && text(value.resultId, 300)
  if (!stage || (stage === 'resume' ? !text(value.sourceId, 200) : !result)) return
  const task: CanvasTaskAnchor = { stage }
  if (stage === 'reviewImage' && value.reviewTarget && typeof value.reviewTarget === 'object') {
    const { cardId, cardName, selectedKey, provisionalKey } = value.reviewTarget as Record<string, unknown>
    if (text(cardId, 1024) && text(cardName, 300) && (selectedKey === null || text(selectedKey, 1024)) &&
        (provisionalKey === null || text(provisionalKey, 1024)))
      task.reviewTarget = { cardId, cardName, selectedKey, provisionalKey }
  }
  if (typeof value.libraryRevision === 'number' && Number.isSafeInteger(value.libraryRevision) && value.libraryRevision >= 0)
    task.libraryRevision = value.libraryRevision
  for (const key of ['nodeId', 'resultId', 'sourceId', 'cardId', 'cardName', 'correctionId', 'mediaKey', 'questionId'] as const) {
    const id = value[key]
    if (text(id, key === 'cardId' ? 1024 : 300)) task[key] = id
  }
  return task
}

/** Stable pointers only. A completed reference must not reappear as a new draft. */
export type CanvasRequestTarget = {
  canvasId: string
  /** Public catalog identifier only. A change of service stops automatic history replay. */
  directVendorKey?: string
  independent?: true
  operationCanvasId?: string
  task?: CanvasTaskAnchor
  pinnedNodeId?: string
  pinnedReferenceId?: string
  wireSide?: 'left' | 'right'
  revisionNodeId?: string
  /** A pre-existing selection behind the explicit reference is not a change of target. */
  backgroundSelectedNodeId?: string
  parentUserId?: string
}

export function canvasRequestTarget(row: { role?: unknown; canvasRequest?: unknown }): { canvasRequest?: CanvasRequestTarget } {
  const value = row.canvasRequest
  if (row.role !== 'user' || !value || typeof value !== 'object') return {}
  const { canvasId, pinnedNodeId, pinnedReferenceId, wireSide, revisionNodeId, backgroundSelectedNodeId, parentUserId } = value as Record<string, unknown>
  if (!text(canvasId, 200)) return {}
  const { operationCanvasId, directVendorKey } = value as Record<string, unknown>
  const origin = { canvasId, ...(text(directVendorKey, 200) && !/\p{Cc}/u.test(directVendorKey) && { directVendorKey }) }
  if ((value as Record<string, unknown>).independent === true) return { canvasRequest: { ...origin, independent: true } }
  if (text(operationCanvasId, 200) && operationCanvasId !== canvasId) return { canvasRequest: { ...origin, operationCanvasId } }
  const task = readTaskAnchor((value as Record<string, unknown>).task)
  return { canvasRequest: { ...origin,
    ...(task && { task }),
    ...(text(pinnedNodeId, 200) && { pinnedNodeId, ...((wireSide === 'left' || wireSide === 'right') && { wireSide }) }),
    ...(text(pinnedNodeId, 200) && text(pinnedReferenceId, 200) && { pinnedReferenceId }),
    ...(text(revisionNodeId, 200) && { revisionNodeId, ...(text(backgroundSelectedNodeId, 200) && { backgroundSelectedNodeId }) }),
    ...(text(parentUserId, 200) && { parentUserId }),
  } }
}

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
type QueueHistoryMessage = { id: string; role: string; status?: string; createdAt?: number; truncated?: boolean }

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
    if (last?.role === 'assistant' && last.status === 'done' && !last.truncated &&
        owner?.role === 'assistant' && owner.status === 'done' && !owner.truncated) {
      return { state: 'queued' }
    }
  }
  return { state: 'held', error: error || '已恢复排队消息，点击立即发送继续。' }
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
      ...(row.independent === true && { independent: true as const }),
      ...(row.independent !== true && text(row.operationCanvasId, 200) && row.operationCanvasId !== row.canvasId && { operationCanvasId: row.operationCanvasId }),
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
        ...(text(row.pinnedReferenceId, 80) && { pinnedReferenceId: row.pinnedReferenceId }),
        ...(row.pinnedWireSide === 'left' || row.pinnedWireSide === 'right' ? { pinnedWireSide: row.pinnedWireSide } : {}) } : {}),
      ...(attachments ? { attachments } : {}),
      ...(attachmentError ? { attachmentError } : {}),
      ...(row.nativeSkill && typeof row.nativeSkill === 'object' && text((row.nativeSkill as Record<string, unknown>).id, 200) && text((row.nativeSkill as Record<string, unknown>).name, 300)
        ? { nativeSkill: { id: (row.nativeSkill as { id: string }).id, name: (row.nativeSkill as { name: string }).name } } : {}),
      ...(attachmentError || delivery.error ? { error: attachmentError || delivery.error } : {}) }]
  })
}
