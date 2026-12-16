import { describe, expect, it } from 'vitest'
import { resolveCanvasEdgePreviewGeometry } from './canvasDragPreview'
import { buildFlowTrack, createFlowTrackSelector, flowHead, onscreenTracks, pointAlongFlow } from './connectionFlow'

const node = (x: number, y: number) => ({ x, y, width: 80, height: 60 })
const makeEdge = (x: number, y: number) => ({
  id: 'source-target', active: false, incident: false,
  curve: resolveCanvasEdgePreviewGeometry(node(400, 200), node(x, y)),
})
const view = { zoom: 1, x: 0, y: 0, width: 800, height: 600 }

describe('connection light trails', () => {
  it.each([[800, 200], [0, 200], [800, 810], [0, -370]])('travels along the output-to-input curve to (%i, %i)', (x, y) => {
    const edge = makeEdge(x, y)
    const { startX, startY, endX, endY } = edge.curve
    const track = buildFlowTrack(edge)
    expect(pointAlongFlow(track, -1)).toMatchObject({ x: startX, y: startY })
    expect(pointAlongFlow(track, track.length + 1)).toMatchObject({ x: endX, y: endY })
    const half = pointAlongFlow(track, track.length / 2)
    expect(half.x).toBeCloseTo((startX + endX) / 2)
    expect(half.y).toBeCloseTo((startY + endY) / 2)
    const points = [0.2, 0.35, 0.5, 0.65].map(f => pointAlongFlow(track, f * track.length))
    for (let i = 1; i < points.length; i++) {
      const dx = points[i].x - points[i - 1].x
      const dy = points[i].y - points[i - 1].y
      expect(Math.sign(dx)).toBe(Math.sign(endX - startX))
      expect(Math.hypot(dx, dy) / track.length).toBeCloseTo(0.15, 2)
    }
  })

  it('preserves phase and distance samples across selection while recomputing a moved endpoint', () => {
    const select = createFlowTrackSelector()
    const edge = makeEdge(700, 340)
    const [a] = select([edge])
    const [b, c] = select([{ ...edge, incident: true }, { ...edge, id: 'second' }])
    expect(b.points).toBe(a.points)
    expect(b.incident).toBe(true)
    expect(a.incident).toBe(false)
    expect(flowHead(a, 1)).toBe(flowHead(b, 1))
    expect(flowHead(c, 1)).not.toBe(flowHead(a, 1))
    expect(flowHead(b, 1 + b.period)).toBeCloseTo(flowHead(b, 1))
    const [moved] = select([makeEdge(700, 480)])
    expect(moved.points).not.toBe(a.points)
  })

  it('limits work to the viewport on an extremely long line in either direction', () => {
    for (const x of [-1_000_000, 1_000_000]) {
      const track = buildFlowTrack(makeEdge(x, 200))
      const [slice] = onscreenTracks([track], { ...view, x: -x / 2 })
      expect(slice.start).toBeGreaterThan(490_000)
      expect(slice.end - slice.start).toBeLessThan(850)
      expect(onscreenTracks([track], { ...view, y: 400 })).toEqual([])
    }
  })
})
