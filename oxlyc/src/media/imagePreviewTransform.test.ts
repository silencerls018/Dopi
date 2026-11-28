import { describe, expect, it } from 'vitest'
import { boundImagePreview, fitImagePreview, imagePreviewScales, imagePreviewWheelFactor, zoomImagePreview } from './imagePreviewTransform'

describe('original image preview geometry', () => {
  it('keeps the pointed source pixel stationary while zooming in and back out', () => {
    const view = { scale: 0.25, x: -35, y: 70 }, anchor = { x: 231, y: -119 }
    const zoomed = zoomImagePreview(view, 1.5, anchor)
    expect((anchor.x - zoomed.x) / zoomed.scale).toBe((anchor.x - view.x) / view.scale)
    expect((anchor.y - zoomed.y) / zoomed.scale).toBe((anchor.y - view.y) / view.scale)
    expect(zoomImagePreview(zoomed, view.scale, anchor)).toEqual(view)
  })
  it('fits large and tall images with room around the image', () => {
    expect(imagePreviewScales({ width: 4000, height: 2000 }, { width: 1024, height: 768 }).fit).toBe(0.25)
    expect(imagePreviewScales({ width: 1000, height: 4000 }, { width: 1024, height: 768 }).fit).toBe(744 / 4000)
  })
  it('does not upscale small images and maps native pixels correctly on HiDPI', () => {
    const size = { width: 320, height: 200 }, viewport = { width: 1400, height: 900 }
    expect(imagePreviewScales(size, viewport)).toEqual({ fit: 1, native: 1, max: 8 })
    expect(imagePreviewScales(size, viewport, 2)).toEqual({ fit: 0.5, native: 0.5, max: 4 })
  })
  it('allows anchored movement across letterbox space without losing the image offscreen', () => {
    const image = { width: 1600, height: 400 }, viewport = { width: 1000, height: 800 }
    const anchored = zoomImagePreview(fitImagePreview(0.5), 0.8, { x: 200, y: 100 })
    expect(boundImagePreview(anchored, image, viewport)).toEqual(anchored)
    const extreme = boundImagePreview({ scale: 1, x: 1e6, y: -1e6 }, image, viewport)
    expect(extreme.x).toBe(1236)
    expect(extreme.y).toBe(-536)
  })
  it('normalizes wheel units and bounds extreme deltas', () => {
    expect(imagePreviewWheelFactor(3, 1, 800)).toBe(imagePreviewWheelFactor(48, 0, 800))
    expect(imagePreviewWheelFactor(1, 2, 800)).toBe(imagePreviewWheelFactor(300, 0, 800))
    expect(imagePreviewWheelFactor(-1e8, 0, 800)).toBeLessThan(2)
    expect(imagePreviewWheelFactor(-120, 0, 800) * imagePreviewWheelFactor(120, 0, 800)).toBeCloseTo(1)
  })
})
