import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDesktopActiveProjectId } from '../../desktop/activeProject'
import { setCanvasEventSinkForTests } from '../generationCanvas/events/canvasEventEmitter'
import { useCanvasOpeningStore } from '../generationCanvas/loading/canvasOpeningStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { serializeProjectCanvases, switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { addDramaImageToCurrentCanvas } from './dramaImageCanvas'
import type { LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'

const media = (file: string) => ({ projectId: 'project', mediaKey: 'images/' + file,
  url: 'oxlyc-local://asset/project/images/' + file, name: '原文件 ' + file })
const current = media('current.png'), other = media('alternate.png')
const empty = () => ({ nodes: [], groups: [], edges: [] })
const graph = useGenerationCanvasStore.getState
function fixture() {
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [], 场景资产: [['街角', '', '夜景']], 道具资产: [['钟表', '', '表盘']] } })
  const [first, second] = library.assets
  first.name = '街角 2.1'
  const doc: LibraryDocument = { version: 1, library, layout: {}, generation: {
    [first.id]: { status: 'ready', selected: current, history: [other, current] },
    [second.id]: { status: 'review', history: [other] },
  } }
  const request = { projectId: 'project', canvasId: 'scene', assetId: first.id, image: other }
  return { doc, request, second }
}

describe('place one asset-library version on the active canvas', () => {
  beforeEach(() => {
    setDesktopActiveProjectId('project')
    useProjectCanvasStore.setState({ projectId: 'project', activeCanvasId: 'scene', canvases: ['scene', 'another'].map(id =>
      ({ id, name: id, snapshot: empty(), createdAt: 0, updatedAt: 0 })) })
    graph().restoreSnapshot(empty())
    useWorkbenchStore.setState({ activeCategoryId: 'shots' })
    useCanvasOpeningStore.setState({ reading: false })
  })
  afterEach(() => { setCanvasEventSinkForTests(null); vi.unstubAllGlobals(); setDesktopActiveProjectId(''); useCanvasOpeningStore.setState({ reading: false }) })

  it('locates a verified category original ahead of a matching storyboard copy without creating a third node', () => {
    const { doc, request } = fixture()
    const title = doc.library.assets[0].name
    const target = { ...request, image: current }
    const shot = { id: 'shot', title, kind: 'asset' as const, position: { x: 120, y: 120 }, categoryId: 'shots',
      result: { id: 'r', type: 'image' as const, url: current.url, createdAt: 1 }, meta: { dramaAssetId: request.assetId } }
    const original = { ...shot, id: 'home', categoryId: 'scene', meta: {}, result: { ...shot.result, url: other.url } }
    graph().restoreSnapshot({ nodes: [shot, original], edges: [], groups: [] })
    expect(addDramaImageToCurrentCanvas(target, doc).nodeId).toBe(shot.id)
    expect(addDramaImageToCurrentCanvas(target, doc, new Map([[other.url, current.url]]))).toMatchObject({
      status: 'located', nodeId: original.id,
    })
    expect(graph().nodes).toHaveLength(2)
    expect(useWorkbenchStore.getState().activeCategoryId).toBe('scene')
  })

  it('places the exact candidate as a ready independent node, locates it on a second click, and undoes the full insert in one step', () => {
    const { doc, request } = fixture(), before = structuredClone(doc)
    const remoteImport = vi.fn()
    const events = Object.assign(new EventTarget(), { innerWidth: 1200, innerHeight: 800, oxlycDesktop: { assets: { importRemoteUrl: remoteImport } } }), focus = vi.fn()
    events.addEventListener('oxlyc-focus-generation-node', focus)
    vi.stubGlobal('window', events)
    const transactions = new Set<string>()
    setCanvasEventSinkForTests(batch => batch.forEach(event => transactions.add(event.txnId)))
    const added = addDramaImageToCurrentCanvas(request, doc)
    const version = request.assetId + ':image:' + encodeURIComponent(other.mediaKey)
    expect(added).toMatchObject({ status: 'added', canvasName: 'scene' })
    expect(graph().nodes).toMatchObject([{ id: added.nodeId, kind: 'asset', title: '街角 2.1-1', categoryId: 'shots', status: 'success',
      result: { url: other.url, type: 'image' }, history: [{ url: other.url }], meta: { dramaAssetId: version, dramaImageVersionId: version,
        dramaDisplayName: '街角 2.1-1', visualTag: 'scene', assetType: 'scene', fileName: other.name, workspaceRelativePath: other.mediaKey } }])
    expect(serializeProjectCanvases().generationCanvases?.find(row => row.id === 'scene')?.snapshot.nodes[0].result?.url).toBe(other.url)
    expect(addDramaImageToCurrentCanvas(request, doc)).toEqual({ ...added, status: 'located' })
    expect(graph().selectedNodeIds).toEqual([added.nodeId])
    expect(focus).toHaveBeenCalledTimes(2)
    expect(transactions.size).toBe(1)
    expect(remoteImport).not.toHaveBeenCalled()
    expect(graph().edges).toHaveLength(0)
    expect(doc).toEqual(before)
    graph().undo()
    expect(graph().nodes).toEqual([])
    expect(graph().canUndo).toBe(false)
    graph().redo()
    expect(graph().nodes[0].result?.url).toBe(other.url)
  })
  it('places a saved prop candidate under review without publishing or approving the prop', () => {
    const { doc, request, second } = fixture()
    second.propProduction = { status: 'review', reason: '需要确认' }
    const result = addDramaImageToCurrentCanvas({ ...request, assetId: second.id }, doc)
    expect(graph().nodes.find(node => node.id === result.nodeId)).toMatchObject({
      title: second.name + '-1', result: { url: other.url }, meta: { visualTag: 'prop' },
    })
    expect(second.propProduction.decision).toBeUndefined()
    expect(doc.generation[second.id].selected).toBeUndefined()
  })
  it('distinguishes other versions, cards sharing a file, and other canvases; locates a renamed node in its category', () => {
    const { doc, request, second } = fixture()
    const a = addDramaImageToCurrentCanvas(request, doc)
    const b = addDramaImageToCurrentCanvas({ ...request, image: current }, doc)
    const c = addDramaImageToCurrentCanvas({ ...request, assetId: second.id }, doc)
    expect(new Set([a.nodeId, b.nodeId, c.nodeId]).size).toBe(3)
    expect(graph().nodes.find(node => node.id === c.nodeId)).toMatchObject({ title: second.name + '-1', meta: { dramaAssetId: second.id } })
    graph().updateNode(a.nodeId, { title: '用户自己的标题', categoryId: 'scene' })
    expect(addDramaImageToCurrentCanvas(request, doc)).toEqual({ ...a, status: 'located' })
    expect(graph().nodes.find(node => node.id === a.nodeId)?.title).toBe('用户自己的标题')
    expect(useWorkbenchStore.getState().activeCategoryId).toBe('scene')
    switchProjectCanvas('another')
    expect(() => addDramaImageToCurrentCanvas(request, doc)).toThrow('切换')
    const next = addDramaImageToCurrentCanvas({ ...request, canvasId: 'another' }, doc)
    expect(next).toMatchObject({ status: 'added', canvasName: 'another' })
    expect(next.nodeId).not.toBe(a.nodeId)
    expect(graph().nodes).toHaveLength(1)
  })
  it('requires a current, ready graph, a live card and the same saved project-owned image', () => {
    const { doc, request } = fixture()
    setDesktopActiveProjectId('elsewhere')
    expect(() => addDramaImageToCurrentCanvas(request, doc)).toThrow('切换')
    setDesktopActiveProjectId('project')
    useCanvasOpeningStore.setState({ reading: true })
    expect(() => addDramaImageToCurrentCanvas(request, doc)).toThrow('尚未就绪')
    useCanvasOpeningStore.setState({ reading: false })
    useGenerationCanvasStore.setState({ isReady: false })
    expect(() => addDramaImageToCurrentCanvas(request, doc)).toThrow('尚未就绪')
    useGenerationCanvasStore.setState({ isReady: true })
    for (const image of [{ ...other, projectId: 'elsewhere' }, { ...other, url: 'oxlyc-local://asset/elsewhere/a.png' }, { ...other, url: 'file:///x.png' }]) {
      expect(() => addDramaImageToCurrentCanvas({ ...request, image }, doc)).toThrow('当前项目')
    }
    expect(() => addDramaImageToCurrentCanvas({ ...request, image: { ...other, url: current.url } }, doc)).toThrow('图片版本')
    doc.generation[request.assetId].history = [current]
    expect(() => addDramaImageToCurrentCanvas(request, doc)).toThrow('图片版本')
    doc.library.assets.find(row => row.id === request.assetId)!.archived = true
    expect(() => addDramaImageToCurrentCanvas(request, doc)).toThrow('归档')
    expect(graph().nodes).toEqual([])
  })
})
