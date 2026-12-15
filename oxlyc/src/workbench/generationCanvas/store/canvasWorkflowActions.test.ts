import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planCanvasLayout } from '../../../../electron/shared/canvasWorkflowLayout'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { registerCanvasCamera } from '../../capability/liveCanvasView'
import { applyCanvasToolCall } from '../agent/applyCanvasToolCall'
import { getCanvasGroupBoxes } from '../components/generationCanvasGeometry'
import { useGenerationQueueStore as queue } from '../runner/generationQueueStore'
import { canvasLayoutMetrics } from './canvasLayoutMetrics'
import { useGenerationCanvasStore as store } from './generationCanvasStore'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'

const owner = { projectId: 'sample', canvasId: 'main' }
const node = (id: string, overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
  id, title: id, kind: 'image', categoryId: 'shots', position: { x: 200, y: 80 }, size: { width: 320, height: 180 }, ...overrides,
})
const group = (id: string, nodeIds: string[]): NodeGroup => ({
  id, name: id, categoryId: 'shots', nodeIds, createdAt: 1, updatedAt: 2,
})

beforeEach(() => {
  useProjectCanvasStore.setState({ projectId: owner.projectId, activeCanvasId: owner.canvasId })
})
afterEach(() => {
  queue.setState({ entries: [], batches: {} })
  useProjectCanvasStore.setState(useProjectCanvasStore.getInitialState())
  vi.unstubAllGlobals()
})

