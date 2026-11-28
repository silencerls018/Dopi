import { afterEach, expect, it, vi } from 'vitest'
import { afterCanvasInteraction, canvasInteractionBusy, trackCanvasInteractions } from './canvasInteractionQuiet'

let cleanup: (() => void) | undefined
afterEach(() => { cleanup?.(); cleanup = undefined; vi.useRealTimers(); vi.unstubAllGlobals() })

it('keeps deferred work out of two consecutive node drags and recovers on pointer cancellation', () => {
  vi.useFakeTimers()
  vi.setSystemTime(10000)
  class Target { closest() { return this } }
  const doc = new EventTarget(), win = new EventTarget()
  vi.stubGlobal('Element', Target)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
  cleanup = trackCanvasInteractions()
  const pointer = (type: string, surface: EventTarget) => {
    const event = new Event(type)
    Object.defineProperties(event, { pointerId: { value: 1 }, target: { value: new Target() } })
    surface.dispatchEvent(event)
  }
  pointer('pointerdown', doc)
  const work = vi.fn()
  afterCanvasInteraction(work, 32)
  vi.advanceTimersByTime(1000)
  expect(work).not.toHaveBeenCalled()
  pointer('pointerup', win)
  vi.advanceTimersByTime(50)
  pointer('pointerdown', doc)
  vi.advanceTimersByTime(1000)
  expect(work).not.toHaveBeenCalled()
  pointer('pointercancel', win)
  vi.advanceTimersByTime(400)
  expect(work).toHaveBeenCalledOnce()
  expect(canvasInteractionBusy()).toBe(false)
})

it('cancels obsolete panel work when another node is selected', () => {
  vi.useFakeTimers()
  vi.setSystemTime(20000)
  const oldPanel = vi.fn(), currentPanel = vi.fn()
  const cancel = afterCanvasInteraction(oldPanel)
  cancel()
  afterCanvasInteraction(currentPanel)
  vi.advanceTimersByTime(500)
  expect(oldPanel).not.toHaveBeenCalled()
  expect(currentPanel).toHaveBeenCalledOnce()
})

it('keeps cache-miss generation quiet during portal scrolling and recovers after the last wheel event', () => {
  vi.useFakeTimers()
  vi.setSystemTime(30000)
  class Target {
    constructor(private selector: string) {}
    closest(selectors: string) { return selectors.includes(this.selector) ? this : null }
  }
  const doc = new EventTarget(), win = new EventTarget()
  vi.stubGlobal('Element', Target); vi.stubGlobal('document', doc); vi.stubGlobal('window', win)
  cleanup = trackCanvasInteractions()
  const wheel = (selector: string) => {
    const event = new Event('wheel')
    Object.defineProperty(event, 'target', { value: new Target(selector) })
    doc.dispatchEvent(event)
  }
  wheel('[data-mention-list]')
  expect(canvasInteractionBusy()).toBe(true)
  const work = vi.fn()
  afterCanvasInteraction(work, 32)
  vi.advanceTimersByTime(150)
  wheel('[data-asset-browser-scroll]')
  vi.advanceTimersByTime(150)
  expect(work).not.toHaveBeenCalled()
  vi.advanceTimersByTime(300)
  expect(work).toHaveBeenCalledOnce()
  expect(canvasInteractionBusy()).toBe(false)
  wheel('.unrelated-page')
  expect(canvasInteractionBusy()).toBe(false)
})

it('tracks portal controls through pointer release outside their panel', () => {
  vi.useFakeTimers()
  vi.setSystemTime(40000)
  class Target { closest(selectors: string) { return selectors.includes('[data-canvas-pointer-lock="true"]') ? this : null } }
  const doc = new EventTarget(), win = new EventTarget()
  vi.stubGlobal('Element', Target); vi.stubGlobal('document', doc); vi.stubGlobal('window', win)
  cleanup = trackCanvasInteractions()
  const down = new Event('pointerdown')
  Object.defineProperties(down, { pointerId: { value: 12 }, target: { value: new Target() } })
  doc.dispatchEvent(down)
  vi.advanceTimersByTime(1000)
  expect(canvasInteractionBusy()).toBe(true)
  const up = new Event('pointerup')
  Object.defineProperty(up, 'pointerId', { value: 12 }); win.dispatchEvent(up)
  vi.advanceTimersByTime(201)
  expect(canvasInteractionBusy()).toBe(false)
})
