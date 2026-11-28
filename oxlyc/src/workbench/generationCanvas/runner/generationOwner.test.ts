import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProjectCanvas, hydrateProjectCanvases, serializeProjectCanvases, switchProjectCanvas } from '../../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { runGenerationNode } from './generationRunController'
import { localizeRemoteResultUrl } from './resultAssetLocalization'
import { recoverNodeResult } from './recoverTaskActions'
import { fetchWorkbenchTaskResultByVendor } from '../../api/taskApi'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
vi.mock('../../api/taskApi', async importOriginal => ({ ...await importOriginal<typeof import('../../api/taskApi')>(), fetchWorkbenchTaskResultByVendor: vi.fn() }))
const graph = useGenerationCanvasStore.getState
const node: GenerationCanvasNode = { id: 'shared', title: '雨巷.近景', kind: 'video', position: { x: 22, y: 75 },
  meta: { modelKey: 'libtv-seedance-25', archetype: { id: 'libtv-seedance-25', modeId: 't2v' } },
  prompt: '街边一盏灯', status: 'idle' }
const initial = { nodes: [node], edges: [], groups: [] }
const localUrl = 'oxlyc-local://asset/project/1-1/video.mp4'
const importRemoteUrl = vi.fn(async () => ({ data: { url: localUrl } }))
function switchAway() {
  createProjectCanvas('1-2')
  graph().restoreSnapshot({ ...initial, nodes: [{ ...node, title: '另一场', position: { x: 500, y: 499 } }] })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getDesktopBridge).mockReturnValue({ assets: { importRemoteUrl } } as unknown as ReturnType<typeof getDesktopBridge>)
  graph().restoreSnapshot(hydrateProjectCanvases('project', { ...createDefaultWorkbenchProjectPayload(), generationCanvas: initial }))
})

describe('generation belongs to the canvas and node that submitted it', () => {
  it('downloads under 1-1 with the submitted name when 1-2 is active, without moving either node', async () => {
    let finish!: () => void
    const latch = new Promise<void>(resolve => { finish = resolve })
    const pending = runGenerationNode('shared', { executor: async (_node, context) => {
      await latch
      context!.onProgress!({ phase: 'waiting', message: '', taskId: 'original-task' })
      return localizeRemoteResultUrl({ id: 'done', type: 'video', createdAt: 100, url: 'https://example.com/cdn.mp4' }, 'project', 'shared', context!.origin)
    } })
    const runId = graph().nodes[0].runs![0].id
    switchAway()
    switchProjectCanvas('canvas-1-1')
    expect(graph().nodes[0].status).toBe('running')
    const secondId = serializeProjectCanvases().generationCanvases![1].id
    switchProjectCanvas(secondId)
    finish()
    await pending
    expect(importRemoteUrl).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project', sceneName: '1-1', nodeTitle: node.title, ownerNodeId: 'shared' }))
    expect(graph().nodes[0]).toMatchObject({ title: '另一场', status: 'idle', position: { x: 500, y: 499 } })
    expect(graph().nodes[0].result).toBeUndefined()
    switchProjectCanvas('canvas-1-1')
    expect(graph().nodes[0]).toMatchObject({ title: node.title, status: 'success', position: node.position, result: { id: 'done', url: localUrl }, runs: [{ id: runId, taskId: 'original-task' }] })
  })

  it('recovers a persisted image with the original vendor/model/task; simultaneous reconnects share the same query', async () => {
    const query = { vendor: 'original', modelKey: 'original-model', taskKind: 'image_edit' as const, taskId: 'vendor-22' }
    graph().restoreSnapshot({ ...initial, nodes: [{ ...node, kind: 'image', status: 'running', runs: [{ id: 'run22', taskId: query.taskId, query, status: 'running', startedAt: 1, updatedAt: 2 }] }] })
    expect(graph().nodes[0].status).toBe('recoverable')
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockResolvedValue({ vendor: 'original', result: { id: query.taskId, kind: 'image_edit', status: 'succeeded', assets: [{ type: 'image', url: 'oxlyc-local://asset/project/result.png' }], raw: {} } })
    const pending = Promise.all([recoverNodeResult('shared'), recoverNodeResult('shared')])
    switchAway()
    await pending
    expect(fetchWorkbenchTaskResultByVendor).toHaveBeenCalledTimes(1)
    expect(fetchWorkbenchTaskResultByVendor).toHaveBeenCalledWith(expect.objectContaining({ ...query, projectId: 'project', sceneName: '1-1', nodeId: 'shared' }))
    expect(graph().nodes[0].result).toBeUndefined()
    switchProjectCanvas('canvas-1-1')
    expect(graph().nodes[0]).toMatchObject({ status: 'success', result: { type: 'image' } })
  })
})
