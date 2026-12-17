import { afterEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../../workbenchStore'
import { migrateGenerationCanvasSnapshot } from '../../project/projectCategoryMigration'
import { getCanvasGroupBoxes } from '../components/generationCanvasGeometry'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import { applyCanvasEvent } from '../events/canvasEventReducer'
import { __getCanvasUndoJournalStatsForTests as journalStats } from '../events/canvasUndoJournal'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { canvasLayoutSize } from './canvasLayoutMetrics'

const state = useGenerationCanvasStore.getState
const node = (id: string, x: number, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, title: '小白', kind: 'image', categoryId: 'shots', position: { x, y: 10 }, ...extra,
})
const group = (id: string, nodeIds: string[], extra: Partial<NodeGroup> = {}): NodeGroup => ({
  id, nodeIds, name: id, categoryId: 'shots', createdAt: 1, updatedAt: 1, ...extra,
})
const load = (nodes: GenerationCanvasNode[], groups: NodeGroup[] = []) => state().restoreSnapshot({ nodes, groups, edges: [] })
const graph = () => state().readDocumentSnapshot()
const reload = () => state().restoreSnapshot(JSON.parse(JSON.stringify(graph())))
const image = { id: 'file', type: 'image' as const, url: 'https://example.org/image.png', createdAt: 1 }

afterEach(() => {
  setCanvasEventSinkForTests(null)
  useWorkbenchStore.getState().setCategories([])
})

