import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import type { AssetRef } from './assetTypes'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'

const mocks = vi.hoisted(() => ({
  nodes: [] as GenerationCanvasNode[],
  canvases: [] as ProjectGenerationCanvasEntry[],
  updateNode: vi.fn(),
  persistNow: vi.fn(),
  deleteFiles: vi.fn(),
  readLocalProjectAsync: vi.fn(),
  saveLocalProject: vi.fn(),
}))

vi.mock('../../desktop/activeProject', () => ({ getDesktopActiveProjectId: () => 'project-1' }))
vi.mock('../../desktop/bridge', () => ({
  getDesktopBridge: () => ({ workspace: { deleteFiles: mocks.deleteFiles } }),
}))
vi.mock('../generationCanvas/store/generationCanvasStore', () => ({
  useGenerationCanvasStore: {
    getState: () => ({ nodes: mocks.nodes, updateNode: mocks.updateNode }),
  },
}))
vi.mock('../project/workbenchProjectSession', () => ({
  persistActiveWorkbenchProjectNow: mocks.persistNow,
}))
vi.mock('../project/projectCanvasStore', () => ({
  useProjectCanvasStore: { getState: () => ({ projectId: 'project-1', activeCanvasId: 'active', canvases: mocks.canvases }) },
}))
vi.mock('../library/localProjectStore', () => ({
  readLocalProjectAsync: mocks.readLocalProjectAsync,
  saveLocalProject: mocks.saveLocalProject,
}))

import { deleteAssetResult } from './deleteAssetResult'

function image(id: string, url: string): GenerationNodeResult {
  return { id, type: 'image', url, createdAt: 1 }
}

function node(result: GenerationNodeResult, history: GenerationNodeResult[]): GenerationCanvasNode {
  return {
    id: 'node-1',
    kind: 'image',
    title: '结果',
    position: { x: 0, y: 0 },
    status: 'success',
    result,
    history,
  }
}

function projectAsset(resultId: string, relativePath = 'assets/generated/a.png'): AssetRef {
  return {
    id: `node-1:${resultId}`,
    kind: 'image',
    name: '结果',
    renderUrl: `oxlyc-local://asset/project-1/${relativePath}`,
    ownerNodeId: 'node-1',
    ownerResultId: resultId,
    source: 'project',
    origin: { source: 'project', projectId: 'project-1', relativePath },
  }
}

