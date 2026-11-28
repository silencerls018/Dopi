import { describe, expect, it } from 'vitest'
import { retainCanvasNodes, NODE_RETENTION_LIMIT } from './canvasNodeRetention'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
const nodes = Array.from({ length: 30 }, (_, i) => ({ id: String(i), kind: 'asset', position: { x: 0, y: 0 }, size: { width: 100, height: 100 } } as GenerationCanvasNode))
const base = { nodes, visible: [], previous: new Map(nodes.map((n) => [n.id, Infinity])), now: 100, zoom: 1, offset: { x: 0, y: 0 }, stageSize: { width: 1000, height: 800 } }

describe('bounded node retention', () => {
  it('caps extra nodes and expires them without extending deadlines', () => {
    const first = retainCanvasNodes(base)
    expect(first.nodes).toHaveLength(NODE_RETENTION_LIMIT)
    expect(first.nextExpiry).toBe(4100)
    const next = retainCanvasNodes({ ...base, previous: first.deadlines, now: 900 })
    expect(next.nextExpiry).toBe(4100)
    expect(retainCanvasNodes({ ...base, previous: next.deadlines, now: 4099 }).nodes).toHaveLength(NODE_RETENTION_LIMIT)
    expect(retainCanvasNodes({ ...base, previous: next.deadlines, now: 4100 }).nodes).toEqual([])
  })
  it('keeps current node objects and document order on return', () => {
    const edited = { ...nodes[0], title: 'edited' }
    const result = retainCanvasNodes({ ...base, nodes: [edited, nodes[1]], visible: [nodes[1]] })
    expect(result.nodes).toEqual([edited, nodes[1]])
    expect(result.nodes[0]).toBe(edited)
    expect(result.deadlines.get('1')).toBe(Infinity)
  })
  it('never retains deleted nodes, distant nodes or hidden stages', () => {
    expect(retainCanvasNodes({ ...base, nodes: [] }).nodes).toEqual([])
    expect(retainCanvasNodes({ ...base, offset: { x: 10000, y: 0 } }).nodes).toEqual([])
    expect(retainCanvasNodes({ ...base, stageSize: { width: 0, height: 0 } }).nodes).toEqual([])
  })
  it('an empty history does not mount offscreen nodes', () => {
    expect(retainCanvasNodes({ ...base, previous: new Map() }).nodes).toEqual([])
  })
})
