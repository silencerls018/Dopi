import { afterEach, expect, it, vi } from 'vitest'
import { dramaVideoAssetDirectory } from '../../../electron/shared/drama/videoAssetDirectory'
import { encodeMention } from '../assets/promptMentions'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore, releaseProjectCanvases } from '../project/projectCanvasStore'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { placeCategoryCards, syncClassifiedDramaAssets } from './classifiedDramaAssets'
import { watchCategoryRemovals } from './categoryRemoval'
import { getLibrarySession, type LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'
import { removeLibraryAssets } from './removeLibraryAssets'
import { removeLibraryCanvasAssets } from './removeLibraryCanvasAssets'

const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), toast: vi.fn() }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: api }) }))
vi.mock('../../ui/toast', () => ({ toast: api.toast }))
const graph = useGenerationCanvasStore.getState
let stop: (() => void) | undefined
afterEach(() => { stop?.(); releaseProjectCanvases(); vi.resetAllMocks() })

async function fixture() {
  const projectId = crypto.randomUUID()
  const library = importDramaMasterTable({ meta: { title: 'test' }, rows: [], roles: [], scene_index: [],
    assets: { 人物资产: [], 场景资产: [['远空', '', '星云']], 道具资产: [] } })
  const id = library.assets[0].id
  const mediaKey = '.oxlyc/drama-media/space.png'
  const url = 'oxlyc-local://asset/' + projectId + '/' + mediaKey
  const local = 'oxlyc-local://asset/' + projectId + '/copy.png'
  const selected = { projectId, url, mediaKey, name: 'scene.png' }
  const doc: LibraryDocument = { version: 1, library, appliedAnalysisTasks: ['analysis'], layout: {},
    generation: { [id]: { selected, status: 'ready', history: [] } } }
  api.read.mockResolvedValue({ revision: 1, document: doc })
  api.write.mockResolvedValue({ ok: true, revision: 2 })
  const session = getLibrarySession(projectId)
  await session.load()
  const cards = dramaVideoAssetDirectory(doc, projectId)
  const position = { x: 1, y: 1 }
  const original: GenerationCanvasNode = { id: 'home', kind: 'image', title: '远空', position, categoryId: 'scene',
    result: { type: 'image', url: local, id: 'imported', createdAt: 1 } }
  const shot: GenerationCanvasNode = { ...original, categoryId: 'shots', id: 'copy' }
  const video: GenerationCanvasNode = { id: 'video', kind: 'video', position, title: '镜1', categoryId: 'shots',
    prompt: '[素材引用]\n' + encodeMention(url) + ' 远空，星云；', meta: { videoAssetBindings: [{ id, tag: '远空', imageUrl: url }] } }
  const canvas = (key: string, nodes: GenerationCanvasNode[]): ProjectGenerationCanvasEntry => ({
    id: key, name: key, createdAt: 1, updatedAt: 1, snapshot: { nodes, edges: [], groups: [] },
  })
  const first = placeCategoryCards(canvas('a', [shot, original, video]), cards, projectId, new Map([[local, url]]))
  first.snapshot.edges.push({ id: 'wire', source: original.id, target: video.id })
  first.snapshot.groups.push({ id: 'g', categoryId: 'scene', name: '场景', nodeIds: [original.id], createdAt: 1, updatedAt: 1 })
  const other = canvas('b', [video])
  useProjectCanvasStore.setState({ projectId, activeCanvasId: first.id, canvases: [first, other] })
  graph().restoreSnapshot(first.snapshot)
  stop = watchCategoryRemovals(projectId, cards)
  return { id, url, selected, session, original, shot, first, cards, projectId,
    record: () => session.snapshot().document!.generation[id],
    sibling: () => useProjectCanvasStore.getState().canvases[1].snapshot.nodes[0] }
}

