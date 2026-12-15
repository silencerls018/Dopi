import { beforeEach, expect, it, vi } from 'vitest'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import { updateCanvasMessageQueue } from '../../ai/conversationPersistence'
import { getCanvasAssistantConnection } from './canvasAssistantTurn'
import { drainNextCanvasMessage } from './drainNextCanvasMessage'

vi.mock('../../ai/conversationPersistence', () => ({ updateCanvasMessageQueue: vi.fn() }))
vi.mock('./canvasAssistantTurn', () => ({ getCanvasAssistantConnection: vi.fn(() => ({ turn: null })) }))

let rows: CanvasQueuedMessage[]
const row = (id: string, canvasId: string, state: CanvasQueuedMessage['state'] = 'queued'): CanvasQueuedMessage =>
  ({ id, text: id, canvasId, createdAt: 1, state })
const drain = (send: (item: CanvasQueuedMessage) => boolean, ready?: (item: CanvasQueuedMessage) => boolean) =>
  drainNextCanvasMessage('project', 'role', 'thread', send, ready)

beforeEach(() => {
  vi.clearAllMocks()
  rows = []
  vi.mocked(updateCanvasMessageQueue).mockImplementation((_project, _role, _thread, update) => { rows = update(rows) })
})

it('takes the oldest eligible canvas head and guards against re-entry until delivery', () => {
  rows = [row('paused', 'one', 'held'), row('later', 'one'), row('first', 'two'), row('second', 'two')]
  const again = vi.fn(() => true)
  const start = vi.fn((message: CanvasQueuedMessage) => {
    expect(rows.find(item => item.id === message.id)?.state).toBe('sending')
    expect(drain(again)).toBe(false)
    return true
  })
  expect(drain(start)).toBe(true)
  expect(start.mock.calls[0][0]).toMatchObject({ id: 'first', canvasId: 'two' })
  rows = rows.filter(item => item.id !== 'first')
  expect(drain(start)).toBe(true)
  expect(start.mock.calls[1][0].id).toBe('second')
  expect(again).not.toHaveBeenCalled()
})

it('waits while a live turn owns this thread or the owning canvas is not ready', () => {
  const pending = row('first', 'one')
  rows = [pending]
  vi.mocked(getCanvasAssistantConnection).mockReturnValueOnce({ turn: {} } as ReturnType<typeof getCanvasAssistantConnection>)
  const send = vi.fn(() => true)
  expect(drain(send)).toBe(false)
  const previous = rows
  expect(drain(send, () => false)).toBe(false)
  expect(rows).toBe(previous)
  expect(send).not.toHaveBeenCalled()
})

it('preserves an unstarted message and holds an uncertain send without repeating it', () => {
  const first = row('first', 'one')
  rows = [first, row('second', 'one')]
  expect(drain(() => false)).toBe(false)
  expect(rows[0]).toBe(first)
  expect(drain(() => { throw new Error('transport') })).toBe(false)
  expect(rows[0]).toMatchObject({ state: 'held', error: expect.stringContaining('transport') })
  expect(drain(() => true)).toBe(false)
})
