import { describe, expect, it } from 'vitest'
import { selectionMediaType, selectionSquareLayout } from './selectionSquareLayout'
import { NODE_RENDER_SAFETY } from '../model/generationNodeKinds'
import { CANVAS_COLUMN_GAP } from '../../../../electron/shared/canvasInsertionGeometry'
import { resolveNodeFootprintSize } from '../nodes/nodeSizing'
import { tidyCanvasLayout } from './tidyCanvasLayout'
import type { GenerationCanvasNode, GenerationResultType } from '../model/generationCanvasTypes'

function node(id: string, time?: number, type: GenerationResultType = 'image'): GenerationCanvasNode {
  return { id, title: id, kind: 'asset', position: { x: 100, y: 200 }, size: { width: 220, height: 160 },
    ...(time !== undefined ? { result: { id: `r-${id}`, type, createdAt: time } } : {}) }
}

describe('selected material square layout', () => {
  it('matches whole-canvas tidy spacing horizontally and vertically without square-cell padding', () => {
    const nodes = Array.from({ length: 9 }, (_, i) => {
      const image = node(`${i}`, i)
      return { ...image, result: { ...image.result!, width: 1024, height: 1024 } }
    })
    const selected = selectionSquareLayout(nodes, 'time')!
    const whole = tidyCanvasLayout(nodes, [], 1.4, 'type')
    const relativePositions = (positions: Map<string, { x: number; y: number }>) => {
      const points = [...positions.values()].sort((a, b) => a.y - b.y || a.x - b.x)
      return points.map(point => ({ x: point.x - points[0].x, y: point.y - points[0].y }))
    }
    expect(relativePositions(selected.positions)).toEqual(relativePositions(whole))
    const positions = relativePositions(selected.positions)
    const rendered = resolveNodeFootprintSize(nodes[0])
    expect(rendered.width).toBeGreaterThan(nodes[0].size!.width) // old files can be narrower than the rendered minimum
    expect(positions[1].x - positions[0].x - rendered.width).toBe(CANVAS_COLUMN_GAP)
    expect(positions[3].y - positions[0].y - rendered.height).toBe(NODE_RENDER_SAFETY)
  })
  it.each([[2, 2], [3, 2], [5, 3], [9, 3], [30, 6], [50, 8]])('reserves a square for %i mixed-size materials', (count, columns) => {
    const nodes = Array.from({ length: count }, (_, i) => ({ ...node(`${i}`, i), size: { width: 150 + i % 3 * 130, height: 90 + i % 4 * 170 } }))
    const original = JSON.stringify(nodes)
    const layout = selectionSquareLayout(nodes, 'time')!
    expect(layout.columns).toBe(columns)
    expect(layout.bounds.width).toBe(layout.bounds.height)
    expect(layout.positions.size).toBe(count)
    expect([...layout.positions.keys()][0]).toBe(`${count - 1}`)
    const boxes = nodes.map(n => {
      const size = resolveNodeFootprintSize(n)
      return { ...layout.positions.get(n.id)!, width: size.width + NODE_RENDER_SAFETY, height: size.height + NODE_RENDER_SAFETY }
    })
    for (const [index, box] of boxes.entries()) {
      expect(box.x + box.width).toBeLessThanOrEqual(layout.bounds.x + layout.bounds.width)
      expect(box.y + box.height).toBeLessThanOrEqual(layout.bounds.y + layout.bounds.height)
      for (const other of boxes.slice(index + 1)) expect(box.x < other.x + other.width && box.x + box.width > other.x && box.y < other.y + other.height && box.y + box.height > other.y).toBe(false)
    }
    expect(JSON.stringify(nodes)).toBe(original)
  })

  it('sorts actual result types in video/image/audio/text order, newest first within each', () => {
    const nodes = [node('text', 99, 'text'), node('old-image', 1), node('audio', 20, 'audio'), node('new-image', 10), node('video', 2, 'video')]
    expect([...selectionSquareLayout(nodes, 'type')!.positions.keys()]).toEqual(['video', 'new-image', 'old-image', 'audio', 'text'])
    expect([...selectionSquareLayout(nodes, 'time')!.positions.keys()]).toEqual(['text', 'audio', 'new-image', 'video', 'old-image'])
    expect(selectionMediaType(node('model', 2, 'model3d'))).toBeNull()
    expect(selectionMediaType({ ...node('tool'), kind: 'cthink' })).toBeNull()
  })

  it('keeps missing times last and ignores progress/rename changes, with stable ties', () => {
    const nodes = [node('z-unknown'), node('b', 20), node('a', 20), { ...node('imported'), meta: { createdAt: 10 } },
      { ...node('run'), runs: [{ id: 'run', status: 'running' as const, startedAt: 15, updatedAt: 9999 }] }]
    const before = selectionSquareLayout(nodes, 'time')!
    expect([...before.positions.keys()]).toEqual(['a', 'b', 'run', 'imported', 'z-unknown'])
    const moved = nodes.map(n => ({ ...n, title: 'renamed', position: before.positions.get(n.id)! }))
    expect(selectionSquareLayout(moved.reverse(), 'time')).toEqual(before)
    expect(selectionSquareLayout([], 'time')).toBeNull()
    expect(selectionSquareLayout([node('single')], 'time')).toBeNull()
  })

  it('wraps the whole square below a full row of obstacles without drifting sideways', () => {
    const nodes = [node('a', 1), node('b', 2)]
    const obstacle = { ...node('obstacle'), position: { x: -100000, y: -100000 }, size: { width: 200000, height: 200000 } }
    const bounds = selectionSquareLayout(nodes, 'time', [obstacle], { [obstacle.id]: obstacle.size })!.bounds
    expect(bounds.x).toBe(nodes[0].position.x)
    expect(bounds.y).toBeGreaterThanOrEqual(obstacle.position.y + obstacle.size.height + NODE_RENDER_SAFETY)
    expect(obstacle.position).toEqual({ x: -100000, y: -100000 })
  })
})