describe('deleteAssetResult durability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.canvases = []
    const a = image('a', 'oxlyc-local://asset/project-1/assets/generated/a.png')
    const b = image('b', 'oxlyc-local://asset/project-1/assets/generated/b.png')
    mocks.nodes = [node(a, [a, b])]
    mocks.updateNode.mockImplementation((_nodeId: string, patch: Partial<GenerationCanvasNode>) => {
      mocks.nodes = mocks.nodes.map((candidate) => candidate.id === 'node-1' ? { ...candidate, ...patch } : candidate)
    })
    mocks.persistNow.mockResolvedValue({ id: 'project-1' })
    mocks.deleteFiles.mockResolvedValue({ deletedCount: 1, failedCount: 0 })
  })

  it('persists the current manifest before deleting the physical file', async () => {
    await deleteAssetResult(projectAsset('a'), 'project-1')

    expect(mocks.updateNode).toHaveBeenCalledOnce()
    expect(mocks.persistNow).toHaveBeenCalledOnce()
    expect(mocks.deleteFiles).toHaveBeenCalledOnce()
    expect(mocks.persistNow.mock.invocationCallOrder[0]).toBeLessThan(mocks.deleteFiles.mock.invocationCallOrder[0])
  })

  it('does not delete the file when immediate persistence fails', async () => {
    mocks.persistNow.mockRejectedValueOnce(new Error('disk full'))

    await expect(deleteAssetResult(projectAsset('a'), 'project-1')).rejects.toThrow('disk full')
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
    expect(mocks.nodes[0].result?.id).toBe('a')
    expect(mocks.nodes[0].history?.map((result) => result.id)).toEqual(['a', 'b'])
  })

  it('refuses deletion while another node shares the same file', async () => {
    mocks.nodes.push({ ...mocks.nodes[0], id: 'copy', history: [] })
    await expect(deleteAssetResult(projectAsset('a'), 'project-1')).rejects.toThrow('still referenced')
    expect(mocks.updateNode).not.toHaveBeenCalled()
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it('protects audio referenced as an input even when it has no owning node', async () => {
    const asset = projectAsset('audio', 'assets/music.wav')
    mocks.nodes = [{ ...mocks.nodes[0], references: [`${asset.renderUrl}?v=1`] }]
    await expect(deleteAssetResult(asset, 'project-1')).rejects.toThrow('still referenced')
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it('protects results on another canvas, including duplicated node ids', async () => {
    mocks.canvases = [{ id: 'other', snapshot: { nodes: [...mocks.nodes] } } as ProjectGenerationCanvasEntry]
    await expect(deleteAssetResult(projectAsset('a'), 'project-1')).rejects.toThrow('still referenced')
    expect(mocks.updateNode).not.toHaveBeenCalled()
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it('deletes an orphaned project file despite a stale active-canvas snapshot', async () => {
    mocks.canvases = [{ id: 'active', snapshot: { nodes: [...mocks.nodes] } } as ProjectGenerationCanvasEntry]
    mocks.nodes = []
    expect(await deleteAssetResult(projectAsset('a'), 'project-1')).toEqual({
      removedResultCount: 0, deletedFileCount: 1, failedFileCount: 0,
    })
    expect(mocks.deleteFiles).toHaveBeenCalledWith({ projectId: 'project-1', relativePaths: ['assets/generated/a.png'] })
    expect(mocks.persistNow.mock.invocationCallOrder[0]).toBeLessThan(mocks.deleteFiles.mock.invocationCallOrder[0])
  })

  it('retains the file if a new reference appears while saving', async () => {
    mocks.persistNow.mockImplementationOnce(async () => {
      mocks.nodes.push({ ...mocks.nodes[0], id: 'new-reference', references: [projectAsset('a').renderUrl] })
      return { id: 'project-1' }
    })
    await expect(deleteAssetResult(projectAsset('a'), 'project-1')).rejects.toThrow('still referenced')
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
  })

  it('updates both active snapshot representations in a closed multi-canvas project', async () => {
    const active = { id: 'active', snapshot: { nodes: [...mocks.nodes] } }
    const other = { id: 'other', snapshot: { nodes: [] } }
    mocks.readLocalProjectAsync.mockResolvedValueOnce({
      id: 'project-1', name: 'closed project', payload: {
        generationCanvas: active.snapshot, activeGenerationCanvasId: active.id, generationCanvases: [active, other],
      },
    })
    await deleteAssetResult(projectAsset('a'), 'another-project')
    const saved = mocks.saveLocalProject.mock.calls[0][1]
    expect(saved.generationCanvases[0].snapshot.nodes).toEqual(saved.generationCanvas.nodes)
    expect(saved.generationCanvas.nodes[0].history.map((result: GenerationNodeResult) => result.id)).toEqual(['b'])
    expect(saved.generationCanvases[1]).toBe(other)
    expect(mocks.deleteFiles).toHaveBeenCalledOnce()
  })

  it('serializes closed-project deletions so concurrent buttons cannot restore stale references', async () => {
    let releaseFirstRead: ((value: unknown) => void) | null = null
    const firstRead = new Promise((resolve) => { releaseFirstRead = resolve })
    let storedProject = {
      id: 'project-1',
      name: '测试项目',
      payload: { generationCanvas: { nodes: mocks.nodes, edges: [], groups: [] } },
    }
    mocks.readLocalProjectAsync
      .mockImplementationOnce(() => firstRead)
      .mockImplementation(() => Promise.resolve(storedProject))
    mocks.saveLocalProject.mockImplementation((_id: string, payload: typeof storedProject.payload) => {
      storedProject = { ...storedProject, payload }
      return storedProject
    })

    const deleteA = deleteAssetResult(projectAsset('a'), 'another-project')
    const deleteB = deleteAssetResult(projectAsset('b', 'assets/generated/b.png'), 'another-project')
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.readLocalProjectAsync).toHaveBeenCalledTimes(1)

    releaseFirstRead?.(storedProject)
    await Promise.all([deleteA, deleteB])

    expect(mocks.readLocalProjectAsync).toHaveBeenCalledTimes(2)
    expect(mocks.saveLocalProject).toHaveBeenCalledTimes(2)
    expect(storedProject.payload.generationCanvas.nodes[0]).toMatchObject({
      result: undefined,
      history: [],
      status: 'idle',
    })
  })
})
