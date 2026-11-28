import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', () => ({ default: {
  createContext: (value: unknown) => value,
  useRef: (value: unknown) => ({ current: value }),
  useCallback: (callback: unknown) => callback,
  useMemo: (callback: () => unknown) => callback(),
  useEffect: () => {},
} }))
// React is mocked above; this invokes a controller factory rather than rendering a hook.
import { useCanvasEdgeAutoPanController as createControllerForTest } from './CanvasEdgeAutoPan'

let frames: Map<number, FrameRequestCallback>
let nextId: number
beforeEach(() => {
  frames = new Map(); nextId = 0
  vi.stubGlobal('window', {
    requestAnimationFrame: (callback: FrameRequestCallback) => { frames.set(++nextId, callback); return nextId },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  })
})
afterEach(() => vi.unstubAllGlobals())
function frame() {
  const pending = [...frames.values()]; frames.clear()
  pending.forEach((callback) => callback(0))
}
function setup() {
  const bounds = { left: 0, top: 0, width: 1000, height: 800 }
  const stage = { getBoundingClientRect: vi.fn(() => bounds),
    getAttribute: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn() }
  const setViewport = vi.fn()
  const controller = createControllerForTest({ current: stage } as never, setViewport)
  return { bounds, stage, setViewport, controller }
}
describe('edge autopan scheduler', () => {
  it('coalesces pointer updates and stops checking when away from the edges', () => {
    const { controller, stage, setViewport } = setup()
    for (let n = 0; n < 100; n++) controller.update(500 + n, 400, vi.fn())
    expect(frames.size).toBe(1)
    frame(); frame(); frame()
    expect(stage.getBoundingClientRect).toHaveBeenCalledTimes(1)
    expect(setViewport).not.toHaveBeenCalled()
    expect(frames.size).toBe(0)
  })
  it('wakes on edge entry, keeps panning with a stationary pointer, and sleeps on exit', () => {
    const { controller, setViewport } = setup()
    const onPan = vi.fn()
    controller.update(500, 400, onPan); frame()
    controller.update(995, 400, onPan); frame(); frame()
    expect(setViewport).toHaveBeenCalledTimes(2)
    expect(onPan.mock.calls[0][0].x).toBeLessThan(0)
    controller.update(500, 400, onPan); frame()
    expect(frames.size).toBe(0)
    expect(setViewport).toHaveBeenCalledTimes(2)
  })
  it('reads current bounds on the next update after a resize', () => {
    const { controller, bounds, setViewport } = setup()
    controller.update(500, 400, vi.fn()); frame()
    bounds.width = 520
    controller.update(500, 400, vi.fn()); frame()
    expect(setViewport).toHaveBeenCalledTimes(1)
    controller.stop()
    expect(frames.size).toBe(0)
  })
  it('does not reschedule when the pan callback stops the gesture', () => {
    const { controller } = setup()
    controller.update(995, 400, () => controller.stop()); frame()
    expect(frames.size).toBe(0)
  })
})
