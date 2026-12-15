import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyCanvasEvent } from '../events/canvasEventReducer'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { clearHistory } from '../events/canvasUndoJournal'
import { sameCanvasValue } from './canvasGraphIdentity'
import { useGenerationCanvasStore } from './generationCanvasStore'

const state = useGenerationCanvasStore.getState

describe('live external canvas snapshots', () => {
  beforeEach(() => {
    state().restoreSnapshot({
      nodes: ['a', 'b', 'c'].map(id => ({
        id, kind: 'image', title: id, categoryId: 'cast', prompt: '测试', position: { x: 1, y: 2 },
        status: 'idle', meta: { settings: { size: 1024 } }, references: ['one', 'two'],
      })),
      edges: [{ id: 'ab', source: 'a', target: 'b' }, { id: 'ac', source: 'a', target: 'c' }],
      groups: [{ id: 'g', name: '人物', categoryId: 'cast', nodeIds: ['b', 'c'], createdAt: 1, updatedAt: 1 }],
    })
  })
  afterEach(() => {
    setCanvasEventSinkForTests(null)
    clearHistory()
  })

  it('updates only the running card while retaining selection, undo and full event replay', () => {
    state().selectNode('a')
    state().startConnection('a')
    const events: CanvasShadowEvent[] = []
    setCanvasEventSinkForTests(batch => events.push(...batch))
    const before = state()
    const queued = structuredClone(before.readDocumentSnapshot())
    queued.nodes[1].status = 'queued'
    state().applyExternalGraph(queued)
    const running = structuredClone(state().readDocumentSnapshot())
    running.nodes[1].status = 'running'
    state().applyExternalGraph(running)
    const after = state()
    expect(after.nodes[1].status).toBe('running')
    expect(after.nodes[1]).not.toBe(running.nodes[1])
    expect(after.nodes[0]).toBe(before.nodes[0])
    expect(after.nodes[2]).toBe(before.nodes[2])
    expect(after.edges).toBe(before.edges)
    expect(after.groups).toBe(before.groups)
    expect(after.selectedNodeIds).toBe(before.selectedNodeIds)
    expect(after.pendingConnectionSourceId).toBe('')
    expect(after.persistRevision).toBe(before.persistRevision + 2)
    expect(events).toHaveLength(2)
    expect(events.reduce(applyCanvasEvent, before.readDocumentSnapshot())).toEqual(after.readDocumentSnapshot())
    running.nodes[1].title = 'outside'
    running.nodes[0].position.x = 50
    expect(after.nodes[1].title).toBe('b')
    expect(after.nodes[0].position.x).toBe(1)
    state().undo()
    expect(state().nodes[1].status).toBe('queued')
    state().redo()
    expect(state().nodes[1].status).toBe('running')
  })

  it('compares normalized rows, including nested edits, and preserves real changes to order', () => {
    const before = state()
    const incoming = structuredClone(before.readDocumentSnapshot())
    incoming.nodes[0].id = '  a  '
    incoming.edges.push({ id: 'dangling', source: 'missing', target: 'b' })
    state().applyExternalGraph(incoming)
    expect(state().nodes).toBe(before.nodes)
    expect(state().edges).toBe(before.edges)
    const edited = structuredClone(before.readDocumentSnapshot())
    edited.nodes[0].meta = { settings: { size: 2048 } }
    edited.nodes[1].references?.reverse()
    edited.nodes.reverse()
    edited.edges.reverse()
    edited.groups[0].nodeIds.reverse()
    state().applyExternalGraph(edited)
    expect(state().nodes.map(n => n.id)).toEqual(['c', 'b', 'a'])
    expect(state().nodes[0]).toBe(before.nodes[2])
    expect(state().nodes[1].references).toEqual(['two', 'one'])
    expect(state().nodes[2].meta).toEqual({ settings: { size: 2048 } })
    expect(state().edges[0]).toBe(before.edges[1])
    expect(state().groups[0].nodeIds).toEqual(['c', 'b'])
  })

  it('drops removed items from the graph, selection and group membership', () => {
    state().selectNodes(['a', 'c'])
    const before = state()
    const changed = structuredClone(before.readDocumentSnapshot())
    changed.nodes.pop()
    state().applyExternalGraph(changed)
    expect(state().nodes).toHaveLength(2)
    expect(state().selectedNodeIds).toEqual(['a'])
    expect(state().groups[0].nodeIds).toEqual(['b'])
    expect(state().edges).toHaveLength(1)
    expect(state().edges[0]).toBe(before.edges[0])
  })
})

it('does not conflate missing, reordered, sparse or non-data properties', () => {
  expect(sameCanvasValue({ value: undefined }, {})).toBe(false)
  expect(sameCanvasValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false)
  expect(sameCanvasValue([undefined], Array(1))).toBe(false)
  expect(sameCanvasValue(Array(1), Array(2))).toBe(false)
  expect(sameCanvasValue(new Date(1), new Date(2))).toBe(false)
  expect(sameCanvasValue({ [Symbol()]: 42 }, {})).toBe(false)
  const read = vi.fn(() => 1)
  const accessor = Object.defineProperty({}, 'x', { enumerable: true, get: read })
  expect(sameCanvasValue(accessor, { x: 1 })).toBe(false)
  expect(read).not.toHaveBeenCalled()
})
