import { describe, expect, it } from 'vitest'
import { computeCanvasEdgeAutoPanDelta } from './CanvasEdgeAutoPan'

const rect = { left: 100, top: 50, width: 800, height: 600 }

describe('canvas edge auto pan direction', () => {
  it('stays still away from the edges', () => {
    expect(computeCanvasEdgeAutoPanDelta(500, 350, rect)).toEqual({ x: 0, y: 0 })
  })

  it('moves the viewport toward the pointer at all four edges', () => {
    expect(computeCanvasEdgeAutoPanDelta(105, 350, rect).x).toBeGreaterThan(0)
    expect(computeCanvasEdgeAutoPanDelta(895, 350, rect).x).toBeLessThan(0)
    expect(computeCanvasEdgeAutoPanDelta(500, 55, rect).y).toBeGreaterThan(0)
    expect(computeCanvasEdgeAutoPanDelta(500, 645, rect).y).toBeLessThan(0)
  })

  it('accelerates as the pointer approaches an edge', () => {
    const near = computeCanvasEdgeAutoPanDelta(102, 350, rect).x
    const farther = computeCanvasEdgeAutoPanDelta(150, 350, rect).x
    expect(near).toBeGreaterThan(farther)
  })
})
