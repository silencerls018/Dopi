import { describe, expect, it } from 'vitest'
import { getCanvasLayoutProtection, planCanvasLayout } from './canvasWorkflowLayout'

type Graph = Parameters<typeof planCanvasLayout>[0]
type Node = Graph['nodes'][number]
const card = (id: string, extra: Partial<Node> = {}): Node => ({
  id, kind: 'image', position: { x: 10, y: 15 }, size: { width: 300, height: 210 }, ...extra,
})
const edge = (source: string, target: string) => ({ source, target })
const group = (id: string, nodeIds: string[], parentGroupId?: string) => ({ id, name: id, nodeIds, parentGroupId })
function check(graph: Graph) {
  const before = structuredClone(graph)
  const plan = planCanvasLayout(graph)
  expect(graph).toEqual(before)
  const again = planCanvasLayout({ ...graph, nodes: graph.nodes.map(n => ({ ...n, position: plan.positions.get(n.id)! })) })
  expect(again.summary.movedCount).toBe(0)
  expect(again.summary.beforeOverlapCount).toBe(plan.summary.overlapCount)
  expect(plan.positions.size).toEqual(graph.nodes.length)
  return plan
}

describe('shared production layout', () => {
  it('wraps complete keyframe/video pairs sharing one reference across multiple columns', () => {
    const frames = Array.from({ length: 10 }, (_, i) => card('frame' + i))
    const videos = frames.map(f => card('video' + f.id, { kind: 'video' }))
    const { positions, summary } = check({
      nodes: [card('reference'), ...frames, ...videos],
      edges: frames.flatMap((f, i) => [edge('reference', f.id), edge(f.id, videos[i].id)]),
    })
    const points = frames.map(n => positions.get(n.id)!)
    expect(new Set(points.map(p => p.x)).size).toBeGreaterThan(1)
    expect(new Set(points.map(p => p.y)).size).toBeGreaterThan(1)
    for (const [i, point] of points.entries()) {
      const video = positions.get(videos[i].id)!
      expect(video.x).toBeGreaterThan(point.x)
      expect(video.y).toBe(point.y)
    }
    expect(summary.overlapCount).toBe(0)
  })
  it('wraps many parallel references and outputs without reversing the workflow', () => {
    const siblings = Array.from({ length: 12 }, (_, i) => card('shot' + i))
    const graph = { nodes: [card('video'), ...siblings, card('source')],
      edges: siblings.flatMap(n => [edge('source', n.id), edge(n.id, 'video')]) }
    const { positions, summary } = check(graph)
    const points = siblings.map(n => positions.get(n.id)!)
    expect(new Set(points.map(p => p.x)).size).toBeGreaterThan(1)
    expect(new Set(points.map(p => p.y)).size).toBeGreaterThan(1)
    for (const point of points) {
      expect(point.x).toBeGreaterThan(positions.get('source')!.x)
      expect(point.x).toBeLessThan(positions.get('video')!.x)
    }
    expect(summary.overlapCount).toBe(0)
  })
  it('uses references even when the source is last, keeps a simple chain level and puts another round below', () => {
    const graph = { nodes: [card('video2'), card('image2', { regeneratedFrom: 'image' }), card('video'), card('image'), card('sketch')],
      edges: [edge('sketch', 'image'), edge('image', 'video'), edge('image2', 'video2'), edge('sketch', 'image2')] }
    const { positions: p, summary } = check(graph)
    expect(summary.overlapCount).toBe(0)
    expect(summary.beforeOverlapCount).toBeGreaterThan(0)
    expect(p.get('image')!.x).toBeGreaterThan(p.get('sketch')!.x)
    expect(p.get('video')!.x).toBeGreaterThan(p.get('image')!.x)
    expect(p.get('video')!.y).toBe(p.get('sketch')!.y)
    expect(p.get('image2')!.x).toBe(p.get('image')!.x)
    expect(p.get('image2')!.y).toBeGreaterThan(p.get('image')!.y)
    expect(p.get('video2')!.y).toBe(p.get('image2')!.y)
  })
  it('keeps an entire nested group in place for a queued empty node, including siblings', () => {
    const graph = { nodes: ['a', 'b', 'c', 'empty'].map(id => card(id)), edges: [],
      groups: [group('shot', ['a'], 'whole'), group('whole', ['b', 'empty'])],
      capabilityLayout: { sizes: {}, busyNodeIds: ['empty'] } }
    const { positions, summary } = check(graph)
    expect(summary).toMatchObject({ movedCount: 1, busyCount: 1, fixedGroupMemberCount: 2,
      skippedGroupNames: ['whole'], protectedCount: 3, overlapCount: 3 })
    for (const id of ['a', 'b', 'empty']) expect(positions.get(id)).toEqual({ x: 10, y: 15 })
    expect(getCanvasLayoutProtection(graph)).toEqual(new Set(['a', 'b', 'empty']))
  })
  it('orders connected groups as units, leaving room for actual group frames and pinned editors', () => {
    const graph = { nodes: ['c', 'd', 'b', 'a'].map(id => card(id)),
      edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'd')],
      groups: [group('output', ['c', 'd']), group('source', ['a', 'b'])],
      capabilityLayout: { sizes: { a: { width: 1800, height: 1040 } }, busyNodeIds: [] } }
    const { positions: p, summary } = check(graph)
    expect(summary.overlapCount).toBe(0)
    expect(p.get('b')!.x - p.get('a')!.x).toBeGreaterThan(1800)
    expect(p.get('c')!.x - p.get('b')!.x).toBeGreaterThan(300 + 48)
    expect(p.get('d')!.y).toBe(p.get('a')!.y)
  })
  it('wraps a long production and keeps all its nodes before reaching unrelated work', () => {
    const nodes = Array.from({ length: 23 }, (_, i) => card(String(i), { derivedFrom: i ? String(i - 1) : undefined }))
    const { positions, summary } = check({ nodes: [card('loose'), ...nodes], edges: [] })
    expect(summary.wrapCount).toBeGreaterThan(0)
    expect(summary.overlapCount).toBe(0)
    expect(positions.get('22')!.y).toBeGreaterThan(positions.get('0')!.y)
    expect(positions.get('loose')!.y).toBeGreaterThan(positions.get('22')!.y)
  })
  it('does not let invisible category nodes displace the same production in a different tab', () => {
    const graph = { nodes: [card('x', { categoryId: 'cast', locked: true }), card('out'), card('in')],
      edges: [edge('x', 'out'), edge('in', 'out')] }
    const manual = planCanvasLayout(graph, { categoryId: 'shots', targetAspect: 0.8 })
    const all = check(graph)
    expect(all.positions.get('in')).toEqual(manual.positions.get('in'))
    expect(all.positions.get('out')).toEqual(manual.positions.get('out'))
    expect(manual.positions.has('x')).toBe(false)
  })
  it('preserves originals when groups are cyclic or ambiguous', () => {
    const graph = { nodes: [card('x')], edges: [] }
    expect(() => planCanvasLayout({ ...graph, groups: [group('g', ['x'], 'g')] })).toThrow('层级')
    expect(() => planCanvasLayout({ ...graph, groups: [group('g', ['x']), group('h', ['x'])] })).toThrow('多个分组')
    expect(graph.nodes[0].position).toEqual({ x: 10, y: 15 })
  })
  it('keeps active and locked groups fixed, even if their original frames already overlap', () => {
    const graph = { nodes: [card('locked', { locked: true }), card('working', { status: 'running' }), card('other')],
      edges: [edge('working', 'other')] }
    const { summary, positions } = check(graph)
    expect(summary).toMatchObject({ lockedCount: 1, busyCount: 1, movedCount: 1, overlapCount: 1 })
    expect(positions.get('other')!.x).toBeGreaterThan(positions.get('working')!.x)
  })
})
