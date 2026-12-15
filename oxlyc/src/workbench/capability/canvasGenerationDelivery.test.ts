import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore as canvas } from '../generationCanvas/store/generationCanvasStore'
import { handleCapabilityApply } from './capabilityApplyHandler'
import type { CanvasGenerationDelivery } from '../../../electron/shared/canvasGenerationDelivery'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

const scope = vi.hoisted(() => ({ project: 'project', canvas: 'canvas', ready: true }))
vi.mock('../project/workbenchProjectSession', () => ({ getActiveWorkbenchProjectId: () => scope.project }))
vi.mock('../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => ({ activeCanvasId: scope.canvas }) } }))
vi.mock('../creation/crewCanvasDeliveryReady', () => ({ isCrewCanvasDeliveryReady: () => scope.ready }))

const batch: CanvasGenerationDelivery = {
  id: 'generation-one', projectId: 'project', canvasId: 'canvas', nodeId: 'output', expectedResultId: null, expectedRunId: null,
  results: [1, 2, 3, 4].map(i => ({ id: `result-${i}`, type: 'image', url: `https://fixture/${i}.png`, createdAt: 100 })),
}
const target = (categoryId = 'shots'): GenerationCanvasNode => ({ id: 'output', kind: 'image', categoryId, prompt: 'spaceship', title: 'Output',
  position: { x: 20, y: 30 }, status: 'running', meta: { capabilityGenerationId: batch.id } })
function load(categoryId = 'shots') {
  canvas.getState().restoreSnapshot({ nodes: [target(categoryId), { ...target(), id: 'untouched', position: { x: -1000, y: -1000 }, title: 'User edit' }],
    edges: [], groups: [], selectedNodeIds: ['untouched'] })
  canvas.getState().selectNode('untouched')
}
const deliver = (delivery = batch) => handleCapabilityApply('canvas.generation-result', { projectId: 'project', delivery, requireReady: true })
beforeEach(() => { scope.project = 'project'; scope.canvas = 'canvas'; scope.ready = true; load() })

describe('shared live canvas result delivery', () => {
  it('revalidates the actual video binding at the last renderer write', async () => {
    const video = { ...target(), kind: 'video' as const, id: 'video' }
    const output = { ...target(), meta: { capabilityGenerationId: batch.id, sceneDraftKey: 'shot-blocking:video', blockingForVideoNodeId: 'other' } }
    canvas.setState({ nodes: [video,output] })
    const incoming = { ...batch, blockingForVideoNodeId: video.id, results: batch.results.slice(0,1) }
    await expect(deliver(incoming)).rejects.toThrow('明确绑定')
    expect(canvas.getState().nodes[1].result).toBeUndefined()
    canvas.setState({nodes: [video,{ ...output, meta: { ...output.meta, blockingForVideoNodeId: video.id } }]})
    await expect(deliver(incoming)).resolves.toMatchObject({ nodeIds: ['output'] })
  })
  it('preserves live queued/running progress on MCP updates, while disk restore still converges interrupted work', async () => {
    for (const status of ['queued', 'running'] as const) {
      const node = { ...target(), status, progress: { phase: 'generating', message: '正在生成 · fixture', updatedAt: 10 },
        runs: [{ id: batch.id, status, startedAt: 10, updatedAt: 10 }] }
      await handleCapabilityApply('canvas.apply', { projectId: 'project', snapshot: { nodes: [node], edges: [], groups: [] } })
      expect(canvas.getState().nodes[0]).toMatchObject({ status, progress: { message: '正在生成 · fixture' }, runs: [{ status }] })
      canvas.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [] })
      expect(canvas.getState().nodes[0].status).toBe('recoverable')
    }
  })
  it.each(['shots', 'scene'])('keeps all four results, preserves other nodes and selection, and retries idempotently in %s', async category => {
    load(category)
    const before = structuredClone(canvas.getState().nodes[1])
    const receipt = await deliver()
    const all = canvas.getState().nodes.flatMap(node => node.history || [])
    expect(new Set(all.map(result => result.id))).toEqual(new Set(batch.results.map(result => result.id)))
    expect(canvas.getState().nodes.find(node => node.id === 'untouched')).toEqual(before)
    expect(canvas.getState().selectedNodeIds).toEqual(['untouched'])
    const state = canvas.getState().readDocumentSnapshot()
    expect(await deliver()).toEqual(receipt)
    expect(canvas.getState().readDocumentSnapshot()).toEqual(state)
    expect((receipt as { nodeIds: string[] }).nodeIds).toHaveLength(category === 'scene' ? 4 : 1)
  })

  it.each(['project', 'canvas', 'hydration', 'locked', 'deleted', 'new-result', 'new-run'])('refuses unsafe delivery after %s and leaves the live canvas unchanged', async scenario => {
    if (scenario === 'project') scope.project = 'other'
    if (scenario === 'canvas') scope.canvas = 'other'
    if (scenario === 'hydration') scope.ready = false
    if (scenario === 'locked') canvas.setState({ nodes: canvas.getState().nodes.map(node => node.id === 'output' ? { ...node, locked: true } : node) })
    if (scenario === 'deleted') canvas.getState().deleteNode('output')
    if (scenario === 'new-result') canvas.getState().addNodeResult('output', { id: 'newer', type: 'image', url: 'new.png', createdAt: 101 })
    if (scenario === 'new-run') canvas.getState().appendNodeRun('output', { id: 'newer-run', status: 'running', startedAt: 101, updatedAt: 101 })
    const before = canvas.getState().readDocumentSnapshot()
    await expect(deliver()).rejects.toThrow()
    expect(canvas.getState().readDocumentSnapshot()).toEqual(before)
  })

  it.each(['video', 'audio', 'text'] as const)('delivers every %s output through the same store path', async type => {
    const results = [1, 2].map(i => ({ id: `${type}-${i}`, type, ...(type === 'text' ? { text: `text ${i}` } : { url: `https://fixture/${i}` }), createdAt: 10 }))
    await deliver({ ...batch, results })
    expect(canvas.getState().nodes.find(node => node.id === 'output')?.history?.map(result => result.id)).toEqual(results.map(result => result.id))
  })
})
