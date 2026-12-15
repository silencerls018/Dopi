import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { updateCanvasMessageQueue } from '../../ai/conversationPersistence'
import { getCanvasAssistantConnection } from './canvasAssistantTurn'

/** A thread runs one turn at a time. Pausing one canvas keeps its own following messages in order. */
export function drainNextCanvasMessage(
  projectId: string, roleId: string, threadId: string,
  send: (message: CanvasQueuedMessage) => boolean,
  canSend?: (message: CanvasQueuedMessage) => boolean,
): boolean {
  if (!projectId || !roleId || !threadId || getCanvasAssistantConnection(projectId, roleId, threadId).turn) return false
  let claimed: CanvasQueuedMessage | undefined
  updateCanvasMessageQueue(projectId, roleId, threadId, rows => {
    if (rows.some(row => row.state === 'sending')) return rows
    const canvases = new Set<string>()
    const index = rows.findIndex(row => {
      if (canvases.has(row.canvasId)) return false
      canvases.add(row.canvasId)
      return row.state === 'queued' && !row.attachmentError && (!canSend || canSend(row))
    })
    if (index < 0) return rows
    claimed = rows[index]
    return rows.map((row, i) => i === index ? { ...row, state: 'sending', error: undefined } : row)
  })
  if (!claimed) return false
  const original = claimed
  let error: string | undefined
  try {
    if (send(original)) return true
  } catch (cause) {
    error = '发送未确认，请核对聊天记录后再继续。' + (cause instanceof Error ? cause.message : '')
  }
  updateCanvasMessageQueue(projectId, roleId, threadId, rows => {
    const index = rows.findIndex(row => row.id === original.id && row.state === 'sending')
    if (index < 0) return rows
    return rows.map((row, i) => i !== index ? row : error ? { ...row, state: 'held', error } : original)
  })
  return false
}
