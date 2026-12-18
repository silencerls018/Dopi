import { afterEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore as canvas } from './generationCanvasStore'
import { normalizeStoreSnapshot } from './canvasSnapshotNormalizer'
import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import { registerInsertionViewport } from './insertionViewport'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { __resetCanvasClipboardForTests } from './canvasClipboard'
import { runGenerationNode } from '../runner/generationRunController'
import { useGenerationQueueStore } from '../runner/generationQueueStore'

const images: GenerationNodeResult[] = [0, 1, 2, 3].map(i => ({ id: `image-${i}`, type: 'image', url: `https://fixture/${i}.png`, createdAt: 10 }))
function source(): GenerationCanvasNode {
  return { id: 'source', kind: 'image', categoryId: 'shots', title: 'Image', position: { x: 100, y: 100 }, size: { width: 320, height: 180 },
    prompt: 'A changed prompt', result: images[0], history: images, meta: { modelKey: 'fixture-image', seed: 42 }, references: ['reference'], status: 'success' }
}
function load(extra: GenerationCanvasNode[] = []) {
  canvas.getState().restoreSnapshot({ nodes: [source(), ...extra], edges: [], groups: [], selectedNodeIds: ['source'] })
  canvas.getState().selectNode('source')
}
function startRun(status: 'queued' | 'running' | 'recoverable' = 'running') {
  canvas.getState().appendNodeRun('source', { id: 'active-run', taskId: 'platform-task', status, startedAt: 20, updatedAt: 20 })
  canvas.getState().setNodeProgress('source', { runId: 'active-run', taskId: 'platform-task', phase: 'generating', percent: 40 })
}
afterEach(() => { __resetCanvasClipboardForTests() })

