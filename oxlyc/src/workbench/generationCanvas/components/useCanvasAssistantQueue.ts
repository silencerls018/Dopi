import React from 'react'
import { CANVAS_QUEUE_LIMIT, type CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { readCanvasMessageQueue, updateCanvasMessageQueue } from '../../ai/conversationPersistence'

export function useCanvasAssistantQueue(projectId: string, canvasId: string, roleId: string, threadId: string) {
  const scope = JSON.stringify([projectId, canvasId, roleId, threadId])
  const update = React.useCallback((fn: (rows: CanvasQueuedMessage[]) => CanvasQueuedMessage[]) => {
    if (projectId && canvasId && threadId) updateCanvasMessageQueue(projectId, roleId, threadId, fn)
  }, [projectId, canvasId, roleId, threadId])
  const rows = projectId && threadId ? readCanvasMessageQueue(projectId, roleId, threadId).filter(row => row.canvasId === canvasId) : []
  const remove = React.useCallback((id: string) => update(all => all.filter(row => row.id !== id || row.canvasId !== canvasId)), [update, canvasId])
  const hold = React.useCallback((error: string, id?: string) => update(all => {
    let changed = false
    const next = all.map(row => {
      if (row.canvasId !== canvasId || (id && row.id !== id) || (!id && row.state !== 'queued' && row.state !== 'editing')) return row
      changed = true; return { ...row, state: 'held' as const, error }
    })
    return changed ? next : all
  }), [update, canvasId])
  React.useEffect(() => () => hold('会话已切换，点击立刻发送继续。'), [scope, hold])
  const enqueue = (text: string, config: Pick<CanvasQueuedMessage, 'model' | 'reasoningEffort' | 'selectedNodeIds' | 'attachments' | 'nativeSkill'>) => {
    if (!text.trim() || text.length > 256_000 || text.includes('\0')) throw new Error('消息为空或过长')
    update(all => {
      if (all.length >= CANVAS_QUEUE_LIMIT) throw new Error(`最多排队 ${CANVAS_QUEUE_LIMIT} 条，请先发送或删除部分消息`)
      return [...all, { ...config, id: crypto.randomUUID(), canvasId, text, createdAt: Date.now(), state: 'queued' }]
    })
  }
  const claim = (id: string): CanvasQueuedMessage | undefined => {
    let claimed: CanvasQueuedMessage | undefined
    update(all => {
      if (all.some(row => row.canvasId === canvasId && row.state === 'sending')) return all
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
    update(all => all.map(row => row.canvasId === canvasId && row.id === id && row.state !== 'sending'
      ? { ...row, id: crypto.randomUUID(), text, state: row.state === 'held' ? 'held' : 'queued', error: row.state === 'held' ? row.error : undefined } : row))
  }
  const startEdit = (id: string) => update(all => all.map(row => row.canvasId === canvasId && row.id === id && row.state !== 'sending'
    ? { ...row, state: 'editing', error: undefined } : row))
  const cancelEdit = (original: CanvasQueuedMessage) => update(all => all.map(row => row.canvasId === canvasId && row.id === original.id && row.state === 'editing'
    ? { ...row, state: original.state, error: original.error } : row))
  const restore = (id: string, state: CanvasQueuedMessage['state'], error?: string) => update(all => all.map(row => row.canvasId === canvasId && row.id === id
    ? { ...row, state, error } : row))
  return { scope, rows, enqueue, claim, remove, hold, edit, restore, startEdit, cancelEdit }
}
