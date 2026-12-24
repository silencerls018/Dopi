import { afterEach, expect, it, vi } from 'vitest'
import { cardTextSource, initialGenerationText, projectTextDrafts, versionTextSource } from './generationTextDrafts'
import type { LibraryDocument, LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { notesForOutfitPhotos } from './generationReferences'

const look: DramaAsset = {
  id: 'look-2', name: '林岚', category: 'character', canonicalName: '林岚（外出）', sourceName: '林岚', variant: '外出',
  sourcePrompt: '', prompt: '', dependencies: [{ sourceId: 'base', sourceName: '原型', editPrompt: '穿高跟鞋。' }],
  subjectId: 'role:LIN', subject: '林岚', scope: '2-1', isLead: true, archived: false, usages: [], states: [],
}
const other = { ...look, id: 'look-3' }
const version = { assetId: look.id, mediaKey: 'result.png', prompt: '图片原文' }

function fixture() {
  let current: LibraryDocument = { version: 1, library: { version: 1, title: '示例', assets: [look, other], scenes: [] }, generation: {}, layout: {} }
  const update = vi.fn(async (change: (doc: LibraryDocument) => LibraryDocument) => { current = change(current) })
  const session = { update } as unknown as LibrarySession
  const doc = () => current
  return { doc, session, update, queue: projectTextDrafts(session) }
}

afterEach(() => vi.useRealTimers())

it('换装补充分角色和图片保存，恢复旧项目不把原来的衣装当作新图要求', async () => {
  vi.useFakeTimers()
  const { doc, queue } = fixture()
  const photo = (mediaKey: string) => ({ [look.id]: {
    image: { mediaKey, projectId: 'p', url: 'local://' + mediaKey, name: '服装' }, sourceId: null, sourceName: '服装',
  } })
  queue.stage(doc(), look, { direction: '上一次的白色大衣', assetPrompt: { text: '旧资产词', source: cardTextSource(look, doc()) } })
  queue.stage(doc(), other, { direction: '另一个角色' })
  await vi.runAllTimersAsync()
  const read = () => initialGenerationText(fixture().session, JSON.parse(JSON.stringify(doc())), [look.id, other.id])
  const notes = (photos: ReturnType<typeof photo>) => notesForOutfitPhotos(read().outfitNotes, photos, read().outfitPhotoNotes)
  expect(notes(photo('red'))).toEqual({ [other.id]: '另一个角色' })
  queue.stage(doc(), look, { outfitPhotoNotes: { red: '保留原图鞋子', blue: '' } })
  await vi.runAllTimersAsync()
  expect(notes(photo('red'))[look.id]).toBe('保留原图鞋子')
  expect(notes(photo('blue'))[look.id]).toBe('')
  expect(notes(photo('green'))[look.id]).toBeUndefined()
  expect(notes({})[look.id]).toBe('上一次的白色大衣')
  expect(read().assetPromptDrafts[look.id]).toBe('旧资产词')
})

it.each([true, false])('单独角色续写时保留是否需要底图（%s），指定历史图仍看该图原词', needsBase => {
  const { session, doc } = fixture()
  const saved = { ...doc(), library: { ...doc().library, assets: [{ ...look, dependencies: [] }] },
    generationTextDrafts: { [look.id]: { subjectId: look.subjectId, direction: '穿高跟鞋。', directionNeedsBase: needsBase, selection: 'project:default' } } }
  expect(initialGenerationText(session, saved, [look.id], { ...version, fromAssetCard: true })).toMatchObject({
    selection: 'project:default', editBaseId: needsBase ? look.id : undefined, outfitNotes: { [look.id]: '穿高跟鞋。' },
  })
  expect(initialGenerationText(session, saved, [look.id], version).selection).toBeUndefined()
})

it('快速编辑只保存最后一版，关页立即可读，重启后从项目恢复，原文和出图记录不变', async () => {
  vi.useFakeTimers()
  const { doc, session, update, queue } = fixture()
  const before = doc()
  queue.stage(before, look, { direction: '白色衬衫，穿高跟鞋。' })
  queue.stage(before, look, { direction: '浅蓝色衬衫，穿高跟鞋。' })
  expect(update).not.toHaveBeenCalled()
  const expected = { [look.id]: '浅蓝色衬衫，穿高跟鞋。' }
  expect(initialGenerationText(session, before, [look.id]).outfitNotes).toEqual(expected)
  expect(initialGenerationText(session, before, [other.id]).outfitNotes).toEqual({})
  expect(initialGenerationText(fixture().session, before, [look.id]).outfitNotes).toEqual({})
  await vi.runAllTimersAsync()
  expect(update).toHaveBeenCalledTimes(1)
  const saved = JSON.parse(JSON.stringify(doc()))
  expect(initialGenerationText(fixture().session, saved, [look.id]).outfitNotes).toEqual(expected)
  expect(saved.library).toEqual(before.library)
  expect(saved.generation).toEqual(before.generation)
  expect(saved.preparedImageWritingBySkill).toBeUndefined()
})

it('存盘中继续修改不会被上一版覆盖，清空和恢复原文含义不同', async () => {
  vi.useFakeTimers()
  const { queue, session, doc, update } = fixture()
  queue.stage(doc(), look, { direction: '换上长裙' })
  queue.flush()
  queue.stage(doc(), look, { direction: '' })
  queue.flush()
  expect(initialGenerationText(session, doc(), [look.id]).outfitNotes).toEqual({ [look.id]: '' })
  await vi.runAllTimersAsync()
  expect(update).toHaveBeenCalledTimes(2)
  expect(doc().generationTextDrafts?.[look.id].direction).toBe('')
  queue.stage(doc(), look, { direction: undefined })
  queue.flush()
  await vi.runAllTimersAsync()
  expect(doc().generationTextDrafts).toBeUndefined()
})

it('身份或原文变化不会套用旧稿，历史图片保留各自原文，常规再生成优先延续最近的修改', async () => {
  vi.useFakeTimers()
  const { queue, session, doc } = fixture()
  queue.stage(doc(), look, { selection: 'project:default', direction: '高跟鞋改为平底鞋',
    assetPrompt: { source: cardTextSource(look, doc()), text: '手改资产词' },
    versions: { [version.mediaKey]: { source: versionTextSource(version), prompt: '手改图片词', negativePrompt: '不要高跟鞋' } },
  })
  await vi.runAllTimersAsync()
  const read = (asset: DramaAsset, request = version) => initialGenerationText(session, {
    ...doc(), library: { ...doc().library, assets: [asset] },
  }, [look.id], request)
  expect(read(look).selection).toBeUndefined()
  expect(read(look).versionDraft).toEqual({ prompt: '手改图片词', negativePrompt: '不要高跟鞋' })
  expect(read(look, { ...version, mediaKey: 'other.png' }).versionDraft).toBeUndefined()
  expect(read(look, { ...version, prompt: '改过的图片原文' }).versionDraft).toBeUndefined()
  expect(initialGenerationText(session, doc(), [look.id], { ...version, fromAssetCard: true }).selection).toBe('project:default')
  const standalone = { ...doc(), library: { ...doc().library, assets: [{ ...look, dependencies: [] }] } }
  expect(initialGenerationText(session, standalone, [look.id], { ...version, fromAssetCard: true })).toMatchObject({
    selection: undefined, versionDraft: { prompt: '手改图片词' }, outfitNotes: { [look.id]: '高跟鞋改为平底鞋' },
  })
  expect(read(look).assetPromptDrafts[look.id]).toBe('手改资产词')
  expect(read({ ...look, prompt: '资产新词' }).assetPromptDrafts).toEqual({})
  for (const changed of [{ ...look, subjectId: 'role:OTHER' }, { ...look, archived: true }]) {
    expect(read(changed)).toMatchObject({ outfitNotes: {}, assetPromptDrafts: {}, versionDraft: undefined })
  }
})
