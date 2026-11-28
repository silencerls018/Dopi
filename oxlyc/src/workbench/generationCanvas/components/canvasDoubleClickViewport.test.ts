import { describe, expect, it } from 'vitest'
import {
  CANVAS_MIN_ZOOM,
  CANVAS_DOUBLE_CLICK_ZOOM,
  resolveCanvasDoubleClickViewport,
} from './canvasDoubleClickViewport'

describe('resolveCanvasDoubleClickViewport', () => {
  it('focuses the double-clicked canvas point at the reset-view zoom', () => {
    const result = resolveCanvasDoubleClickViewport({
      currentZoom: 0.5,
      currentOffset: { x: 100, y: 50 },
      stagePoint: { x: 300, y: 250 },
      stageSize: { width: 1000, height: 800 },
    })

    expect(result).toEqual({
      zoom: CANVAS_DOUBLE_CLICK_ZOOM,
      offset: { x: -300, y: -400 },
    })
  })

  it('toggles from the reset-view zoom to the minimum zoom while keeping focus', () => {
    const result = resolveCanvasDoubleClickViewport({
      currentZoom: CANVAS_DOUBLE_CLICK_ZOOM,
      currentOffset: { x: 0, y: 0 },
      stagePoint: { x: 250, y: 200 },
      stageSize: { width: 1000, height: 800 },
    })

    expect(result).toEqual({
      zoom: CANVAS_MIN_ZOOM,
      offset: { x: 475, y: 380 },
    })
  })
})
