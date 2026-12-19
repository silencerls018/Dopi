import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { createMediaKey, indexMedia, organizeMedia, resolveMediaPath } from '../../../electron/assets/managedMedia'
import { getDesktopBridge } from '../../desktop/bridge'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { initManagedMediaSync } from './managedMediaSync'
import { applyMagicReferences } from './nodes/applyMagicReferences'
import { reconcileCanvasMagicReferences } from './nodes/automaticMagicReferences'
import { buildProjectReferenceCandidates, findMagicReferenceIntents } from './nodes/magicReferenceLinks'
import { resolveReferenceSlots } from './runner/referenceSlots'
import { useCanvasComposerPreference } from './store/canvasComposerPreference'
import { useGenerationCanvasStore } from './store/generationCanvasStore'

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: vi.fn(), requireDesktopRuntime: vi.fn() }))

it('keeps canvas moves, undo, redo and later file operations independent of shared file classification', async () => {
  const graph = useGenerationCanvasStore.getState
  const item = { id: 'a', title: '小白', kind: 'asset' as const, position: { x: 0, y: 0 }, categoryId: 'shots',
    result: { id: 'file', type: 'image' as const, url: 'oxlyc-local://asset/p/.oxlyc/media/file.png', createdAt: 1 },
    meta: { source: 'asset-browser-upload', visualTag: 'scene', visualTagSource: 'manual' } }
  useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: '1', canvases: [], audioAssetNames: {} })
  graph().restoreSnapshot({ nodes: [item, { ...item, id: 'b' }], edges: [], groups: [] })
  const organize = vi.fn(async ({ title }) => ({ title }))
  vi.mocked(getDesktopBridge).mockReturnValue({ assets: { organize } } as unknown as ReturnType<typeof getDesktopBridge>)
  const stop = initManagedMediaSync()
  try {
    graph().moveNodesToCategory(['a'], 'cast')
    graph().undo()
    graph().redo()
    graph().moveNodesToCategory(['a'], 'shots')
    graph().restoreSnapshot(JSON.parse(JSON.stringify(graph().readDocumentSnapshot())))
    expect(organize).not.toHaveBeenCalled()
    expect(graph().nodes[1].meta?.visualTag).toBe('scene')
    graph().updateNode('a', { title: '小白 2' }, { canvasTitleEdit: true })
    await Promise.all(organize.mock.results.map(call => call.value))
    expect(organize).toHaveBeenCalledWith(expect.objectContaining({ title: '小白 2', tag: undefined }))
    graph().updateNode('b', { meta: { ...item.meta, visualTag: 'prop' } })
    await Promise.all(organize.mock.results.map(call => call.value))
    expect(organize).toHaveBeenLastCalledWith(expect.objectContaining({ tag: 'prop' }))
    expect(graph().nodes[0].meta?.visualTag).toBeUndefined()
  } finally {
    stop()
  }
})

