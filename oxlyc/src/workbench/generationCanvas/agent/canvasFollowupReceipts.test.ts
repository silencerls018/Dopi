import { expect, it, vi } from 'vitest'
import { CANVAS_QUEUE_LIMIT, type CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { canvasFollowupReceipts } from './canvasFollowupReceipts'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

const state = vi.hoisted(() => ({ rows: [] as CanvasQueuedMessage[], pause: vi.fn() }))
vi.mock('../../ai/conversationPersistence', () => ({
  pauseChatQueue: state.pause,
  updateCanvasMessageQueue: (project: string, role: string, thread: string, apply: (rows: CanvasQueuedMessage[]) => CanvasQueuedMessage[]) => {
    expect([project, role, thread]).toEqual(['p', 'r', 't'])
    state.rows = apply(state.rows)
  },
}))

function fixture(full = false) {
  const row = (id: string): CanvasQueuedMessage => ({ id, canvasId: 'c', text: '同一句', state: 'queued', createdAt: 1 })
  state.rows = Array.from({ length: full ? CANVAS_QUEUE_LIMIT : 1 }, (_, n) => row('old' + n))
  state.pause.mockClear()
  let messages: WorkbenchAiMessage[] = ['a', 'u1', 'b', 'u2', 'c'].map(id => ({
    id, role: id.startsWith('u') ? 'user' : 'assistant', content: id, createdAt: 1,
  }))
  const receipts = canvasFollowupReceipts('p', 'r', 't', fn => { messages = fn(messages) })
  const rolledBack: string[] = []
  for (const [original, user, reply] of [['a', 'u1', 'b'], ['b', 'u2', 'c']]) {
    receipts.accepted({ original, user, reply, row: row(user), rollback: () => rolledBack.push(user) })
  }
  return { receipts, rolledBack, read: () => messages }
}

it('restores only returned IDs, once, before newer entries in the original order', () => {
  const { receipts, rolledBack, read } = fixture()
  receipts.pending(['u1', 'u2'])
  receipts.pending(['u1', 'u2'])
  expect(rolledBack).toEqual(['u2', 'u1'])
  expect(read()).toEqual([expect.objectContaining({ id: 'a', content: 'abc' })])
  expect(state.rows.map(r => [r.id, r.state])).toEqual([['u1', 'held'], ['u2', 'held'], ['old0', 'queued']])
  expect(state.pause).toHaveBeenCalledOnce()
  expect(() => receipts.check('u1')).toThrow('未处理')
})

it('keeps unconsumed text visible in the conversation when other rows fill the queue', () => {
  const { receipts, rolledBack, read } = fixture(true)
  const original = state.rows
  receipts.pending(['u2'])
  expect(rolledBack).toEqual(['u2'])
  expect(state.rows).toEqual(original)
  expect(read().at(-2)?.id).toBe('u2')
  expect(read().at(-1)).toMatchObject({ status: 'error', content: expect.stringContaining('未处理') })
})
