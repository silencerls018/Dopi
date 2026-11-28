import { describe, expect, it } from 'vitest'
import {
  createEndTimeViewportBinding,
  updateEndTimeViewportBinding,
  resolveEndTimeCameraTarget,
  END_TIME_DEFAULT_DISTANCE,
  END_TIME_MIN_DISTANCE,
  END_TIME_MAX_DISTANCE,
} from './endTimeCamera'
import type { EndTimeViewportBinding } from './endTimeCamera'

const target = (binding: EndTimeViewportBinding, manualDistance = END_TIME_DEFAULT_DISTANCE, width = 1200, height = 800) =>
  resolveEndTimeCameraTarget({ binding, manualDistance, width, height, canvasMode: true })

const initial = () => updateEndTimeViewportBinding(createEndTimeViewportBinding(), { x: 0, y: 0, zoom: 1 })

describe('end-of-time camera and canvas viewport', () => {
  it('opens projects at their saved offset and zoom without moving the background', () => {
    const binding = updateEndTimeViewportBinding(createEndTimeViewportBinding(), { x: 2800, y: -1750, zoom: .32 })
    expect(target(binding)).toEqual({ distance: END_TIME_DEFAULT_DISTANCE, panX: 0, panY: 0 })
    expect(binding.anchor).not.toBe(binding.viewport)
  })

  it('waits for a complete valid viewport before anchoring and retains that first snapshot', () => {
    let binding = updateEndTimeViewportBinding(createEndTimeViewportBinding(), { x: 1300, zoom: 0 })
    expect(binding.anchor).toBeNull()
    binding = updateEndTimeViewportBinding(binding, { y: -400, zoom: Number.NaN })
    expect(binding.anchor).toBeNull()
    binding = updateEndTimeViewportBinding(binding, { zoom: .6 })
    const anchor = binding.anchor
    binding = updateEndTimeViewportBinding(binding, { x: 1500, zoom: 1.2 })
    expect(binding.anchor).toBe(anchor)
    expect(binding.anchor).toEqual({ x: 1300, y: -400, zoom: .6 })
  })

  it('makes a twofold canvas zoom visibly magnify the core without adding pan when centered', () => {
    const before = initial()
    const after = updateEndTimeViewportBinding(before, { x: -600, y: -400, zoom: 2 })
    const start = target(before), end = target(after)
    // Projected radius is inversely proportional to camera distance for the fixed field of view.
    expect(start.distance / end.distance).toBeGreaterThan(1.35)
    expect(start.distance / end.distance).toBeLessThan(1.45)
    expect(end.panX).toBeCloseTo(0)
    expect(end.panY).toBeCloseTo(0)
  })

  it('preserves a saved center even when centered zoom changes large nonzero canvas offsets', () => {
    const before = updateEndTimeViewportBinding(createEndTimeViewportBinding(), { x: 2400, y: -800, zoom: .5 })
    const after = updateEndTimeViewportBinding(before, { x: 4200, y: -2000, zoom: 1 })
    expect(target(after).panX).toBeCloseTo(0)
    expect(target(after).panY).toBeCloseTo(0)
    expect(target(after).distance).toBeLessThan(target(before).distance * .75)
  })

  it('combines manual dolly with canvas zoom and resetting dolly preserves the canvas viewport', () => {
    const binding = updateEndTimeViewportBinding(initial(), { x: -600, y: -400, zoom: 2 })
    const snapshot = JSON.stringify(binding)
    const reset = target(binding)
    const pulledBack = target(binding, 28)
    expect(pulledBack.distance / reset.distance).toBeCloseTo(28 / END_TIME_DEFAULT_DISTANCE)
    expect(reset.distance).toBeLessThan(END_TIME_DEFAULT_DISTANCE)
    expect(JSON.stringify(binding)).toBe(snapshot)
  })

  it('produces perceptible pan in pixels and normalizes it independently for each viewport axis', () => {
    const binding = updateEndTimeViewportBinding(initial(), { x: 200, y: -100 })
    const desktop = target(binding, END_TIME_DEFAULT_DISTANCE, 1200, 800)
    const wide = target(binding, END_TIME_DEFAULT_DISTANCE, 1800, 900)
    expect(desktop.panX * 1200).toBeCloseTo(48)
    expect(desktop.panY * 800).toBeCloseTo(-24)
    expect(wide.panX * 1800).toBeCloseTo(48)
    expect(wide.panY * 900).toBeCloseTo(-24)
  })

  it('keeps the core outside the camera and the composition bounded at extreme zoom and pan', () => {
    for (const zoom of [1e-10, 1e10]) {
      const binding = updateEndTimeViewportBinding(initial(), { x: 1e8, y: -1e8, zoom })
      const result = target(binding)
      expect(result.distance).toBeGreaterThanOrEqual(END_TIME_MIN_DISTANCE)
      expect(result.distance).toBeLessThanOrEqual(END_TIME_MAX_DISTANCE)
      expect(Math.abs(result.panX)).toBeLessThanOrEqual(.22)
      expect(Math.abs(result.panY)).toBeLessThanOrEqual(.22)
    }
  })

  it('ignores invalid live values instead of poisoning the next camera frame', () => {
    const before = initial()
    const after = updateEndTimeViewportBinding(before, { x: Infinity, y: NaN, zoom: -1 })
    expect(after.viewport).toEqual(before.viewport)
    expect(target(after, NaN, 0, Infinity)).toEqual({ distance: END_TIME_DEFAULT_DISTANCE, panX: 0, panY: 0 })
  })

  it('leaves the standalone observation camera independent from editor transforms', () => {
    const binding = updateEndTimeViewportBinding(initial(), { x: 1000, y: -700, zoom: 4 })
    expect(resolveEndTimeCameraTarget({ binding, width: 1200, height: 800, manualDistance: 24, canvasMode: false }))
      .toEqual({ distance: 24, panX: 0, panY: 0 })
  })
})
