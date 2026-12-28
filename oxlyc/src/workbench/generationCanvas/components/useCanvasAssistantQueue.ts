import { chatText } from '../../../../electron/shared/canvasChatCopy'
import React from 'react'
import { CANVAS_QUEUE_LIMIT, type CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { readCanvasMessageQueue, updateCanvasMessageQueue } from '../../ai/conversationPersistence'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { previousOperation } from '../agent/canvasConversationScope'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'

export { pauseChatQueue } from '../../ai/conversationPersistence'

export function lastQuestionTime(message: WorkbenchAiMessage | undefined, canvasId: string): number | undefined {
  if (message?.role !== 'assistant') return
  const question = message.canvasActivity?.slice().reverse().find(entry => entry.question?.originCanvasId === canvasId ||
    entry.cardNameRequested && entry.feedbackCanvasId === canvasId)
  return question ? question.finishedAt ?? message.createdAt : undefined
}

export function createCanvasQueueActions(projectId: string, canvasId: string, roleId: string, threadId: string) {
  const scope = JSON.stringify([projectId, canvasId, roleId, threadId])
  const update = (fn: (rows: CanvasQueuedMessage[]) => CanvasQueuedMessage[]) => {
    if (projectId && canvasId && threadId) updateCanvasMessageQueue(projectId, roleId, threadId, fn)
  }
  const remove = (id: string) => update(all => all.filter(row => row.id !== id || row.canvasId !== canvasId))
  const hold = (error: string, id?: string) => update(all => {
    let changed = false
    const next = all.map(row => {
      if (row.canvasId !== canvasId || (id && row.id !== id) || (!id && row.state !== 'queued' && row.state !== 'editing')) return row
      changed = true; return { ...row, state: 'held' as const, error }
    })
    return changed ? next : all
  })
  const holdUnfinishedEdits = () => update(all => {
    if (!all.some(row => row.canvasId === canvasId && row.state === 'editing')) return all
    return all.map(row => row.canvasId === canvasId && row.state === 'editing'
      ? { ...row, state: 'held' as const, error: chatText('修改尚未发送，请核对后继续。', 'Changes are unsent. Check them before continuing.') } : row)
  })
  const enqueue = (text: string, config: Pick<CanvasQueuedMessage, 'independent' | 'operationCanvasId' | 'model' | 'reasoningEffort' | 'contextWindow' | 'hermesModel' | 'selectedNodeIds' | 'pinnedNodeId' | 'pinnedReferenceId' | 'pinnedWireSide' | 'attachments' | 'nativeSkill' | 'canvasChoice' | 'attachmentAction'>, questionTime?: number) => {
    if (!text.trim() || text.length > 256_000 || text.includes('\0')) throw new Error(chatText('消息为空或过长', 'The message is empty or too long'))
    update(all => {
      if (all.length >= CANVAS_QUEUE_LIMIT) throw new Error(chatText('最多排队 {1} 条，请先发送或删除部分消息', 'Queue limit: {1}. Send or delete some messages first.', CANVAS_QUEUE_LIMIT))
      const message: CanvasQueuedMessage = { ...config, id: crypto.randomUUID(), canvasId, text, createdAt: Date.now(), state: 'queued' }
      const before = questionTime === undefined ? -1 : all.findIndex(row => row.canvasId === canvasId && row.state !== 'sending' && row.createdAt < questionTime)
      return before < 0 ? [...all, message] : [...all.slice(0, before), message, ...all.slice(before)]
    })
  }
  const claim = (id: string): CanvasQueuedMessage | undefined => {
    let claimed: CanvasQueuedMessage | undefined
    update(all => {
      if (all.some(row => row.state === 'sending')) return all
      return all.map(row => {
        if (row.canvasId !== canvasId || row.id !== id || row.state === 'editing') return row
        claimed = row
        return { ...row, state: 'sending', error: undefined }
      })
    })
    return claimed
  }
  const edit = (id: string, text: string) => {
    if (!text.trim() || text.length > 256_000 || text.includes('\0')) return
    const current = useProjectCanvasStore.getState()
    const operationCanvasId = current.projectId === projectId && current.activeCanvasId === canvasId && previousOperation(text) === true
      ? current.previousCanvasId ?? undefined : undefined
    update(all => all.map(row => row.canvasId === canvasId && row.id === id && row.state !== 'sending'
      ? { ...row, id: crypto.randomUUID(), text, canvasChoice: text === row.text ? row.canvasChoice : undefined,
        independent: text === row.text ? row.independent : undefined,
        operationCanvasId: text === row.text ? row.operationCanvasId : operationCanvasId,
        attachmentAction: text === row.text ? row.attachmentAction : undefined,
        state: row.state === 'held' || row.error ? 'held' : 'queued' } : row))
  }
  const startEdit = (id: string) => update(all => all.map(row => row.canvasId === canvasId && row.id === id && row.state !== 'sending'
    ? { ...row, state: 'editing', error: row.error || (row.state === 'held' ? chatText('请核对后手动发送。', 'Check before sending manually.') : undefined) } : row))
  const cancelEdit = (original: CanvasQueuedMessage) => update(all => all.map(row => row.canvasId === canvasId && row.id === original.id && row.state === 'editing'
    ? { ...row, state: original.state, error: original.error } : row))
  const restore = (id: string, state: CanvasQueuedMessage['state'], error?: string) => update(all => all.map(row => row.canvasId === canvasId && row.id === id
    ? { ...row, state, error } : row))
  return { scope, enqueue, claim, remove, hold, edit, restore, startEdit, cancelEdit, holdUnfinishedEdits }
}

export function useCanvasAssistantQueue(projectId: string, canvasId: string, roleId: string, threadId: string) {
  const actions = React.useMemo(() => createCanvasQueueActions(projectId, canvasId, roleId, threadId), [projectId, canvasId, roleId, threadId])
  React.useEffect(() => actions.holdUnfinishedEdits, [actions])
  const rows = projectId && threadId ? readCanvasMessageQueue(projectId, roleId, threadId).filter(row => row.canvasId === canvasId) : []
  return { ...actions, rows }
}