it.each(['node', 'selection', 'group'])('releases a verified category copy using %s deletion across scenes, with undo and redo', async mode => {
  const { original, selected, sibling, record, url, first, session, projectId } = await fixture()
  if (mode === 'node') graph().deleteNode(original.id)
  else if (mode === 'group') {
    expect(graph().groups[0].nodeIds).toEqual([original.id])
    graph().deleteGroup('g', true)
  }
  else { graph().selectNodes([original.id]); graph().deleteSelectedNodes() }
  await vi.waitFor(() => expect(record().finalDemoted).toBe(true))
  expect(record().selected).toBeUndefined()
  expect(record().history).toEqual([selected])
  expect(graph().edges).toEqual([])
  expect(graph().nodes.map(row => row.id)).toEqual(['copy', 'video'])
  expect(sibling().prompt).not.toContain('@')
  const deleted = { ...first, snapshot: graph().readDocumentSnapshot() }
  const demoted = dramaVideoAssetDirectory(session.snapshot().document!, projectId)
  const placed = placeCategoryCards(deleted, demoted, projectId, new Map())
  expect(placed.snapshot.nodes).toHaveLength(2)
  expect(placed.dramaCategoryLinks?.[0].awaitingFinal).toBe(true)
  graph().undo()
  await vi.waitFor(() => expect(record().selected?.url).toBe(url))
  expect(graph().edges.map(row => row.source)).toEqual([original.id])
  expect(sibling().prompt).toContain(encodeMention(url))
  graph().redo()
  await vi.waitFor(() => expect(record().finalDemoted).toBe(true))
  expect(graph().edges).toHaveLength(0)
  expect(sibling().prompt).not.toContain('@')
})

it('does not demote the original when a storyboard copy or an unverified replacement is deleted', async () => {
  const { original, shot, record, selected } = await fixture()
  graph().deleteNode(shot.id)
  graph().updateNode(original.id, { result: { ...original.result!, url: original.result!.url + '.other.png' } })
  graph().deleteNode(original.id)
  await Promise.resolve()
  expect(api.write).not.toHaveBeenCalled()
  expect(record().selected).toEqual(selected)
})

it('cannot revive a user-deleted card by undoing an earlier category delete or replaying an outdated directory', async () => {
  const { id, original, session, sibling, cards, record, projectId } = await fixture()
  graph().deleteNode(original.id)
  await vi.waitFor(() => expect(record().finalDemoted).toBe(true))
  api.write.mockResolvedValueOnce({ ok: true, revision: 3 })
  await session.update(doc => removeLibraryAssets(doc!, [id]))
  removeLibraryCanvasAssets(projectId, [id])
  const writes = api.write.mock.calls.length
  graph().undo()
  expect(graph().nodes.some(row => row.id === original.id)).toBe(false)
  expect(sibling().prompt).not.toContain('@')
  graph().redo()
  await syncClassifiedDramaAssets(projectId, cards, () => false)
  expect(graph().nodes.some(row => row.categoryId === 'scene')).toBe(false)
  expect(useProjectCanvasStore.getState().canvases[0].dramaCategoryLinks).toEqual([])
  expect(session.snapshot().document?.library.assets.find(row => row.id === id)?.userDeleted).toBe(true)
  expect(api.write).toHaveBeenCalledTimes(writes)
})

it('leaves a replacement upload in a legacy slot when the recorded final belonged to the deleted card', async () => {
  const { id, original, session, projectId, first } = await fixture()
  const current = useProjectCanvasStore.getState()
  const entry = { ...first, dramaCategoryLinks: [{ assetId: id, nodeId: original.id }] }
  useProjectCanvasStore.setState({ canvases: [entry, current.canvases[1]] })
  const replacementUrl = original.result!.url + '.new.png'
  graph().updateNode(original.id, { result: { ...original.result!, url: replacementUrl } })
  await session.update(doc => removeLibraryAssets(doc!, [id]))
  removeLibraryCanvasAssets(projectId, [id])
  expect(graph().nodes.find(node => node.id === original.id)?.result?.url).toBe(replacementUrl)
  expect(useProjectCanvasStore.getState().canvases[0].dramaCategoryLinks).toEqual([])
})

it('restores the deletion when the library rejects its revision, without replaying a second write', async () => {
  const { original, record, selected, sibling } = await fixture()
  api.write.mockResolvedValueOnce({ ok: false, revision: 3 })
  graph().deleteNode(original.id)
  await vi.waitFor(() => expect(api.toast).toHaveBeenCalledTimes(1))
  expect(api.write).toHaveBeenCalledTimes(1)
  expect(record().selected).toEqual(selected)
  expect(graph().nodes.some(node => node.id === original.id)).toBe(true)
  expect(graph().edges.map(edge => edge.source)).toEqual([original.id])
  expect(sibling().prompt).toContain(encodeMention(selected.url))
})
