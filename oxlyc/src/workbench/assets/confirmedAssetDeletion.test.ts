import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDesktopActiveProjectId } from '../../desktop/activeProject'
import { getLibrarySession, type LibraryDocument } from '../dramaAssets/librarySession'
import { importDramaMasterTable } from '../dramaAssets/model'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { releaseProjectCanvases, serializeProjectCanvases, useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { createDefaultTimeline } from '../timeline/timelineMath'
import { deleteAssetResult, deleteConfirmedAudioBatch, deleteConfirmedLibraryAsset } from './deleteAssetResult'
import { canvasNodeToAssetRefs, type AssetRef } from './assetTypes'
import { encodeMention } from './promptMentions'

const persist = vi.hoisted(() => vi.fn())
vi.mock('../project/workbenchProjectSession', async original => ({
  ...await original<typeof import('../project/workbenchProjectSession')>(), persistActiveWorkbenchProjectNow: persist,
}))

const id = 'file-delete-test'
const file = (name: string) => {
  const mediaKey = '.oxlyc/drama-media/' + name + '.png'
  return { projectId: id, name, mediaKey, url: 'oxlyc-local://asset/' + id + '/' + mediaKey }
}
const main = file('main'), alternate = file('alternate')
const graph = useGenerationCanvasStore.getState
function scene(): GenerationCanvasSnapshot {
  const result = { type: 'image' as const, id: 'image', createdAt: 0, url: main.url }
  return { nodes: [
    { id: 'home', kind: 'image', title: '机甲', categoryId: 'cast', status: 'success', position: { x: 0, y: 0 },
      result, history: [result, { ...result, id: 'alternate', url: alternate.url }], meta: { dramaCategoryImage: main.url } },
    { id: 'shot', kind: 'video', title: '分镜', categoryId: 'shots', position: { x: 500, y: 0 },
      prompt: encodeMention(main.url) + ' 前进', references: [main.url + '?cache=1', alternate.url] },
  ], edges: [{ id: 'wire', source: 'home', target: 'shot' }], groups: [] }
}
const otherSceneAsset = { ...canvasNodeToAssetRefs(scene().nodes[0])[0], id: 'other:home:image', otherCanvas: true, canvasId: 'other' }
const before = createDefaultTimeline()
let revision = 0
let doc: LibraryDocument
const trash = vi.fn()
const write = vi.fn()
const read = vi.fn()
const record = () => doc.generation[doc.library.assets[0].id]
const stored = () => serializeProjectCanvases().generationCanvases!.map(entry => entry.snapshot)
beforeEach(() => {
  vi.clearAllMocks()
  setDesktopActiveProjectId(id)
  const library = importDramaMasterTable({ meta: { title: '文件删除' }, roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [['机甲', '', '钢铁']], 场景资产: [], 道具资产: [] } })
  doc = { version: 1, library, layout: {}, generation: {
    [library.assets[0].id]: { status: 'ready', selected: main, history: [main, alternate] },
  } }
  revision++
  read.mockImplementation(async () => ({ document: doc, revision }))
  write.mockImplementation(async (_projectId: string, expected: number, next: LibraryDocument) => {
    expect(expected).toBe(revision)
    doc = next
    return { ok: true, revision: ++revision }
  })
  trash.mockResolvedValue({ ok: true, deletedCount: 1, failedCount: 0 })
  persist.mockResolvedValue({ id })
  const canvases = ['here', 'other'].map(canvasId => ({ id: canvasId, name: canvasId, createdAt: 0, updatedAt: 0, snapshot: scene() }))
  useProjectCanvasStore.setState({ projectId: id, activeCanvasId: 'here', canvases })
  graph().restoreSnapshot(scene())
  const timeline = createDefaultTimeline()
  timeline.tracks[0].clips = [main, alternate].map((item, index) => ({ id: item.name, type: 'image', url: item.url,
    sourceNodeId: 'home', label: item.name, startFrame: index * 30, endFrame: (index + 1) * 30,
    frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0 }))
  useWorkbenchStore.setState({ timeline })
  vi.stubGlobal('window', { oxlycDesktop: { dramaAssets: { read, write }, workspace: { deleteFiles: trash } } })
})
afterEach(() => {
  vi.unstubAllGlobals()
  useWorkbenchStore.setState({ timeline: before })
  releaseProjectCanvases()
  setDesktopActiveProjectId('')
})

