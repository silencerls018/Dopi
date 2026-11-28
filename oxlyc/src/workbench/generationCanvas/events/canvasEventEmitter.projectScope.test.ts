import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
import { getDesktopBridge } from '../../../desktop/bridge'
import {
  emitCanvasGesture,
  getCanvasEventLastSeq,
  seedCanvasEventLastSeq,
  setCanvasEventProjectIdProvider,
} from './canvasEventEmitter'

afterEach(async () => {
  await vi.runAllTimersAsync()
  vi.useRealTimers()
  vi.mocked(getDesktopBridge).mockReturnValue(null)
  setCanvasEventProjectIdProvider(() => null)
})

describe('canvas event project ownership', () => {
  it('keeps an empty scene restore with its originating project when switching before the 50ms flush', async () => {
    vi.useFakeTimers()
    let active = 'project-b'
    const append = vi.fn(async () => ({ ok: true, count: 1, lastSeq: 1 }))
    vi.mocked(getDesktopBridge).mockReturnValue({ events: { append } } as unknown as NonNullable<ReturnType<typeof getDesktopBridge>>)
    setCanvasEventProjectIdProvider(() => active)
    emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } }])
    active = 'project-a'
    await vi.advanceTimersByTimeAsync(50)
    expect(append).toHaveBeenCalledWith('project-b', expect.any(Array))
  })

  it('does not let an old project append receipt advance the next project replay cursor', async () => {
    vi.useFakeTimers()
    let active = 'cursor-project-a'
    let complete!: (value: { lastSeq: number }) => void
    const append = vi.fn(() => new Promise(resolve => { complete = resolve }))
    vi.mocked(getDesktopBridge).mockReturnValue({ events: { append } } as unknown as NonNullable<ReturnType<typeof getDesktopBridge>>)
    setCanvasEventProjectIdProvider(() => active)
    seedCanvasEventLastSeq(2800)
    emitCanvasGesture([{ type: 'canvas.node.moved', payload: { nodeId: 'a', position: { x: 1, y: 1 } } }])
    await vi.advanceTimersByTimeAsync(50)
    active = 'cursor-project-b'
    seedCanvasEventLastSeq(20)
    complete({ lastSeq: 2801 })
    await Promise.resolve()
    expect(getCanvasEventLastSeq()).toBe(20)
    active = 'cursor-project-a'
    expect(getCanvasEventLastSeq()).toBe(2801)
  })

  it('still persists navigation snapshots when the undo journal only moves its cursor', async () => {
    vi.useFakeTimers()
    const append = vi.fn(async () => ({ ok: true, count: 1, lastSeq: 1 }))
    vi.mocked(getDesktopBridge).mockReturnValue({ events: { append } } as unknown as NonNullable<ReturnType<typeof getDesktopBridge>>)
    setCanvasEventProjectIdProvider(() => 'navigation-project')
    const snapshot = { nodes: [], edges: [], groups: [] }
    emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot } }], { historyNavigation: true })
    await vi.advanceTimersByTimeAsync(50)
    expect(append).toHaveBeenCalledWith('navigation-project', [expect.objectContaining({
      type: 'canvas.snapshot.restored', payload: { snapshot },
    })])
  })
})