describe('editing result nodes without transferring generation ownership', () => {
  it('keeps all four cells aligned while avoiding an obstacle, even in a small viewport', () => {
    const size = getGenerationNodeFootprintSize('image', source().size, source())
    const obstacle = { ...source(), id: 'obstacle', position: { x: 100 + size.width + 24, y: 100 } }
    load([obstacle])
    const stop = registerInsertionViewport(() => ({ x: 0, y: 0, width: 400, height: 300 }))
    try {
      const ids = canvas.getState().splitNodeImageResults('source')
      const state = canvas.getState()
      const nodes = ids.map(id => state.nodes.find(n => n.id === id)!)
      expect(nodes).toHaveLength(4)
      expect(nodes[1].position.y).toBe(nodes[0].position.y)
      expect(nodes[1].position.x).toBeGreaterThanOrEqual(nodes[0].position.x + size.width)
      expect(nodes[2].position.x).toBe(nodes[0].position.x)
      expect(nodes[2].position.y).toBeGreaterThanOrEqual(nodes[0].position.y + size.height)
      expect(nodes[3].position).toEqual({ x: nodes[1].position.x, y: nodes[2].position.y })
      expect(state.nodes.find(n => n.id === 'obstacle')).toEqual(obstacle)
      for (const node of nodes) {
        const p = node.position, q = obstacle.position
        expect(p.x + size.width <= q.x || q.x + size.width <= p.x || p.y + size.height <= q.y || q.y + size.height <= p.y).toBe(true)
      }
      expect(state.selectedNodeIds).toEqual(['source'])
      state.undo()
      expect(canvas.getState().nodes).toEqual([source(), obstacle])
      canvas.getState().redo()
      expect(canvas.getState().nodes).toEqual(state.nodes)
    } finally { stop() }
  })

  it.each(['queued', 'running', 'recoverable'] as const)('splitting preserves the original %s task and its restart recovery', status => {
    load()
    startRun(status)
    const before = canvas.getState().nodes[0]
    canvas.getState().splitNodeImageResults('source')
    const state = canvas.getState()
    expect(state.nodes[0]).toMatchObject({ id: 'source', status: before.status, progress: before.progress, runs: before.runs, prompt: before.prompt })
    for (const child of state.nodes.slice(1)) expect(child).toMatchObject({ status: 'success', runs: [], progress: undefined })
    const restored = normalizeStoreSnapshot(state.readDocumentSnapshot())
    expect(restored.nodes.find(n => n.id === 'source')).toMatchObject({ status: 'recoverable', runs: [expect.objectContaining({ taskId: 'platform-task' })] })
    expect(restored.nodes.slice(1).every(n => n.status === 'success')).toBe(true)
    const result: GenerationNodeResult = { id: 'new-image', type: 'image', url: 'https://fixture/new.png', createdAt: 30 }
    state.addNodeResult('source', result)
    expect(canvas.getState().nodes[0]).toMatchObject({ result, status: 'success' })
    const retained = new Set(canvas.getState().nodes.flatMap(n => [n.result?.id, ...(n.history || []).map(r => r.id)]))
    for (const image of images) expect(retained.has(image.id)).toBe(true)
  })

  it.each(['keyboard', 'context', 'multi-context'] as const)('%s copy keeps the image/settings but cannot inherit the active task', method => {
    load([{ ...source(), id: 'reference', position: { x: -500, y: 100 } }])
    canvas.setState({ edges: [{ id: 'ref-edge', source: 'reference', target: 'source', mode: 'reference', order: 0 }] })
    startRun()
    const before = canvas.getState().nodes[0]
    let copies: GenerationCanvasNode[]
    if (method === 'keyboard') {
      canvas.getState().copySelectedNodes(); canvas.getState().pasteNodes()
      copies = canvas.getState().nodes.slice(2)
    } else if (method === 'context') copies = [canvas.getState().duplicateNodeWithConnections('source')!]
    else copies = canvas.getState().duplicateNodesWithConnections(['source', 'reference'])
    expect(copies.length).toBeGreaterThan(0)
    const copy = copies.find(n => n.prompt === before.prompt && n.result?.id === before.result?.id)!
    expect(copy).toMatchObject({ prompt: before.prompt, meta: before.meta, result: before.result, status: 'success', runs: [], progress: undefined, error: undefined })
    expect(copy.references ?? []).toEqual(method === 'keyboard' ? [] : before.references)
    if (method === 'keyboard') expect(copy.history ?? []).toEqual([])
    expect(canvas.getState().edges.some(e => e.target === copy.id)).toBe(method !== 'keyboard')
    expect(canvas.getState().edges).toContainEqual(expect.objectContaining({ source: 'reference', target: 'source' }))
    canvas.getState().setNodeProgress('source', { taskId: 'platform-task', percent: 90 })
    expect(canvas.getState().nodes.find(n => n.id === copy.id)?.progress).toBeUndefined()
    expect(canvas.getState().nodes[0].runs?.[0].taskId).toBe('platform-task')
    expect(normalizeStoreSnapshot(canvas.getState().readDocumentSnapshot()).nodes.find(n => n.id === copy.id)?.status).toBe('success')
  })

  it('copies an unfinished first generation as idle, and drops missing upstream edges across canvases', () => {
    load([{ ...source(), id: 'reference' }])
    canvas.getState().updateNode('source', { result: undefined, history: [] })
    startRun()
    canvas.setState({ edges: [{ id: 'ref-edge', source: 'reference', target: 'source', order: 0 }] })
    canvas.getState().copySelectedNodes()
    canvas.setState({ nodes: [], edges: [], selectedNodeIds: [] })
    canvas.getState().pasteNodes()
    expect(canvas.getState().nodes[0]).toMatchObject({ status: 'idle', runs: [], progress: undefined, result: undefined })
    expect(canvas.getState().edges).toEqual([])
  })

  it('an already submitted run still completes on its original node after split and copy, with one executor call', async () => {
    load()
    useGenerationQueueStore.setState({ entries: [], batches: {} })
    let finish!: (result: GenerationNodeResult) => void
    const upstream = new Promise<GenerationNodeResult>(resolve => { finish = resolve })
    const executor = vi.fn(async () => upstream)
    const running = runGenerationNode('source', { executor })
    await vi.waitFor(() => expect(executor).toHaveBeenCalledTimes(1))
    canvas.getState().splitNodeImageResults('source')
    const copy = canvas.getState().duplicateNodeWithConnections('source')!
    expect(canvas.getState().nodes.find(n => n.id === 'source')?.status).toBe('running')
    expect(copy.runs).toEqual([])
    const result: GenerationNodeResult = { id: 'arrived-later', type: 'image', url: 'https://fixture/new.png', createdAt: 30 }
    finish(result)
    await expect(running).resolves.toEqual(result)
    expect(executor).toHaveBeenCalledTimes(1)
    expect(canvas.getState().nodes.find(n => n.id === 'source')).toMatchObject({ status: 'success', result })
    expect(canvas.getState().nodes.find(n => n.id === copy.id)?.result?.id).toBe(images[0].id)
  })

  it('cut retains the existing task recovery record; repeated paste creates a detached copy', () => {
    load()
    startRun()
    canvas.getState().cutSelectedNodes()
    canvas.getState().pasteNodes()
    expect(canvas.getState().nodes[0].runs?.[0].taskId).toBe('platform-task')
    expect(normalizeStoreSnapshot(canvas.getState().readDocumentSnapshot()).nodes[0].status).toBe('recoverable')
    canvas.getState().pasteNodes()
    expect(canvas.getState().nodes[1]).toMatchObject({ status: 'success', runs: [], progress: undefined })
  })
})
