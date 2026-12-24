import { afterEach, expect, it, vi } from 'vitest'
import { dramaVideoAssetDirectory } from '../../../electron/shared/drama/videoAssetDirectory'
import { setDesktopActiveProjectId } from '../../desktop/activeProject'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { releaseProjectCanvases, useProjectCanvasStore } from '../project/projectCanvasStore'
import { publishCanvasCardImage, type CanvasCardPublication } from './canvasCardPublication'
import { getLibrarySession, type LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'

const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), image: vi.fn() }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: api }) }))
afterEach(() => { setDesktopActiveProjectId(''); releaseProjectCanvases(); vi.resetAllMocks() })

function fixture() {
  const projectId = crypto.randomUUID()
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [],
    assets: { 人物资产: [], 场景资产: [], 道具资产: [['邀请函', '', '纸'], ['信封', '', '折角']] } })
  const [{ id: cardId, name: cardName }, other] = library.assets
  const url = (file: string) => 'oxlyc-local://asset/' + projectId + '/' + file
  const image = (file: string) => ({ projectId, name: cardName, url: url('library/' + file), mediaKey: 'library/' + file })
  const old = image('old.png'), fresh = image('new.png'), temporary = image('temp.png')
  const doc: LibraryDocument = { version: 1, library, layout: {}, generation: {
    [cardId]: { status: 'ready', history: [], selected: old, provisional: temporary,
      editedPrompts: { [old.mediaKey]: { prompt: '备用' } } },
    [other.id]: { status: 'review', history: [old] },
  } }
  const disk = { revision: 1, document: doc }
  api.read.mockImplementation(async () => structuredClone(disk))
  api.write.mockImplementation(async (project, revision, next) => {
    if (project !== projectId || revision !== disk.revision) return { ok: false, revision: disk.revision }
    disk.document = structuredClone(next)
    return { ok: true, revision: ++disk.revision }
  })
  api.image.mockImplementation(async (_project, _name, source: string) => image(source.split('/').at(-1)!))
  const node: GenerationCanvasNode = { id: 'target', kind: 'image', position: { x: 1, y: 1 }, title: '邀请函',
    prompt: '节点后来编辑过的文字', references: [url('image/original.png')],
    result: { id: 'result', type: 'image', url: url('image/new.png'), createdAt: 1,
      provenance: { timestamp: 1, prompt: '保留原色', negativePrompt: '不要人物' } } }
  const input: CanvasCardPublication = { projectId, canvasId: 'scene', nodeId: node.id, resultId: node.result!.id,
    imageUrl: node.result!.url!, cardId, cardName, finalize: true, expectedSelectedKey: old.mediaKey }
  setDesktopActiveProjectId(projectId)
  useProjectCanvasStore.setState({ projectId, activeCanvasId: input.canvasId, canvases: [
    { id: 'scene', name: '场景', createdAt: 1, updatedAt: 1, snapshot: { nodes: [node], edges: [] } },
  ] })
  useGenerationCanvasStore.setState({ nodes: [node], selectedNodeIds: [] })
  return { input, old, fresh, temporary, other, node, disk, record: () => disk.document.generation[cardId] }
}

it('refuses a provisional selection that changed between confirmation and the media import', async () => {
  const { input } = fixture()
  await expect(publishCanvasCardImage({ ...input, expectedProvisionalKey: null })).rejects.toThrow('选图已变更')
  expect(api.image).not.toHaveBeenCalled()
  expect(api.write).not.toHaveBeenCalled()
})

it('adds a candidate without overwriting the final and then chooses it through the shared library session', async () => {
  const { input, old, fresh, temporary, disk, record, other } = fixture()
  const session = getLibrarySession(input.projectId)
  const changed = vi.fn()
  const stop = session.subscribe(changed)
  const before = structuredClone(disk.document)
  const candidate = { ...input, finalize: false }
  await expect(publishCanvasCardImage(candidate)).resolves.toEqual({
    changed: true, cardName: input.cardName, mediaKey: fresh.mediaKey, finalized: false,
  })
  expect(record()).toMatchObject({ history: [fresh], selected: old, provisional: temporary })
  await expect(publishCanvasCardImage(candidate)).resolves.toMatchObject({ changed: false })
  await expect(publishCanvasCardImage(input)).resolves.toMatchObject({ changed: true, finalized: true })
  await expect(publishCanvasCardImage(input)).resolves.toMatchObject({ changed: false, finalized: true })
  expect(api.write).toHaveBeenCalledTimes(2)
  expect(changed).toHaveBeenCalled()
  stop()
  expect(session.records()[input.cardId]).toEqual(record())
  expect(record().selected).toEqual(fresh)
  expect(record().provisional).toBeUndefined()
  expect(record().history).toHaveLength(3)
  expect(record().history).toEqual(expect.arrayContaining([fresh, old, temporary]))
  expect(record().editedPrompts).toEqual(before.generation[input.cardId].editedPrompts)
  expect(record().writingByImage?.[fresh.mediaKey]).toMatchObject({ prompt: '保留原色', negativePrompt: '不要人物' })
  expect(record().sourcesByImage?.[fresh.mediaKey]).toMatchObject([{ mediaKey: 'library/original.png', pinned: true }])
  expect(disk.document.library).toEqual(before.library)
  expect(disk.document.generation[other.id]).toEqual(before.generation[other.id])
  expect(dramaVideoAssetDirectory(disk.document, input.projectId).find(card => card.id === input.cardId)?.imageUrl).toBe(fresh.url)
  expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
})