it('keeps duplicate canvas titles after a filesystem collision and a canvas reload', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-name-collision-'))
  const folder = path.join(root, '素材/未分类')
  fs.mkdirSync(folder, { recursive: true })
  const image = (id: string, title: string) => {
    const file = path.join(folder, title + '.png')
    const mediaKey = createMediaKey(file)
    fs.writeFileSync(file, id)
    fs.writeFileSync(file + '.meta', JSON.stringify({ kind: 'upload', mediaKey }))
    indexMedia(root, mediaKey, file)
    return {
      id, title, kind: 'image' as const, position: { x: 0, y: 0 },
      result: { id, type: 'image' as const, url: 'oxlyc-local://asset/p/' + mediaKey, createdAt: 1 },
    }
  }
  const old = image('old', '哦')
  const replacement = image('replacement', '新图')
  const anotherUse = { ...replacement, id: 'another-use', title: '另一个机位' }
  const sibling = { id: 'other', name: '2', createdAt: 1, updatedAt: 1,
    snapshot: { nodes: [anotherUse], edges: [], groups: [] } }
  useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: '1', canvases: [sibling], audioAssetNames: {} })
  const graph = useGenerationCanvasStore.getState
  graph().restoreSnapshot({ nodes: [old, replacement, anotherUse], edges: [], groups: [] })
  const organize = vi.fn(async ({ relativePath, title, tag }) => organizeMedia(root, relativePath, title, tag))
  vi.mocked(getDesktopBridge).mockReturnValue({ assets: { organize } } as unknown as ReturnType<typeof getDesktopBridge>)
  const stop = initManagedMediaSync()
  try {
    graph().updateNode(replacement.id, { title: old.title }, { canvasTitleEdit: true })
    await vi.waitFor(() => expect(organize).toHaveBeenCalled())
    await Promise.all(organize.mock.results.map(call => call.value))
    expect(fs.readFileSync(path.join(folder, '哦.png'), 'utf8')).toBe(old.id)
    expect(fs.readFileSync(path.join(folder, '哦(1).png'), 'utf8')).toBe(replacement.id)
    expect(graph().nodes.map(node => node.title)).toEqual(['哦', '哦', '另一个机位'])
    expect(useProjectCanvasStore.getState().canvases[0].snapshot.nodes[0].title).toBe(anotherUse.title)
    graph().deleteNode(old.id)
    graph().restoreSnapshot(JSON.parse(JSON.stringify(graph().readDocumentSnapshot())))
    expect(graph().nodes.find(node => node.id === replacement.id)).toMatchObject({
      title: '哦', result: replacement.result, meta: { canvasTitleOverride: true },
    })
  } finally {
    stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('keeps a renamed project image after removing both nodes, then reconnects it by its saved name', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-managed-'))
  const file = path.join(root, '素材/未分类/123.png')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'local image')
  const key = createMediaKey(file)
  fs.writeFileSync(file + '.meta', JSON.stringify({ kind: 'upload', mediaKey: key }))
  indexMedia(root, key, file)
  const url = 'oxlyc-local://asset/p/' + key
  const organize = vi.fn(async ({ relativePath, title, tag }) => organizeMedia(root, relativePath, title, tag))
  vi.mocked(getDesktopBridge).mockReturnValue({ assets: { organize } } as unknown as ReturnType<typeof getDesktopBridge>)
  const graph = useGenerationCanvasStore.getState
  useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: '1-1', canvases: [], audioAssetNames: {} })
  graph().restoreSnapshot({ edges: [], groups: [], nodes: [
    { id: 'source', title: '123', kind: 'asset', position: { x: 0, y: 0 },
      result: { id: 'file', type: 'image', url, createdAt: 1 } },
    { id: 'video', title: '镜头', kind: 'video', position: { x: 0, y: 0 },
      prompt: '@老街', meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } },
  ] })
  const stop = initManagedMediaSync()
  try {
    const [mirror] = graph().applyVisualTagWithCategoryMirrors(['source'], 'character', 'cast')
    await vi.waitFor(() => expect(fs.existsSync(path.join(root, '素材/角色/123.png'))).toBe(true))
    graph().updateNode(mirror, { title: '老街' }, { canvasTitleEdit: true })
    await vi.waitFor(() => expect(graph().nodes.find(n => n.id === 'source')?.title).toBe('老街'))
    expect(graph().nodes.find(n => n.id === 'source')?.meta?.canvasTitleOverride).toBe(true)
    expect(fs.readFileSync(resolveMediaPath(root, key), 'utf8')).toBe('local image')
    graph().deleteNode('source')
    graph().deleteNode(mirror)
    useCanvasComposerPreference.getState().setAutomaticReferences(true)
    reconcileCanvasMagicReferences([{ id: key, name: '老街.png', kind: 'image', source: 'project', renderUrl: url,
      origin: { source: 'project', projectId: 'p', relativePath: '素材/角色/老街.png' } }], true)
    expect(graph().nodes.map(n => n.id)).toEqual(['video'])
    const fileName = path.basename(resolveMediaPath(root, key))
    const choices = buildProjectReferenceCandidates({ activeCanvasId: '1-1', currentNodes: graph().nodes, canvases: [],
      targetNodeId: 'video', projectAssets: [{ id: key, kind: 'image', name: fileName, semanticTag: 'character', url }] })
    const intents = findMagicReferenceIntents('@老街', choices)
    expect(applyMagicReferences('video', intents).connected).toBe(1)
    // A project image attaches directly to the video. Reconnecting it must
    // preserve the file without recreating either deleted canvas node.
    expect(fs.readFileSync(resolveMediaPath(root, key), 'utf8')).toBe('local image')
    expect(graph().nodes.map(n => n.id)).toEqual(['video'])
    expect(graph().edges).toEqual([])
    const [target] = graph().nodes
    expect(target.meta?.magicReferenceBindings).toMatchObject([{ name: '老街', url, canvasId: 'project-assets' }])
    const images = resolveReferenceSlots(target, graph().nodes, graph().edges).find(slot => slot.slotKind === 'image_ref')
    expect(images?.fills.map(fill => fill.url)).toEqual([url])
  } finally {
    stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
