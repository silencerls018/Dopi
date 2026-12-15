import { describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const makeNode = (id: string, x: number, time: number): GenerationCanvasNode => ({
  id, kind: 'image', title: id, position: { x, y: 100 }, size: { width: 220, height: 180 },
  categoryId: 'shots', result: { id: `r-${id}`, type: 'image', url: `/${id}.png`, createdAt: time },
})

describe('tidySelectedNodes', () => {
  it('preserves unrelated nodes, sizes, connections, groups and selection; persists/undoes once', () => {
    const store = useGenerationCanvasStore
    store.getState().restoreSnapshot({ nodes: [
      { ...makeNode('a', 100, 1), groupId: 'two' }, { ...makeNode('b', 1100, 2), groupId: 'two' },
      { ...makeNode('locked', 2300, 3), locked: true, groupId: 'one' }, { ...makeNode('unselected', 3500, 4), groupId: 'one' },
      { ...makeNode('other-category', 100, 5), categoryId: 'cast' },
    ], edges: [{ id: 'edge', source: 'a', target: 'b', order: 0 }],
      groups: [{ id: 'one', name: 'one', categoryId: 'shots', nodeIds: ['unselected', 'locked'], createdAt: 1, updatedAt: 1 },
        { id: 'two', name: 'two', categoryId: 'shots', nodeIds: ['a', 'b'], createdAt: 1, updatedAt: 1 }],
      selectedNodeIds: ['a', 'b', 'locked'] })
    store.getState().selectNodes(['a', 'b', 'locked'])
    const before = store.getState().readSnapshot()
    const revision = store.getState().persistRevision
    const result = store.getState().tidySelectedNodes(['a', 'b', 'locked', 'deleted'], 'time')
    expect(result).toMatchObject({ count: 2, skipped: 2, protectedCount: 1, changed: true })
    const after = store.getState().readSnapshot()
    expect(store.getState().persistRevision).toBe(revision + 1)
    expect(after.edges).toEqual(before.edges)
    expect(after.groups).toEqual(before.groups)
    expect(after.selectedNodeIds).toEqual(before.selectedNodeIds)
    expect(after.nodes.slice(2)).toEqual(before.nodes.slice(2))
    expect(after.nodes.map(({ position: _, ...rest }) => rest)).toEqual(before.nodes.map(({ position: _, ...rest }) => rest))
    expect(store.getState().tidySelectedNodes(['b', 'a', 'locked'], 'time').changed).toBe(false)
    expect(store.getState().persistRevision).toBe(revision + 1)
    store.getState().undo()
    expect(store.getState().nodes).toEqual(before.nodes)
    store.getState().redo()
    expect(store.getState().nodes).toEqual(after.nodes)
    const document = store.getState().readDocumentSnapshot()
    store.getState().restoreSnapshot(document)
    expect(store.getState().nodes).toEqual(after.nodes)
  })

  it.each([{ locked: true }, { status: 'recoverable' as const }])('protects unselected group members and the space inside a fixed group %o', reason => {
    const store = useGenerationCanvasStore
    store.getState().restoreSnapshot({
      nodes: [
        { ...makeNode('left', 0, 0), groupId: 'one', ...reason },
        { ...makeNode('right', 7000, 0), groupId: 'one' },
        makeNode('a', 3200, 1), makeNode('b', 4000, 2),
      ],
      edges: [],
      groups: [{ id: 'one', name: 'in progress', categoryId: 'shots', nodeIds: ['left', 'right'], createdAt: 1, updatedAt: 1 }],
    })
    const before = store.getState().readSnapshot()
    const result = store.getState().tidySelectedNodes(['a', 'b', 'right'], 'time')
    expect(result).toMatchObject({ count: 2, skipped: 1, protectedCount: 1, changed: true })
    expect(store.getState().nodes.slice(0, 2)).toEqual(before.nodes.slice(0, 2))
    const { x, y, width, height } = result.layout!.bounds
    expect(x > 7240 || x + width < 0 || y > 540 || y + height < 100).toBe(true)
  })

  it('does nothing when fewer than two movable supported nodes remain', () => {
    const store = useGenerationCanvasStore
    store.getState().restoreSnapshot({ nodes: [makeNode('a', 0, 1), { ...makeNode('tool', 500, 2), kind: 'cthink', result: undefined }], edges: [], groups: [], selectedNodeIds: ['a', 'tool'] })
    const before = store.getState().readSnapshot()
    const revision = store.getState().persistRevision
    expect(store.getState().tidySelectedNodes(['a', 'tool', 'missing'], 'time')).toMatchObject({ count: 1, skipped: 2, changed: false })
    expect(store.getState().readSnapshot()).toEqual(before)
    expect(store.getState().persistRevision).toBe(revision)
  })
})
