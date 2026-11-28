import { describe, expect, it } from 'vitest'
import { createSmoothCanvasZoom } from './smoothCanvasZoom'

function harness() {
  let viewport = { zoom: 1, offset: { x: 0, y: 0 } }
  let id = 0
  const frames = new Map<number, (time: number) => void>()
  const controller = createSmoothCanvasZoom({
    read: () => viewport,
    write: (next) => { viewport = next },
    requestFrame: (fn) => { frames.set(++id, fn); return id },
    cancelFrame: (key) => { frames.delete(key) },
  })
  return {
    ...controller,
    viewport: () => viewport,
    pending: () => frames.size,
    tick: (time: number) => {
      const work = [...frames.values()]
      frames.clear()
      work.forEach((fn) => fn(time))
    },
  }
}

describe('smooth canvas zoom', () => {
  it('interpolates both zoom and offset while preserving the pointer anchor, then stops', () => {
    const h = harness()
    h.zoom(2, { x: 100, y: 200 })
    expect(h.viewport().zoom).toBe(1)
    h.tick(0)
    h.tick(80)
    const v = h.viewport()
    expect(v.zoom).toBeGreaterThan(1)
    expect(v.zoom).toBeLessThan(2)
    expect((100 - v.offset.x) / v.zoom).toBeCloseTo(100)
    expect((200 - v.offset.y) / v.zoom).toBeCloseTo(200)
    h.tick(160)
    expect(h.viewport()).toEqual({ zoom: 2, offset: { x: -100, y: -200 } })
    expect(h.pending()).toBe(0)
  })
  it('accumulates rapid events against the target without adding animation loops', () => {
    const h = harness()
    h.zoom(1.2, { x: 100, y: 100 })
    h.zoom(1.2, { x: 100, y: 100 })
    expect(h.pending()).toBe(1)
    h.tick(0)
    h.tick(160)
    expect(h.viewport().zoom).toBeCloseTo(1.44)
    expect(h.pending()).toBe(0)
  })
  it('cancels immediately without a trailing jump and discards the old target', () => {
    const h = harness()
    h.zoom(2, { x: 0, y: 0 })
    h.tick(0)
    h.tick(60)
    const stopped = h.viewport().zoom
    h.cancel()
    h.tick(300)
    expect(h.pending()).toBe(0)
    expect(h.viewport().zoom).toBe(stopped)
    h.zoom(.8, { x: 0, y: 0 })
    h.tick(400)
    h.tick(560)
    expect(h.viewport().zoom).toBeCloseTo(stopped * .8)
  })
  it('respects zoom limits and schedules nothing when already at the limit', () => {
    const h = harness()
    h.zoom(100, { x: 0, y: 0 })
    h.tick(0); h.tick(160)
    expect(h.viewport().zoom).toBe(3)
    h.zoom(2, { x: 0, y: 0 })
    expect(h.pending()).toBe(0)
    h.zoom(.001, { x: 0, y: 0 })
    h.tick(200); h.tick(360)
    expect(h.viewport().zoom).toBeCloseTo(.2)
  })
})
