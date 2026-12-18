import { describe, expect, it } from 'vitest'
import { CANVAS_COLUMN_GAP, NODE_RENDER_SAFETY } from '../../../../electron/shared/canvasInsertionGeometry'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { canvasLayoutSize } from './canvasLayoutMetrics'
import { canvasDraftAnchor, layoutCanvasDrafts } from './layoutCanvasDrafts'
import { registerInsertionViewport } from './insertionViewport'
import { planTidyCategory } from './tidyCanvasLayout'

const card = (id: string, ratio = '16:9'): GenerationCanvasNode => ({
  id, kind: 'image', title: id, meta: { aspect_ratio: ratio }, categoryId: 'shots', position: { x: 160, y: 160 },
})

function checkClear(nodes: GenerationCanvasNode[]) {
  for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
    if (a.categoryId !== b.categoryId) continue
    const p = a.position, q = b.position, u = canvasLayoutSize(a), v = canvasLayoutSize(b)
    expect(p.x + u.width + CANVAS_COLUMN_GAP <= q.x + 0.01 || q.x + v.width + CANVAS_COLUMN_GAP <= p.x + 0.01
      || p.y + u.height + NODE_RENDER_SAFETY <= q.y + 0.01 || q.y + v.height + NODE_RENDER_SAFETY <= p.y + 0.01).toBe(true)
  }
}

describe('workflow draft insertion', () => {
  it.each([2, 4, 10, 19, 50])('matches Tidy for %i mixed-aspect images, including editor space', count => {
    const nodes = Array.from({ length: count }, (_, i) => card(String(i), ['16:9', '9:16', '1:1', '2:1'][i % 4]))
    const positions = layoutCanvasDrafts(nodes, [])
    const tidy = planTidyCategory({ nodes, edges: [], groups: [] }, { mode: 'flow', targetAspect: 1.6 })
    expect(positions).toEqual(nodes.map(n => tidy.positions.get(n.id)))
    expect(new Set(positions.map(p => p.x)).size).toBeGreaterThan(1)
    if (count >= 10) expect(new Set(positions.map(p => p.y)).size).toBeGreaterThan(1)
    checkClear(nodes.map((n, i) => ({ ...n, position: positions[i] })))
  })

  it('wraps repeated single calls on a full viewport without overlapping or shifting any earlier row', () => {
    const stop = registerInsertionViewport(() => ({ x: 0, y: 0, width: 2000, height: 900 }))
    try {
      const nodes: GenerationCanvasNode[] = []
      for (let i = 0; i < 9; i++) {
        const next = card(String(i))
        const before = structuredClone(nodes)
        next.position = layoutCanvasDrafts([next], nodes)[0]
        expect(nodes).toEqual(before)
        nodes.push(next)
      }
      checkClear(nodes)
      const columns = nodes.slice(0, 3).map(n => n.position.x)
      expect(new Set(columns).size).toBe(3)
      expect(nodes.slice(3, 6).map(n => n.position.x)).toEqual(columns)
      expect(nodes.slice(6).map(n => n.position.x)).toEqual(columns)
    } finally { stop() }
  })

  it('avoids the entire locked frame, including a gap inside it, without leaking obstacles across categories', () => {
    const existing = [card('old'), { ...card('busy'), position: { x: 2200, y: 160 }, status: 'queued' as const }]
    const group: NodeGroup = { id: 'locked', categoryId: 'shots', name: 'group', layoutLocked: true,
      nodeIds: existing.map(n => n.id), createdAt: 1, updatedAt: 1 }
    const before = structuredClone(existing)
    const anchor = { x: 1100, y: 160 }
    const drafts = [card('image'), { ...card('prop'), categoryId: 'prop' }]
    const [image, prop] = layoutCanvasDrafts(drafts, existing, { groups: [group], anchor })
    expect(image.x).toBeGreaterThan(existing[1].position.x)
    expect(prop).toEqual(anchor)
    expect(existing).toEqual(before)
  })

  it('keeps client order while following the direction of a connected production', () => {
    const parent = card('parent')
    const nodes = [{ ...card('video'), kind: 'video' as const }, card('image'), { ...card('text'), kind: 'text' as const }]
    const anchor = canvasDraftAnchor(parent)
    const edges = [{ source: 'text', target: 'image' }, { source: 'image', target: 'video' }]
    const [video, image, text] = layoutCanvasDrafts(nodes, [parent], { edges, anchor })
    expect(text).toEqual(anchor)
    expect(video.y).toBe(text.y)
    expect(text.x).toBeLessThan(image.x)
    expect(image.x).toBeLessThan(video.x)
    checkClear([parent, { ...nodes[0], position: video }, { ...nodes[1], position: image }, { ...nodes[2], position: text }])
  })
})