describe('moveNodesToCategory', () => {
  it('moves the selected identities together, retaining links, execution data and a single replayable undo step', () => {
    const source = node('a', 0, {
      groupId: 'g', shotIndex: 6, prompt: '角色', result: image, history: [image], references: ['ref'],
      runs: [{ id: 'job', startedAt: 1, updatedAt: 2, taskId: 'task', status: 'success' }],
    })
    state().restoreSnapshot({
      nodes: [source, node('b', 1000, { groupId: 'g', shotIndex: 2 }), node('c', 2000, { kind: 'video', prompt: '@小白' })],
      groups: [group('g', ['a', 'b'])],
      edges: [{ id: 'ref', source: 'a', target: 'c', viaPromptReference: true }, { id: 'linked', source: 'a', target: 'b', viaGroupId: 'g' }],
    })
    state().selectNodes(['a', 'b', 'c'])
    state().startConnection('a')
    const before = graph()
    const revision = state().persistRevision
    const batches: CanvasShadowEvent[][] = []
    setCanvasEventSinkForTests(events => batches.push([...events]))
    const moved = state().moveNodesToCategory(['a', 'b', 'c', 'a', 'missing'], 'cast')
    expect(moved).toMatchObject({ movedIds: ['a', 'b'], skippedIds: ['c', 'missing'], lockedIds: [] })
    expect(moved.canUndo()).toBe(true)
    expect(state().persistRevision).toEqual(revision + 1)
    expect(state().pendingConnectionSourceId).toBe('')
    expect(state().selectedNodeIds).toEqual(['c'])
    const after = graph()
    expect(after.nodes).toHaveLength(3)
    const { groupId: _group, shotIndex: _index, ...identity } = source
    expect(after.nodes[0].groupId).toBeUndefined()
    expect(after.nodes[0].shotIndex).toBeUndefined()
    expect(after.nodes[0]).toMatchObject({ ...identity,
      categoryId: 'cast', meta: { visualTag: 'character', visualTagSource: 'manual' } })
    expect(after.groups[0].nodeIds).toEqual([])
    expect(after.edges).toBe(before.edges)
    expect(batches).toHaveLength(1)
    expect(batches[0].reduce(applyCanvasEvent, before)).toEqual(after)
    expect(batches[0].reduce(applyCanvasEvent, after)).toEqual(after)
    state().selectNode('a')
    state().undo()
    expect(graph()).toEqual(before)
    expect(state().selectedNodeIds).toEqual([])
    expect(moved.canUndo()).toBe(false)
    expect(state().canUndo).toBe(false)
    state().selectNodes(['a', 'b', 'c'])
    state().redo()
    expect(state().selectedNodeIds).toEqual(['c'])
    expect(graph()).toEqual(after)
    state().deleteSelectedNodes()
    expect(graph().nodes.map(node => node.id)).toEqual(['a', 'b'])
  })

  it('remembers the original shot across intermediate categories, a move on another board, and reload', () => {
    const extra = useWorkbenchStore.getState().addCategory('参考')!
    load([node('a', 20, { shotIndex: 12, groupId: 'g' }), node('b', 2000)], [group('g', ['a', 'b'])])
    for (const [id, tag] of [['cast', 'character'], ['scene', 'scene'], ['prop', 'prop'], [extra.id, undefined]] as const) {
      expect(state().moveNodesToCategory(['a'], id).movedIds).toEqual(['a'])
      expect(graph().nodes[0].meta?.visualTag).toBe(tag)
      expect(graph().nodes[0].shotIndex).toBeUndefined()
    }
    state().moveNode('a', { x: 3000, y: 2200 })
    reload()
    state().moveNodesToCategory(['a'], 'shots')
    expect(graph().nodes[0]).toMatchObject({ position: { x: 20, y: 10 }, groupId: 'g', shotIndex: 12, meta: { visualTagSource: 'manual' } })
    expect(graph().groups[0].nodeIds).toEqual(['a', 'b'])
    expect(graph().nodes[0].meta?.storyboardOrigin).toBeUndefined()
    state().updateNode('a', { result: image })
    expect(graph().nodes[0].meta?.visualTag).toBeUndefined()
  })

  it('hides an empty group while away and restores it in its original order after project migration and reload', () => {
    load([node('a', 0), node('b', 1000)], [group('g', ['b', 'a'], { name: '场次一', color: '#fdba74' })])
    state().moveNodesToCategory(['b', 'a'], 'cast')
    const saved = migrateGenerationCanvasSnapshot(JSON.parse(JSON.stringify(graph()))).snapshot
    state().restoreSnapshot(saved)
    expect(graph().groups[0].nodeIds).toEqual([])
    expect(getCanvasGroupBoxes(graph().groups, graph().nodes)).toEqual([])
    state().moveNodesToCategory(['a', 'b'], 'shots')
    expect(graph().groups[0]).toMatchObject({ id: 'g', name: '场次一', color: '#fdba74', nodeIds: ['b', 'a'] })
    expect(getCanvasGroupBoxes(graph().groups, graph().nodes)).toHaveLength(1)
    expect(graph().nodes.every(n => n.groupId === 'g')).toBe(true)
  })

  it('reserves available numbers and positions before placing displaced and unnumbered nodes', () => {
    load([node('a', 0, { shotIndex: 3 }), node('b', 1000, { shotIndex: 4 }), node('c', 0, { categoryId: 'cast' })])
    state().moveNodesToCategory(['a', 'b'], 'cast')
    expect(new Set(graph().nodes.map(n => JSON.stringify(n.position))).size).toBe(3)
    const occupant = state().addNode({ kind: 'image', position: { x: 0, y: 10 } })
    state().updateNode(occupant.id, { shotIndex: 3 })
    state().moveNodesToCategory(['a', 'b', 'c'], 'shots')
    const [a, b, c, existing] = graph().nodes
    expect(existing.position).toEqual(occupant.position)
    expect(a.position).not.toEqual(existing.position)
    expect(b.position).toEqual({ x: 1000, y: 10 })
    expect([a.shotIndex, b.shotIndex, c.shotIndex, existing.shotIndex]).toEqual([5, 4, 6, 3])
  })

  it('keeps the original location ahead of new arrivals and never stacks dense batches on a fallback point', () => {
    const source = node('a', 0)
    const original = node('first', 0, { categoryId: 'cast' })
    load([source, original])
    state().moveNodesToCategory(['a'], 'cast')
    state().moveNodesToCategory(['first', 'a'], 'shots')
    expect(graph().nodes[0].position).toEqual(source.position)
    expect(graph().nodes[1].position).not.toEqual(source.position)

    const batch = Array.from({ length: 100 }, (_, i) => node(String(i), 0))
    load([...batch, original])
    state().moveNodesToCategory(batch.map(n => n.id), 'cast')
    const boxes = graph().nodes.map(item => ({ ...item.position, ...canvasLayoutSize(item) }))
    expect(boxes.some((a, i) => boxes.some((b, j) => i < j && b.x < a.x + a.width && b.x + b.width > a.x &&
      b.y < a.y + a.height && b.y + b.height > a.y))).toBe(false)
  })

  it('does not merge edits made immediately before and after a move into one undo step', () => {
    load([node('editable', 0)])
    state().updateNodePrompt('editable', 'first prompt')
    state().moveNodesToCategory(['editable'], 'cast')
    state().updateNodePrompt('editable', 'second prompt')
    state().undo()
    expect(graph().nodes[0]).toMatchObject({ categoryId: 'cast', prompt: 'first prompt' })
    state().undo()
    expect(graph().nodes[0]).toMatchObject({ categoryId: 'shots', prompt: 'first prompt' })
  })

  it('accepts a running job on its original ID and restores a shared first-frame shot number', () => {
    state().restoreSnapshot({
      nodes: [node('frame', 0, { shotIndex: 8, meta: { storyboardKeyframe: true } }), node('film', 2000, { kind: 'video', shotIndex: 8 })],
      edges: [{ id: 'paired', source: 'frame', target: 'film', mode: 'first_frame' }], groups: [],
    })
    state().appendNodeRun('frame', { id: 'run', taskId: 'task', status: 'running' })
    const moved = state().moveNodesToCategory(['frame'], 'cast')
    expect(graph().nodes[0]).toMatchObject({ id: 'frame', status: 'running', categoryId: 'cast' })
    state().addNodeResult('frame', image)
    expect(moved.canUndo()).toBe(false)
    state().moveNodesToCategory(['frame'], 'shots')
    expect(graph().nodes[0]).toMatchObject({ id: 'frame', result: image, shotIndex: 8, status: 'success',
      runs: [{ id: 'run', taskId: 'task', status: 'success' }] })
    expect(graph().nodes[0].meta?.visualTag).toBeUndefined()
  })

  it('only undoes classification when jobs deliver after a move or between undo and redo', () => {
    load([node('a', 0, { groupId: 'g', shotIndex: 2 }), node('b', 1200), node('other', 2500)], [group('g', ['a', 'b'])])
    for (const id of ['a', 'b', 'other']) state().appendNodeRun(id, { id: 'run-' + id, taskId: id, status: 'running' })
    let audit = graph()
    setCanvasEventSinkForTests(events => { audit = events.reduce(applyCanvasEvent, audit) })
    state().moveNodesToCategory(['a', 'b'], 'cast')
    state().addNodeResult('a', image)
    state().addNodeResult('other', { ...image, id: 'other' })
    state().setNodeProgress('b', { runId: 'run-b', percent: 45 })
    state().updateNode('a', { meta: { ...graph().nodes[0].meta, runtimeValue: 'new' } }, { undo: false })
    state().undo()
    const [a, b, other] = graph().nodes
    expect(a).toMatchObject({ categoryId: 'shots', groupId: 'g', shotIndex: 2, meta: { runtimeValue: 'new' },
      status: 'success', result: image, runs: [{ id: 'run-a', status: 'success' }] })
    expect(a.history?.[0].id).toBe(image.id)
    expect(a.meta?.visualTag).toBeUndefined()
    expect(b).toMatchObject({ categoryId: 'shots', status: 'running', progress: { percent: 45 } })
    expect(other).toMatchObject({ status: 'success', result: { id: 'other' } })
    expect(graph().groups[0].nodeIds).toEqual(['a', 'b'])
    expect(audit).toEqual(graph())
    state().addNodeResult('b', { ...image, id: 'b' })
    state().redo()
    expect(graph().nodes[0]).toMatchObject({ categoryId: 'cast', meta: { visualTag: 'character', runtimeValue: 'new' } })
    expect(graph().nodes.map(n => n.result?.id)).toEqual([image.id, 'b', 'other'])
    expect(audit).toEqual(graph())
    state().undo()
    state().updateNodePrompt('a', 'post-undo edit')
    state().undo()
    expect(graph().nodes[0]).toMatchObject({ categoryId: 'shots', status: 'success', result: image })
    expect(graph().nodes.map(n => n.result?.id)).toEqual([image.id, 'b', 'other'])
    expect(audit).toEqual(graph())
  })

  it('keeps ordinary neighboring edits independent and does not accumulate navigation snapshots', () => {
    load([node('target', 0)])
    state().updateNodePrompt('target', 'first')
    state().moveNodesToCategory(['target'], 'cast')
    state().updateNodePrompt('target', 'latest')
    state().undo()
    state().undo()
    expect(graph().nodes[0]).toMatchObject({ categoryId: 'shots', prompt: 'first' })
    state().undo()
    expect(graph().nodes[0]).toMatchObject({ categoryId: 'shots', prompt: '' })
    state().redo()
    for (let index = 0; index < 100; index++) {
      state().redo()
      state().undo()
    }
    expect(journalStats().checkpoints).toBeLessThanOrEqual(4)
    state().redo()
    state().redo()
    expect(graph().nodes[0]).toMatchObject({ categoryId: 'cast', prompt: 'latest' })
  })

  it('never splits locked layouts or changes protected nodes, and ignores invalid targets and redundant moves', () => {
    load([node('a', 0), node('b', 1000), node('c', 2000, { locked: true }), node('d', 3000)],
      [group('p', [], { layoutLocked: true }), group('g', ['a', 'b'], { parentGroupId: 'p' })])
    const before = state().persistRevision
    for (const id of ['audio', 'nonexistent', 'shots']) expect(state().moveNodesToCategory(['d'], id).movedIds).toEqual([])
    expect(state().moveNodesToCategory(['a', 'b', 'c'], 'scene').lockedIds).toEqual(['a', 'b', 'c'])
    expect(state().persistRevision).toEqual(before)
    expect(state().canUndo).toBe(false)
    state().moveNodesToCategory(['a', 'd'], 'scene')
    expect(state().moveNodesToCategory(['d'], 'scene').canUndo()).toBe(false)
    state().undo()
    expect(graph().nodes[3].categoryId).toBe('shots')
  })

  it('clears legacy tags in place and only moves the selected mirror, without changing its family', () => {
    const tagged = node('source', 0, { shotIndex: 1, meta: { visualTag: 'character' } })
    const mirror = node('m', 0, { categoryId: 'cast', meta: { ...tagged.meta, classificationMirrorOf: 'source' } })
    load([tagged, mirror])
    const originalMirror = graph().nodes[1]
    state().moveNodesToCategory(['source'], 'shots')
    expect(graph().nodes[0].shotIndex).toBe(1)
    expect(graph().nodes[0].meta?.visualTag).toBeUndefined()
    expect(graph().nodes[1]).toBe(originalMirror)
    const original = graph().nodes[0]
    state().moveNodesToCategory(['m'], 'scene')
    expect(graph().nodes[0]).toBe(original)
    expect(graph().nodes[1]).toMatchObject({ id: 'm', categoryId: 'scene', meta: { classificationMirrorOf: 'source', visualTag: 'scene' } })
  })

  it('invalidates a delayed undo even when an unrelated barrier or a new canvas reuses the same position', () => {
    const move = () => state().moveNodesToCategory(['a'], 'cast')
    load([node('a', 0)])
    const first = move()
    state().captureHistory()
    expect(first.canUndo()).toBe(false)
    load([node('a', 0)])
    const second = move()
    expect(first.canUndo()).toBe(false)
    expect(second.canUndo()).toBe(true)
    state().updateNodePrompt('a', 'another edit')
    expect(second.canUndo()).toBe(false)
  })
})