describe('confirmed material browser deletion', () => {
  function seedAudio() {
    const assets: AssetRef[] = ['one', 'two', 'three'].map(name => ({
      id: name, name, kind: 'audio', source: 'project', renderUrl: 'oxlyc-local://asset/' + id + '/assets/' + name + '.wav',
      origin: { source: 'project', projectId: id, relativePath: 'assets/' + name + '.wav' },
    }))
    const snapshot: GenerationCanvasSnapshot = {
      nodes: assets.map(({ name, renderUrl }, i) => ({
        id: name, kind: 'audio', title: name, position: { x: i * 380, y: 0 }, status: 'success',
        result: { id: name, type: 'audio', createdAt: i, url: renderUrl },
      })),
      edges: [], groups: [],
    }
    const canvases = useProjectCanvasStore.getState().canvases.map(canvas => ({ ...canvas, snapshot }))
    const audioAssetNames = Object.fromEntries(assets.map(asset => [asset.renderUrl, asset.name]))
    useProjectCanvasStore.setState({ canvases, audioAssetNames })
    graph().restoreSnapshot(snapshot)
    const timeline = createDefaultTimeline()
    timeline.tracks[0].clips = assets.map((asset, i) => ({
      id: asset.id, sourceNodeId: asset.id, label: asset.name, type: 'audio', url: asset.renderUrl + '?v=1',
      startFrame: 30 * i, endFrame: 30 * (i + 1), frameCount: 30, offsetStartFrame: 0, offsetEndFrame: 0,
    }))
    useWorkbenchStore.setState({ timeline })
    return assets.slice(0, 2)
  }

  it('saves and trashes a multi-scene audio selection once, without touching the third recording', async () => {
    const assets = seedAudio()
    trash.mockResolvedValueOnce({ ok: true, deletedCount: 2, failedCount: 0, failedPaths: [] })
    const result = await deleteConfirmedAudioBatch(assets, id, 'here')
    expect(result.deletedFileCount).toBe(2)
    expect(persist).toHaveBeenCalledOnce()
    expect(trash).toHaveBeenCalledExactlyOnceWith({ projectId: id, relativePaths: ['assets/one.wav', 'assets/two.wav'] })
    expect(persist.mock.invocationCallOrder[0]).toBeLessThan(trash.mock.invocationCallOrder[0])
    for (const snapshot of stored()) expect(snapshot.nodes.map(node => node.result?.id)).toEqual([undefined, undefined, 'three'])
    expect(useWorkbenchStore.getState().timeline.tracks[0].clips.map(clip => clip.id)).toEqual(['three'])
    expect(Object.values(useProjectCanvasStore.getState().audioAssetNames)).toEqual(['three'])
  })

  it('restores only the failed file across scenes, timeline, names and undo history', async () => {
    const assets = seedAudio()
    graph().captureHistory()
    graph().moveNode('two', { x: 40, y: 20 })
    trash.mockImplementationOnce(async () => {
      graph().moveNode('two', { x: 120, y: 15 })
      return { ok: false, deletedCount: 1, failedCount: 1, failedPaths: ['assets/two.wav'] }
    })
    const result = await deleteConfirmedAudioBatch(assets, id, 'here')
    expect(result).toMatchObject({ removedResultCount: 2, deletedFileCount: 1, failedFileCount: 1, failedAssetIds: ['two'] })
    expect(persist).toHaveBeenCalledTimes(2)
    for (const snapshot of stored()) expect(snapshot.nodes.map(node => node.result?.id)).toEqual([undefined, 'two', 'three'])
    expect(graph().nodes[1].position).toEqual({ x: 120, y: 15 })
    expect(useWorkbenchStore.getState().timeline.tracks[0].clips.map(clip => clip.id)).toEqual(['two', 'three'])
    expect(Object.values(useProjectCanvasStore.getState().audioAssetNames).sort()).toEqual(['three', 'two'])
    graph().undo()
    expect(graph().nodes.map(node => node.result?.id)).toEqual([undefined, 'two', 'three'])
  })

  it('deletes one exact file across all scenes, card versions and timeline, before moving it to the recycle bin', async () => {
    graph().captureHistory()
    graph().moveNode('home', { x: 68, y: 80 })
    const result = await deleteConfirmedLibraryAsset(otherSceneAsset, id)
    expect(result).toEqual({ removedResultCount: 2, deletedFileCount: 1, failedFileCount: 0 })
    for (const snapshot of stored()) {
      expect(snapshot.edges).toEqual([])
      expect(snapshot.nodes[0].result).toBeUndefined()
      expect(snapshot.nodes[0].history?.map(row => row.url)).toEqual([alternate.url])
      expect(snapshot.nodes[1].references).toEqual([alternate.url])
      expect(snapshot.nodes[1].prompt).not.toContain(encodeMention(main.url))
    }
    expect(record().selected).toBeUndefined()
    expect(record().history).toEqual([alternate])
    expect(record().finalDemoted).toBe(true)
    expect(useWorkbenchStore.getState().timeline.tracks[0].clips.map(clip => clip.id)).toEqual([alternate.name])
    expect(trash).toHaveBeenCalledExactlyOnceWith({ projectId: id, relativePaths: [main.mediaKey] })
    expect(persist.mock.invocationCallOrder[0]).toBeLessThan(trash.mock.invocationCallOrder[0])
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(trash.mock.invocationCallOrder[0])
    graph().undo()
    expect(graph().nodes[0].position.x).toBe(0)
    expect(graph().nodes[0].result).toBeUndefined()
    graph().redo()
    expect(graph().nodes[0].position.x).toBe(68)
    expect(graph().edges).toEqual([])
  })

  it('preserves records when the project cannot be saved and never calls the recycle bin', async () => {
    persist.mockRejectedValueOnce(new Error('disk full'))
    await expect(deleteConfirmedLibraryAsset(otherSceneAsset, id)).rejects.toThrow('disk full')
    expect(trash).not.toHaveBeenCalled()
    expect(record().selected).toEqual(main)
    expect(stored().every(snapshot => snapshot.edges.length === 1 && snapshot.nodes[0].result?.url === main.url)).toBe(true)
    expect(useWorkbenchStore.getState().timeline.tracks[0].clips).toHaveLength(2)
  })

  it('restores all scenes and the final on failed trash, preserving independent edits made while waiting', async () => {
    trash.mockImplementationOnce(async () => {
      graph().moveNode('home', { x: 214, y: 123 })
      return { ok: false, deletedCount: 0, failedCount: 1 }
    })
    const result = await deleteConfirmedLibraryAsset(otherSceneAsset, id)
    expect(result).toEqual({ removedResultCount: 0, deletedFileCount: 0, failedFileCount: 1 })
    expect(record().selected).toEqual(main)
    expect(getLibrarySession(id).snapshot().document?.generation).toEqual(doc.generation)
    expect(graph().nodes[0].position).toEqual({ x: 214, y: 123 })
    expect(stored().every(snapshot => snapshot.edges.length === 1 && snapshot.nodes[0].result?.url === main.url)).toBe(true)
    expect(useWorkbenchStore.getState().timeline.tracks[0].clips).toHaveLength(2)
    expect(persist).toHaveBeenCalledTimes(2)
  })

  it('protects asset cards from deletion through a history-stack action', async () => {
    graph().restoreSnapshot({ ...scene(), nodes: [], edges: [] })
    useProjectCanvasStore.setState({ canvases: [useProjectCanvasStore.getState().canvases[0]] })
    await expect(deleteAssetResult(otherSceneAsset, id)).rejects.toThrow('still referenced')
    expect(write).not.toHaveBeenCalled()
    expect(trash).not.toHaveBeenCalled()
  })

  it('clears legacy bindings even without a file URL, while preserving fixed alternative images', async () => {
    const card = doc.library.assets[0]
    const fixed = { id: card.id, imageUrl: alternate.url, referencePolicy: 'pinned' }
    graph().updateNode('shot', { meta: { videoAssetBindings: [{ id: card.id, name: card.name }, fixed] } })
    await deleteConfirmedLibraryAsset(otherSceneAsset, id)
    expect(graph().nodes[1].meta?.videoAssetBindings).toEqual([fixed])
  })

  it('can remove a demoted candidate with no remaining canvas result or active shot', async () => {
    const released = record()
    released.selected = undefined
    released.finalDemoted = true
    released.status = 'review'
    graph().restoreSnapshot({ ...scene(), nodes: [], edges: [] })
    useProjectCanvasStore.setState({ canvases: [useProjectCanvasStore.getState().canvases[0]] })
    const result = await deleteConfirmedLibraryAsset({
      id: 'retained', name: '机甲', kind: 'image', renderUrl: main.url, source: 'project',
      origin: { source: 'project', projectId: id, relativePath: main.mediaKey },
    }, id)
    expect(result).toEqual({ removedResultCount: 0, deletedFileCount: 1, failedFileCount: 0 })
    expect(record().history).toEqual([alternate])
    expect(record().selected).toBeUndefined()
    expect(trash).toHaveBeenCalledOnce()
  })

  it('prevents foreign-file deletion and late edits from causing stale reference loss', async () => {
    await expect(deleteConfirmedLibraryAsset({ ...otherSceneAsset, renderUrl: main.url.replace(id, 'other') }, id))
      .rejects.toThrow('does not belong')
    expect(write).not.toHaveBeenCalled()
    persist.mockImplementationOnce(async () => {
      graph().updateNode('shot', { references: [alternate.url, main.url] })
      return { id }
    })
    await expect(deleteConfirmedLibraryAsset(otherSceneAsset, id)).rejects.toThrow('still referenced')
    expect(record().selected).toEqual(main)
    expect(trash).not.toHaveBeenCalled()
  })
})
