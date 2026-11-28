import { sanitizeCanvasAttachments, type CanvasAssistantAttachment } from './canvasAttachments'
import { isContextTokens } from './canvasContextWindow'
/** Pending authored messages are stored with their conversation, never in model history. */
export type CanvasQueuedMessage = {
  id: string; canvasId: string; text: string; createdAt: number
  model?: string; reasoningEffort?: string; contextWindow?: number; selectedNodeIds?: string[]
  hermesModel?: import('../catalog/textApiSelectionContract').TextApiDefault
  attachments?: CanvasAssistantAttachment[]
  attachmentError?: string
  nativeSkill?: { id: string; name: string }
  state: 'queued' | 'held' | 'sending' | 'editing'
  error?: string
}
export const CANVAS_QUEUE_LIMIT = 20
const text = (value: unknown, max: number): value is string => typeof value === 'string' && !!value.trim() && value.length <= max && !value.includes('\0')

export function sanitizeCanvasQueue(value: unknown, restoring = false): CanvasQueuedMessage[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.slice(0, CANVAS_QUEUE_LIMIT).flatMap(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    const row = item as Record<string, unknown>
    if (!text(row.id, 80) || seen.has(row.id) || !text(row.canvasId, 200) || !text(row.text, 256_000)) return []
    seen.add(row.id)
    const state = row.state === 'sending' || row.state === 'held' || row.state === 'editing' ? row.state : 'queued'
    let attachments: CanvasAssistantAttachment[] | undefined
    let attachmentError = text(row.attachmentError, 2000) ? row.attachmentError : undefined
    if (row.contextWindow !== undefined && !isContextTokens(row.contextWindow)) attachmentError = '上下文设置记录无效，请删除这条排队消息后重新发送；文字仍保留在这里。'
    if (row.attachments !== undefined) {
      try { attachments = sanitizeCanvasAttachments(row.attachments) }
      catch { attachmentError = '附件记录已不可用，请删除这条排队消息并重新添加文件；文字仍保留在这里。' }
    }
    const error = restoring ? state === 'sending' ? '上次发送未确认，请核对聊天记录后再决定是否重发。' : '已恢复排队消息，点击立刻发送继续。'
      : text(row.error, 2000) ? row.error : undefined
    return [{ id: row.id, canvasId: row.canvasId, text: row.text, createdAt: Number.isFinite(row.createdAt) ? row.createdAt as number : 0,
      state: restoring || attachmentError ? 'held' as const : state,
      ...(text(row.model, 200) ? { model: row.model } : {}),
      ...(row.hermesModel && typeof row.hermesModel === 'object' && text((row.hermesModel as Record<string, unknown>).vendorKey, 200) && text((row.hermesModel as Record<string, unknown>).modelKey, 200)
        ? { hermesModel: { vendorKey: (row.hermesModel as { vendorKey: string }).vendorKey, modelKey: (row.hermesModel as { modelKey: string }).modelKey,
          ...(text((row.hermesModel as Record<string, unknown>).reasoningEffort, 32) ? { reasoningEffort: (row.hermesModel as { reasoningEffort: string }).reasoningEffort } : {}) } } : {}),
      ...(text(row.reasoningEffort, 32) ? { reasoningEffort: row.reasoningEffort } : {}),
      ...(isContextTokens(row.contextWindow) ? { contextWindow: row.contextWindow } : {}),
      ...(Array.isArray(row.selectedNodeIds) ? { selectedNodeIds: row.selectedNodeIds.filter((id): id is string => text(id, 200)).slice(0, 20_000) } : {}),
      ...(attachments ? { attachments } : {}),
      ...(attachmentError ? { attachmentError } : {}),
      ...(row.nativeSkill && typeof row.nativeSkill === 'object' && text((row.nativeSkill as Record<string, unknown>).id, 200) && text((row.nativeSkill as Record<string, unknown>).name, 300)
        ? { nativeSkill: { id: (row.nativeSkill as { id: string }).id, name: (row.nativeSkill as { name: string }).name } } : {}),
      ...(attachmentError || error ? { error: attachmentError || error } : {}) }]
  })
}
