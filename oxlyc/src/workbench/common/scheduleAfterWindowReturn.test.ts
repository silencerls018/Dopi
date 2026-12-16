import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scheduleAfterWindowReturn } from './scheduleAfterWindowReturn'

describe('window return work', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', {
      requestAnimationFrame: (fn: () => void) => setTimeout(fn, 16),
      cancelAnimationFrame: clearTimeout,
      requestIdleCallback: (fn: () => void) => setTimeout(fn, 10),
      cancelIdleCallback: clearTimeout,
    })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('lets the restored window paint, then runs once when idle', () => {
    const work = vi.fn()
    scheduleAfterWindowReturn(work)
    vi.advanceTimersByTime(32)
    expect(work).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10)
    expect(work).toHaveBeenCalledOnce()
    vi.runAllTimers()
    expect(work).toHaveBeenCalledOnce()
  })

  it('still revalidates when a covered window cannot produce a frame', () => {
    window.requestAnimationFrame = () => 1
    const work = vi.fn()
    scheduleAfterWindowReturn(work)
    vi.advanceTimersByTime(500)
    expect(work).toHaveBeenCalledOnce()
  })

  it.each([0, 20, 34])('cancels pending work after %i ms when leaving the project', ms => {
    const work = vi.fn()
    const cancel = scheduleAfterWindowReturn(work)
    vi.advanceTimersByTime(ms)
    cancel()
    vi.runAllTimers()
    expect(work).not.toHaveBeenCalled()
  })
})
