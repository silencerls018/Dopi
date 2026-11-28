import { afterEach, describe, expect, it, vi } from 'vitest'
import { meteorDelay, startCanvasMeteors } from './canvasMeteorScheduler'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
function setup(hidden = false, reduced = false) {
  vi.useFakeTimers()
  const doc = Object.assign(new EventTarget(), { hidden, createElement: vi.fn() })
  const motion = Object.assign(new EventTarget(), { matches: reduced })
  const children = new Set<unknown>()
  const animations: Array<{ cancel: ReturnType<typeof vi.fn>; onfinish?: () => void }> = []
  doc.createElement.mockImplementation(() => {
    const element = {
      style: {}, remove: () => children.delete(element),
      animate: vi.fn(() => { const animation = { cancel: vi.fn() }; animations.push(animation); return animation }),
    }
    return element
  })
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', { matchMedia: () => motion })
  const host = { clientWidth: 1000, clientHeight: 800, appendChild: (element: unknown) => children.add(element) } as unknown as HTMLElement
  const stop = startCanvasMeteors(host, () => 0)
  return { doc, motion, children, animations, stop }
}
describe('low-frequency background meteors', () => {
  it('keeps separate far and middle timing ranges', () => {
    expect(meteorDelay('far', () => 0)).toBe(20000)
    expect(meteorDelay('far', () => 1)).toBe(45000)
    expect(meteorDelay('middle', () => 0)).toBe(45000)
    expect(meteorDelay('middle', () => 1)).toBe(90000)
  })
  it('starts quietly, caps concurrent streaks at two, and cleans finished elements', () => {
    const state = setup()
    expect(state.children.size).toBe(0)
    vi.advanceTimersByTime(2999)
    expect(state.children.size).toBe(0)
    vi.advanceTimersByTime(1)
    expect(state.children.size).toBe(1)
    vi.advanceTimersByTime(60001)
    expect(state.children.size).toBe(2)
    state.animations[0].onfinish?.()
    expect(state.children.size).toBe(1)
    state.stop()
    expect(state.children.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('cancels immediately when hidden and resumes without a catch-up burst', () => {
    const state = setup()
    vi.advanceTimersByTime(20000)
    state.doc.hidden = true
    state.doc.dispatchEvent(new Event('visibilitychange'))
    expect(state.children.size).toBe(0)
    expect(state.animations[0].cancel).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    state.doc.hidden = false
    state.doc.dispatchEvent(new Event('visibilitychange'))
    expect(state.children.size).toBe(0)
    expect(vi.getTimerCount()).toBe(2)
    state.stop()
  })
  it('never schedules while reduced motion is enabled and stops on a live change', () => {
    const state = setup(false, true)
    expect(vi.getTimerCount()).toBe(0)
    state.motion.matches = false
    state.motion.dispatchEvent(new Event('change'))
    vi.advanceTimersByTime(20000)
    expect(state.children.size).toBe(1)
    state.motion.matches = true
    state.motion.dispatchEvent(new Event('change'))
    expect(state.children.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    state.stop()
    state.motion.matches = false
    state.motion.dispatchEvent(new Event('change'))
    expect(vi.getTimerCount()).toBe(0)
  })
})