describe('workflow layout in the actual canvas store', () => {
  it('matches the whole-canvas plan for this category and changes only positions in one undo step', async () => {
    const nodes = [
      node('result', { kind: 'video', groupId: 'work' }),
      node('source', { groupId: 'work', prompt: 'keep this', result: { id: 'r', type: 'image', createdAt: 7, url: 'file.png' } }),
      node('retry', { groupId: 'work', regeneratedFrom: 'result', prompt: '' }),
      node('other', { groupId: 'separate' }), node('another', { groupId: 'separate' }),
      node('character', { categoryId: 'cast' }),
    ]
    store.getState().restoreSnapshot({
      nodes, edges: [{ id: 'edge', source: 'source', target: 'result' }],
      groups: [group('work', ['source', 'result', 'retry']), group('separate', ['other', 'another'])],
    })
    store.getState().selectNode('retry')
    const before = store.getState().readSnapshot()
    const revision = store.getState().persistRevision
    const plan = planCanvasLayout({ ...before, capabilityLayout: canvasLayoutMetrics(before.nodes) })
    const report = store.getState().tidyCategory('shots', 0.8)
    expect(report).toMatchObject({ categoryCounts: { shots: 5 }, movedCount: 5, overlapCount: 0 })
    expect(report.beforeOverlapCount).toBeGreaterThan(0)
    expect(store.getState().persistRevision).toBe(revision + 1)
    const after = store.getState().readSnapshot()
    expect(after).toEqual({ ...before, nodes: before.nodes.map(n =>
      n.categoryId === 'shots' ? { ...n, position: plan.positions.get(n.id) } : n) })
    const [video, source, retry] = after.nodes
    expect(video.position.x).toBeGreaterThan(source.position.x)
    expect(video.position.y).toBe(source.position.y)
    expect(retry.position.y).toBeGreaterThan(video.position.y)
    const [a, b] = getCanvasGroupBoxes(after.groups, after.nodes)
    expect(a.left + a.width <= b.left || a.top + a.height <= b.top ||
      b.left + b.width <= a.left || b.top + b.height <= a.top).toBe(true)
    expect(await applyCanvasToolCall('tidy_canvas', { categoryId: 'shots' }))
      .toMatchObject({ mode: 'flow', nodeCount: 5, movedCount: 0 })
    expect(store.getState().persistRevision).toBe(revision + 1)
    store.getState().undo()
    expect(store.getState().nodes).toEqual(before.nodes)
    expect(store.getState().canUndo).toBe(false)
    store.getState().redo()
    expect(store.getState().nodes).toEqual(after.nodes)
  })

  it.each(['flow', 'type'] as const)('freezes the entire group before a future wave starts in %s mode', mode => {
    store.getState().restoreSnapshot({
      nodes: [node('queued', { groupId: 'g' }), node('sibling', { groupId: 'g' }), node('single')],
      edges: [], groups: [group('g', ['queued', 'sibling'])],
    })
    const before = store.getState().readSnapshot()
    queue.getState().enqueueBatch([['elsewhere'], ['queued']], owner)
    expect(store.getState().tidyCategory('shots', 1.4, mode)).toMatchObject({
      movedCount: 1, busyCount: 1, fixedGroupMemberCount: 1, overlapCount: 1, skippedGroupNames: ['g'],
    })
    expect(store.getState().nodes.slice(0, 2)).toEqual(before.nodes.slice(0, 2))
    expect(store.getState().tidySelectedNodes(['single', 'sibling', 'queued'], 'type'))
      .toMatchObject({ protectedCount: 2, changed: false, count: 1 })
    expect(store.getState().readDocumentSnapshot()).not.toHaveProperty('capabilityLayout')
  })

  it('isolates queue owners, recovers valid C-Think tickets and measures imported and legacy nodes', () => {
    queue.getState().enqueueBatch([['queued']], { ...owner, canvasId: 'background' })
    queue.getState().enqueueBatch([['unrelated']], { ...owner, projectId: 'other' })
    const ticket = { runId: 'oxlyc-tool-99', projectId: 'sample', presetName: 'p', modelLabel: 'm', engineType: 'e' }
    const nodes = [node('queued'), node('unrelated'), node('tool', { kind: 'cthink', meta: { cthinkRun: ticket } }),
      node('legacy', { size: undefined, kind: 'audio' }), node('unknown', { size: undefined, kind: 'future' as GenerationCanvasNode['kind'] })]
    const active = canvasLayoutMetrics(nodes)
    expect(active.busyNodeIds).toEqual(['tool'])
    expect(active.sizes.legacy).toEqual({ width: 520, height: 88 })
    expect(active.sizes.unknown.width).toBeGreaterThan(0)
    expect(canvasLayoutMetrics(nodes, 'background').busyNodeIds).toEqual(['queued', 'tool'])
  })

  it('rejects invalid or contradictory writes before changing any positions or history', () => {
    store.getState().restoreSnapshot({ nodes: [node('a'), node('b')], edges: [], groups: [] })
    const before = store.getState().readSnapshot()
    const positions = new Map([['a', { x: 7, y: 2 }], ['b', { x: Infinity, y: 3 }]])
    expect(() => store.getState().applyLayoutPositions(positions)).toThrow()
    expect(store.getState().readSnapshot()).toEqual(before)
    expect(store.getState().canUndo).toBe(false)
  })

  it('only fits an empty viewport and yields to an intervening pan', () => {
    let pending: () => void
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => { pending = fn })
    const fit = vi.fn()
    let offset = { x: -18000, y: -16000 }
    let visible = false
    const release = registerCanvasCamera({
      ...owner, fit, set: vi.fn(), read: () => ({ width: 900, height: 600, zoom: 1, offset, categoryId: 'shots' }),
      hasVisibleContent: () => visible,
    })
    try {
      const arrange = () => {
        store.getState().restoreSnapshot({ nodes: [node('a'), node('b')], edges: [], groups: [] })
        store.getState().tidyCategory('shots', 1.6)
      }
      arrange()
      pending!()
      expect(fit).toHaveBeenCalledOnce()
      arrange()
      offset = { x: 0, y: 0 }
      pending!()
      visible = true
      arrange()
      pending!()
      expect(fit).toHaveBeenCalledOnce()
    } finally { release() }
  })
})