it('coalesces simultaneous submissions, including the first final on an empty card', async () => {
  const { disk, input, fresh, record } = fixture()
  delete disk.document.generation[input.cardId]
  input.expectedSelectedKey = null
  const outputs = await Promise.all([publishCanvasCardImage(input), publishCanvasCardImage(input)])
  expect(outputs.map(row => row.changed).sort()).toEqual([false, true])
  expect(api.write).toHaveBeenCalledTimes(1)
  expect(record()).toMatchObject({ status: 'ready', selected: fresh, history: [fresh] })
})

it.each([{ nodeId: 'wrong' }, { canvasId: 'other' }, { resultId: 'stale' }, { projectId: 'other' },
  { imageUrl: 'oxlyc-local://asset/foreign/pic.png' }, { imageUrl: 'https://example.invalid/pic.png' },
  { cardId: 'missing' }, { cardName: '改名' }, { expectedSelectedKey: null }])('rejects stale or foreign input %o', async change => {
  const { input, node } = fixture()
  if (change.imageUrl) node.result!.url = change.imageUrl
  await expect(publishCanvasCardImage({ ...input, ...change })).rejects.toThrow()
  expect(api.write).not.toHaveBeenCalled()
})

it.each(['running', 'recoverable'] as const)('does not compete with a %s task', async status => {
  const { input, record } = fixture()
  record().status = status
  await expect(publishCanvasCardImage(input)).rejects.toThrow('生成任务')
  expect(api.image).not.toHaveBeenCalled()
  expect(api.write).not.toHaveBeenCalled()
})

it('checks the exact result again while queued behind an image import', async () => {
  const { input, fresh } = fixture()
  api.image.mockImplementationOnce(async () => {
    useGenerationCanvasStore.setState({ nodes: [] })
    return fresh
  })
  await expect(publishCanvasCardImage(input)).rejects.toThrow('成图')
  expect(api.write).not.toHaveBeenCalled()
})

it('preserves a newer write from another window', async () => {
  const { input, old, record } = fixture()
  api.write.mockResolvedValueOnce({ ok: false, revision: 2 })
  await expect(publishCanvasCardImage(input)).rejects.toThrow('另一个窗口')
  expect(record().selected).toEqual(old)
})

it('does not write a cancelled submission even after the last media import', async () => {
  const { input, fresh } = fixture()
  let cancelled = true
  input.isCancelled = () => cancelled
  await expect(publishCanvasCardImage(input)).rejects.toThrow('已取消')
  expect(api.read).not.toHaveBeenCalled()
  cancelled = false
  api.image.mockImplementationOnce(async () => fresh).mockImplementationOnce(async () => {
    cancelled = true
    return { ...fresh, mediaKey: 'reference.png' }
  })
  await expect(publishCanvasCardImage(input)).rejects.toThrow('已取消')
  expect(api.write).not.toHaveBeenCalled()
})

it.each([{ expectedPrompt: '新文案' }, { expectedCategory: 'scene' }])('guards the exact source card for automatic delivery %o', async expected => {
  const { input } = fixture()
  await expect(publishCanvasCardImage({ ...input, ...expected })).rejects.toThrow('原资产卡已变更')
  expect(api.image).not.toHaveBeenCalled()
  expect(api.write).not.toHaveBeenCalled()
})

it('supports a legacy blank prompt in automatic candidate delivery', async () => {
  const { input, disk, record, fresh, old, node } = fixture()
  Reflect.deleteProperty(disk.document.library.assets[0], 'prompt')
  const result = await publishCanvasCardImage({ ...input, expectedPrompt: '', expectedCategory: 'prop',
    expectedBaseUrl: node.references![0], finalize: false })
  expect(result).toMatchObject({ changed: true, finalized: false })
  expect(record()).toMatchObject({ history: [fresh], selected: old })
})

it('never delivers an unverified base or the original bytes as a new generation', async () => {
  const { input, fresh, node } = fixture()
  input.finalize = false
  input.expectedBaseUrl = input.imageUrl
  await expect(publishCanvasCardImage(input)).rejects.toThrow('无法核实生成时选择的底图')
  input.expectedBaseUrl = node.references![0]
  api.image.mockResolvedValue(fresh)
  await expect(publishCanvasCardImage(input)).rejects.toThrow('同一张底图')
  expect(api.write).not.toHaveBeenCalled()
})

it('rechecks a card prompt changed while binding the image', async () => {
  const { input, disk, fresh } = fixture()
  input.expectedPrompt = disk.document.library.assets[0].prompt ?? ''
  api.image.mockImplementationOnce(async () => {
    await getLibrarySession(input.projectId).update(doc => ({
      ...doc!, library: { ...doc!.library, assets: doc!.library.assets.map(card =>
        card.id === input.cardId ? { ...card, prompt: '用户的新词' } : card) },
    }))
    return fresh
  })
  await expect(publishCanvasCardImage(input)).rejects.toThrow('原资产卡已变更')
  expect(api.write).toHaveBeenCalledTimes(1)
  expect(disk.document.library.assets[0].prompt).toBe('用户的新词')
})

it('rejects a successful transport reply if the persisted final is unchanged', async () => {
  const { input, old, record } = fixture()
  api.write.mockResolvedValueOnce({ ok: true, revision: 2 })
  await expect(publishCanvasCardImage(input)).rejects.toThrow('未能核实')
  expect(api.read).toHaveBeenCalledTimes(2)
  expect(api.write).toHaveBeenCalledTimes(1)
  expect(record().selected).toEqual(old)
})
