import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { CANVAS_QUEUE_LIMIT, type CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { pauseChatQueue, updateCanvasMessageQueue } from '../../ai/conversationPersistence'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

type Receipt = {
  row: CanvasQueuedMessage
  user: string
  reply: string
  original: string
  rollback: () => void
}

// Hermes can acknowledge delivery, then return an unconsumed suffix at the end
// of the run. Reattach any intervening tool activity to the actual request.
export function restoreReply(messages: WorkbenchAiMessage[], { user, reply, original }: Receipt) {
  const tail = messages.find(message => message.id === reply)
  if (!tail || !messages.some(message => message.id === original)) return messages
  return messages.filter(m => m.id !== user && m.id !== reply).map(m => m.id !== original ? m : {
    ...m, content: m.content + tail.content, status: 'pending' as const,
    ...(tail.canvasActivity?.length && { canvasActivity: [...(m.canvasActivity || []), ...tail.canvasActivity] }),
    ...(tail.canvasReferences?.length && { canvasReferences: [...(m.canvasReferences || []), ...tail.canvasReferences] }),
  })
}

export function canvasFollowupReceipts(projectId: string, roleId: string, threadId: string,
  update: (fn: (messages: WorkbenchAiMessage[]) => WorkbenchAiMessage[]) => void) {
  const receipts = new Map<string, Receipt>()
  const returned = new Set<string>()
  const reason = chatText('本轮结束前未处理这条补充，请核对后重新发送。', 'The turn ended before this follow-up was processed. Review and resend.')
  return {
    check(id: string) {
      // The final event can cross the IPC acknowledgement in flight.
      if (returned.has(id)) throw new Error(reason)
    },
    accepted(receipt: Receipt) { receipts.set(receipt.row.id, receipt) },
    pending(ids: string[]) {
      const fresh = ids.filter(id => !returned.has(id))
      if (!fresh.length) return
      for (const id of fresh) returned.add(id)
      pauseChatQueue(projectId, roleId, threadId, reason)
      const pending = [...receipts.values()].filter(r => fresh.includes(r.row.id))
      if (!pending.length) return
      const restored = new Set<string>()
      updateCanvasMessageQueue(projectId, roleId, threadId, rows => {
        const held = pending.slice(0, Math.max(0, CANVAS_QUEUE_LIMIT - rows.length)).map(({ row }) => {
          restored.add(row.id)
          return { ...row, state: 'held' as const, error: reason }
        })
        return [...held, ...rows]
      })
      for (const receipt of pending.reverse()) {
        receipt.rollback()
        if (restored.has(receipt.row.id)) update(messages => restoreReply(messages, receipt))
        // A full queue must never displace another message or discard the text.
        else update(messages => messages.map(m => m.id === receipt.reply ? { ...m, status: 'error', content: reason } : m))
        receipts.delete(receipt.row.id)
      }
    },
  }
}
