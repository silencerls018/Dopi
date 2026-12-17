import { afterEach, describe, expect, it } from 'vitest'
import { getCanvasGroupBoxes } from '../components/generationCanvasGeometry'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { groupLayoutLocks } from '../model/groupHierarchy'
import { useGenerationCanvasStore as store } from './generationCanvasStore'

const state = store.getState
const node = (id: string, x: number, y: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, kind: 'image', categoryId: 'shots', title: id, position: { x, y }, size: { width: 320, height: 180 },
  prompt: 'keep this', ...extra,
})
const group = (id: string, nodeIds: string[], extra: Partial<NodeGroup> = {}): NodeGroup => ({
  id, nodeIds, name: id, categoryId: 'shots', createdAt: 1, updatedAt: 1, ...extra,
})
const positions = () => state().nodes.map(n => n.position)
const load = (extra: Partial<GenerationCanvasNode> = {}) => state().restoreSnapshot({
  nodes: [node('c', 50, 40, { shotIndex: 3, ...extra }), node('a', 490, 300, { shotIndex: 1 }),
    node('b', 50, 640, { shotIndex: 2 }), node('other', 2000, 100)],
  edges: [{ id: 'edge', source: 'a', target: 'b' }], groups: [group('g', ['b', 'c', 'a'])],
})

afterEach(() => setCanvasEventSinkForTests(null))

describe('group layout lock', () => {
  it('sorts horizontally by shot and saves positions plus lock in a single undoable change', () => {
    load()
    const before = state().readSnapshot()
    const revision = state().persistRevision
    const events: CanvasShadowEvent[][] = []
    setCanvasEventSinkForTests(batch => events.push([...batch]))
    expect(state().setGroupLayoutLocked('g', true)).toBe('changed')
    expect(state().persistRevision).toBe(revision + 1)
    expect(events).toHaveLength(1)
    expect(events[0].map(e => e.type)).toContain('canvas.group.updated')
    expect(events[0].filter(e => e.type === 'canvas.node.moved')).toHaveLength(3)
    const after = state().readSnapshot()
    const [c, a, b, other] = positions()
    expect(a).toEqual({ x: 50, y: 40 })
    expect(a.x).toBeLessThan(b.x)
    expect(b.x).toBeLessThan(c.x)
    expect([a.y, b.y, c.y]).toEqual([40, 40, 40])
    expect(other).toEqual(before.nodes[3].position)
    expect(after.groups[0]).toMatchObject({ nodeIds: ['b', 'c', 'a'], layoutLocked: true })
    expect(after.edges).toEqual(before.edges)
    expect(state().setGroupLayoutLocked('g', true)).toBe('unchanged')
    state().undo()
    expect(state().nodes).toEqual(before.nodes)
    expect(state().groups).toEqual(before.groups)
    state().redo()
    expect(state().nodes).toEqual(after.nodes)
    expect(state().groups).toEqual(after.groups)
    state().restoreSnapshot(JSON.parse(JSON.stringify(state().readDocumentSnapshot())))
    expect(state().groups[0].layoutLocked).toBe(true)
    state().selectNodes(['a', 'b', 'c'])
    state().setGroupLayoutLocked('g', false)
    expect(state().selectedNodeIds).toEqual([])
    expect(state().nodes).toEqual(after.nodes)
    expect(state().groups[0].layoutLocked).toBeFalsy()
    state().moveNode('c', { x: -1, y: 0 })
    expect(positions()[1]).toEqual(a)
  })

  it('moves a whole group without expanding the edit selection, including partial multi-selection', () => {
    load()
    state().setGroupLayoutLocked('g', true)
    state().selectNode('c')
    const start = positions()
    state().moveNode('c', { x: start[0].x + 33, y: start[0].y + 60 })
    expect(positions()).toEqual(start.map((p, i) => i === 3 ? p : { x: p.x + 33, y: p.y + 60 }))
    expect(state().selectedNodeIds).toEqual(['c'])
    state().selectNodes(['a', 'b', 'other'])
    const moved = positions()
    const log: CanvasShadowEvent[] = []
    setCanvasEventSinkForTests(events => log.push(...events))
    state().moveSelectedNodes({ x: 13, y: -12 })
    expect(positions()).toEqual(moved.map(p => ({ x: p.x + 13, y: p.y - 12 })))
    expect(log.filter(e => e.type === 'canvas.node.moved')).toHaveLength(4)
    expect(state().selectedNodeIds).toEqual(['a', 'b', 'other'])
    const kept = positions().slice(0, 3)
    state().tidyCategory('shots', 1.6)
    expect(state().tidySelectedNodes(['a', 'b', 'other'], 'time')).toMatchObject({ protectedCount: 2, changed: false })
    expect(positions().slice(0, 3)).toEqual(kept)
  })

  it('preserves a locked child inside a parent and moves from the outermost locked frame', () => {
    state().restoreSnapshot({
      nodes: [node('a', 160, 400), node('b', 250, 660), node('c', 800, 80)],
      edges: [], groups: [group('p', ['c']), group('child', ['a', 'b'], { parentGroupId: 'p', layoutLocked: true })],
    })
    state().setGroupLayoutLocked('p', true)
    const [a, b] = positions()
    expect([b.x - a.x, b.y - a.y]).toEqual([90, 260])
    expect(getCanvasGroupBoxes(state().groups, state().nodes)[1].parentLocked).toBe(true)
    expect(state().setGroupLayoutLocked('child', false)).toBe('protected')
    const before = positions()
    state().moveGroupNodes('child', { x: 12, y: -3 })
    expect(positions()).toEqual(before.map(p => ({ x: p.x + 12, y: p.y - 3 })))
    state().setGroupLayoutLocked('p', false)
    expect(groupLayoutLocks(state()).byNode.get('a')?.id).toBe('child')
    state().deleteNode('b')
    expect(groupLayoutLocks(state()).byNode.has('a')).toBe(false)
  })

  it.each([{ locked: true }, { status: 'running' as const }])('keeps busy or individually locked members untouched %j', extra => {
    load()
    // A reopened project recovers abandoned tasks. Exercise an actual live status.
    state().updateNode('c', extra)
    const before = state().readSnapshot()
    const revision = state().persistRevision
    expect(state().setGroupLayoutLocked('g', true)).toBe('protected')
    expect(state().readSnapshot()).toEqual(before)
    expect(state().persistRevision).toBe(revision)
  })

  it('keeps other nodes in place and avoids their space while sorting by creation time', () => {
    state().restoreSnapshot({
      nodes: [node('a', 50, 100, { meta: { createdAt: 20 } }), node('b', 50, 660, { meta: { createdAt: 10 } }),
        node('other', 435, 100)],
      edges: [], groups: [group('g', ['a', 'b'])],
    })
    state().setGroupLayoutLocked('g', true)
    const [a, b, other] = positions()
    expect(b.x).toBeLessThan(a.x)
    expect(other).toEqual({ x: 435, y: 100 })
    const [box] = getCanvasGroupBoxes(state().groups, state().nodes)
    expect(box.top + box.height <= 100 || box.top >= 280 || box.left + box.width <= 435 || box.left >= 755).toBe(true)
  })
})
