import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { CharacterReferenceStage, type BatchReferenceProps } from './BatchAssetReferences'
import { studioDirection, verbatimDirection } from './studioDirection'
import type { DramaAsset } from './model'
import type { LibraryDocument } from './librarySession'

const base: DramaAsset = {
  id: 'base', name: '林岚', category: 'character', canonicalName: '林岚', subject: '林岚', subjectId: 'lin',
  prompt: '', sourcePrompt: '', sourceName: '', variant: '', scope: '', isLead: true, archived: false,
  usages: [], states: [], dependencies: [],
}
const look = { ...base, id: 'look', name: '林岚 · 雨衣', dependencies: [{ sourceId: 'coat', sourceName: '林岚 · 大衣', editPrompt: '换上雨衣' }] }
const coat = { ...base, id: 'coat', name: '林岚 · 大衣' }
const image = { projectId: 'p', url: 'local://portrait', name: 'portrait', mediaKey: 'portrait' }
const doc: LibraryDocument = {
  version: 1, layout: {}, library: { version: 1, title: '雨天', assets: [base, coat, look], scenes: [] },
  generation: { base: { status: 'ready', selected: image, history: [image] } },
}
const props: BatchReferenceProps = {
  projectId: 'p', doc, overrides: {}, assetIds: ['look'], disabled: false, allowOutfitNotes: true,
  outfitNotes: {}, outfitReferences: {}, onChange: vi.fn(), onImportingChange: vi.fn(), onAssetPromptChange: vi.fn(),
  onOutfitReferenceChange: vi.fn(), onOutfitNoteChange: vi.fn(),
}
function stage(extra: Partial<BatchReferenceProps & { review: boolean; asset: DramaAsset }> = {}) {
  return renderToStaticMarkup(<CharacterReferenceStage {...props} asset={look} linkedCount={2} review={false} outfitHost={null} {...extra} />)
}

it('只预览同角色定稿，不自动替换关联原型', () => {
  const html = stage()
  expect(html).toContain('同角色定稿')
  expect(html).toContain('点击图片设为本次底图，可跳过 2 项关联造型')
  expect(html).toContain('用作原型 · 林岚')
  expect(html).not.toContain('用作本次底图')
  expect(html).not.toContain('当前原型图')
  expect(props.onChange).not.toHaveBeenCalled()
})

it('一句话改图只提交已选底图和原文，不能把推荐图或未就绪的关联图作为输入', () => {
  const text = '把这个人物的帽子摘了，保留背后的 No. 3 标牌。'
  expect(studioDirection(look, doc, 'p', {}, text).issue).toContain('选用')
  expect(studioDirection(look, { ...doc, generation: {} }, 'p', {}, text).issue).toContain('就绪')
  const overrides = { look: { image, sourceId: 'base', sourceName: '林岚' } }
  expect(studioDirection(look, doc, 'p', overrides, text)).toMatchObject({ text, issue: '', manual: true })
  expect(studioDirection(look, doc, 'p', overrides, '  ').issue).toContain('输入')
  expect(verbatimDirection(text)).toMatchObject({ prompt: text, verbatimPromptFields: true, profile: { mode: 'asset' } })
})

it('本角色已有定稿时允许粘贴文字重画，推荐图不成为必选底图', () => {
  const text = '冬天的街道上，一个身穿深色大衣的人。'
  expect(studioDirection(base, doc, 'p', {}, text)).toMatchObject({ text, suggestion: true, manual: true, issue: '' })
  expect(studioDirection(base, doc, 'p', {}, '  ').issue).toContain('输入')
  expect(stage({ asset: base, linkedCount: 0 })).toContain('当前按文字生图')
})

it('改图草稿在重新选用临时底图前可编辑，不能直接发成文生图', () => {
  const text = '摘掉帽子'
  expect(studioDirection(base, doc, 'p', {}, text, true)).toMatchObject({ reselectBase: true, text, issue: '请重新选用底图' })
  const overrides = { [base.id]: { image, sourceId: null, sourceName: '本地图片' } }
  expect(studioDirection(base, doc, 'p', overrides, text, true)).toMatchObject({ reselectBase: false, text, issue: '' })
})

it('没有底图时允许文生图，其他项目的同角色图片不能拦截或混入', () => {
  const text = '穿着深色大衣的短发女孩'
  const result = studioDirection(coat, doc, 'another', {}, text)
  expect(result).toMatchObject({ text, manual: true, issue: '' })
  expect(result.hint).toContain('按文字生成新图')
  expect(studioDirection(coat, doc, 'another', {}, undefined).issue).toContain('输入')
})

it('多张关联图不会承诺跳过关联造型', () => {
  const asset = { ...look, dependencies: [...look.dependencies, { sourceId: null, sourceName: '图案', editPrompt: '' }] }
  expect(stage({ asset })).not.toContain('跳过')
})

it('本次选用可以恢复，确认时仅展示实际使用的底图', () => {
  const overrides = { look: { image, sourceId: 'base', sourceName: '林岚' } }
  const html = stage({ overrides })
  expect(html).toContain('当前原型图 · 林岚')
  expect(html).toContain('恢复关联底图')
  expect(html).not.toContain('未选用')
  const review = stage({ overrides, review: true })
  expect(review).toContain('参考预览 · 林岚')
  expect(review).not.toContain('恢复关联底图')
  expect(review).not.toContain('上传底图')
  expect(stage({ review: true })).not.toContain(image.url)
})

it('不推荐未确认身份或其他项目的图片', () => {
  const unsure = { ...base, identityReview: { candidateIds: ['look'], originalName: '林岚', reason: '同名' } }
  const fromElsewhere = { ...doc, generation: { base: { ...doc.generation.base, selected: { ...image, projectId: 'other' } } } }
  for (const source of [fromElsewhere, { ...doc, library: { ...doc.library, assets: [unsure, coat, look] } }]) {
    const html = stage({ doc: source })
    expect(html).not.toContain(image.url)
    expect(html).toContain('待原型定稿')
    expect(html).toContain('上传或拖入底图')
  }
})

it('恢复原任务时只回放提交过的参考图', () => {
  const generation: LibraryDocument['generation'] = { ...doc.generation,
    look: { runId: 'run', status: 'recoverable', history: [], runReferences: ['local://original'] } }
  const html = stage({ doc: { ...doc, generation } })
  expect(html).toContain('local://original')
  expect(html).not.toContain(image.url)
  expect(html).not.toContain('上传底图')
  expect(html).not.toContain('项目定稿')
})
