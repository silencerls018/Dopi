import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { dramaVideoAssetDirectory } from '../../../electron/shared/drama/videoAssetDirectory'
import { ensureCharacterBases } from '../../../electron/shared/drama/characterBases'
import { boardAssetStatus, matchesBoardSearch } from './assetBoardSearch'
import { graphAssetIndex } from './characterGraphAssets'
import { buildCharacterGroups } from './characterLooks'
import { buildDramaGenerationPlan } from './generation'
import { changeLibraryIdentity, identityCandidates, resolveLibraryIdentityReview } from './identityDocument'
import { IdentityReviewNotice, LibraryIdentityPanel } from './LibraryIdentityPanel'
import { LibrarySession, type LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'

function character(id: string, sceneId: string): DramaAsset {
  return {
    id, name: id, canonicalName: id, category: 'character', prompt: '已编辑 ' + id, sourcePrompt: '初始 ' + id,
    sourceName: id, subjectId: 'role:' + id, subject: id, isLead: false, variant: '', scope: sceneId, archived: false,
    dependencies: [], states: [], usages: [{ sceneId, sceneName: '车间', roleKey: id, roleName: id, fragment: '修车', fit: '', state: '' }],
  }
}

const image = (name: string) => ({ name, mediaKey: name, url: 'oxlyc-local://asset/p/' + name, projectId: 'p' })
function setup(ids = ['原卡']) {
  const original = character('原卡', '1-1')
  const other = character('另一人', '1-2')
  const pending = character('新卡', '2-1')
  pending.identityReview = { originalName: '剧本名', reason: '存在同名人物', candidateIds: ids }
  const doc: LibraryDocument = { version: 1, layout: {}, generation: {},
    library: { version: 1, title: '工厂', assets: [original, other, pending], scenes: [] } }
  return { original, other, pending, doc }
}

const notice = (doc: LibraryDocument) => renderToStaticMarkup(<IdentityReviewNotice doc={doc} open={() => {}} />)
const panel = (doc: LibraryDocument) => renderToStaticMarkup(
  <LibraryIdentityPanel doc={doc} session={new LibrarySession('p')} close={() => {}} />)

it('从资产列表直接核对新卡和同类原卡，只有明确确认后才可合并', () => {
  const { doc, pending } = setup()
  expect(boardAssetStatus(pending)).toBe('identity')
  expect(matchesBoardSearch(pending, undefined, '待核对')).toBe(true)
  expect(matchesBoardSearch(pending, undefined, '剧本名')).toBe(true)
  expect(notice(doc)).toContain('1 张新卡身份待核对')
  const html = panel(doc)
  expect(html).toContain('存在同名人物')
  expect(html).toContain('原卡 · 1-1')
  expect(html).toContain('保留为独立卡')
  expect(html).toMatch(/disabled=""[^>]*>合并到原卡/)
  expect(html).not.toContain('另一人 · 1-2')
})

it('多张候选不默认合并，可一次确认全部独立并保留每张卡', () => {
  const { doc, original, other, pending } = setup(['原卡', '另一人', '另一人', '新卡', '不存在'])
  expect(identityCandidates(doc, pending)).toEqual([original, other])
  expect(panel(doc)).toContain('选择要对照的原卡')
  expect(panel(doc)).not.toContain('合并到原卡')
  const saved = resolveLibraryIdentityReview(doc, pending.id)
  expect(saved.library.identityRules).toEqual([original, other].map(a => ({ kind: 'separate', sourceId: pending.id, targetId: a.id })))
  expect(saved.library.assets).toHaveLength(3)
  expect(saved.library.assets[2]).not.toHaveProperty('identityReview')
  expect(notice(saved)).toBe('')
  expect(dramaVideoAssetDirectory(saved, 'p').map(c => c.id)).toContain(pending.id)
  expect(buildDramaGenerationPlan(saved.library.assets, saved.generation).waves.flat()).toContain(pending.id)
})

it('已删除的原卡不能被合并或复活，无候选也可解除待核对', () => {
  const { doc, original, other, pending } = setup()
  original.archived = true
  original.userDeleted = true
  expect(panel(doc)).toContain('保留为独立卡')
  expect(panel(doc)).not.toContain('合并到原卡')
  expect(() => resolveLibraryIdentityReview(doc, pending.id, original.id)).toThrow('保留的卡已变化')
  expect(() => resolveLibraryIdentityReview(doc, pending.id, other.id)).toThrow('保留的卡已变化')
  expect(() => changeLibraryIdentity(doc, { kind: 'merge', sourceId: other.id, targetId: pending.id })).toThrow('请先核对')
  const saved = resolveLibraryIdentityReview(doc, pending.id)
  expect(saved.library.assets[0]).toMatchObject({ archived: true, userDeleted: true })
  expect(saved.library.identityRules).toBeUndefined()
  expect(notice(saved)).toBe('')
})

it('合并只沿用确认的原卡，保留原图、历史图、手改提示词和跨场记录', () => {
  const { doc, original, other, pending } = setup(['原卡', '另一人'])
  doc.library.cast = doc.library.assets.map(a => ({ key: a.id, name: a.name, type: '角色' }))
  doc.library.characterRelations = [
    { from: pending.id, to: other.id, sceneId: '2-1', label: '兄弟', quote: '这是我的弟弟。' },
    { from: original.id, to: pending.id, sceneId: '2-1', label: '重名', quote: '同一个人。' },
  ]
  const prop = { ...pending, id: '扳手', category: 'prop' as const, identityReview: undefined }
  doc.library.assets.push(prop)
  const selected = image('旧定稿')
  const another = image('新图')
  doc.generation[original.id] = { status: 'ready', selected, history: [selected] }
  doc.generation[pending.id] = { status: 'ready', selected: another, history: [another] }
  const saved = resolveLibraryIdentityReview(doc, pending.id, original.id)
  expect(saved.library.assets[0].prompt).toBe(original.prompt)
  expect(saved.library.assets[0].usages.map(u => u.sceneId)).toEqual(['1-1', '2-1'])
  expect(saved.library.assets[0].usages[1]).toMatchObject({ roleKey: original.id, roleName: original.name })
  expect(saved.library.assets[3].usages[0]).toMatchObject({ roleKey: original.id, roleName: original.name })
  expect(saved.library.cast?.map(r => r.key)).toEqual([original.id, other.id])
  expect(saved.library.characterRelations).toEqual([{ ...doc.library.characterRelations[0], from: original.id }])
  expect(saved.library.assets[1]).toEqual(other)
  expect(saved.library.assets[2]).toMatchObject({ archived: true, prompt: pending.prompt })
  expect(saved.library.assets[2]).not.toHaveProperty('identityReview')
  expect(saved.generation[original.id]).toMatchObject({ selected, history: [selected, another] })
  expect(saved.library.identityRules).toEqual([{ kind: 'merge', sourceId: pending.id, targetId: original.id }])
  expect(notice(saved)).toBe('')
  expect(() => resolveLibraryIdentityReview(saved, pending.id, other.id)).toThrow('待核对的卡已变化')
})

it('仅核对一个造型时，不会改掉同角色其他待核对卡的身份和关系', () => {
  const { doc, original, other, pending } = setup()
  const second = { ...pending, id: '另一套造型' }
  doc.library.assets.push(second)
  doc.library.characterRelations = [{ from: pending.id, to: other.id, sceneId: '2-1', label: '兄弟', quote: '这是我的弟弟。' }]
  const saved = resolveLibraryIdentityReview(doc, pending.id, original.id)
  expect(saved.library.assets[3]).toEqual(second)
  expect(saved.library.characterRelations).toEqual(doc.library.characterRelations)
  expect(buildCharacterGroups(saved, []).map(group => group.looks.length)).toEqual([1, 1, 1])
})

it('角色编号相同但新卡身份待核对，重开资产库时不自动挂底图，仍能合并', () => {
  const { doc, original, pending } = setup()
  pending.subjectId = original.subjectId
  pending.usages[0].roleKey = original.id
  doc.library = ensureCharacterBases(doc.library)
  expect(doc.library.assets[2].dependencies).toEqual([])
  expect(() => resolveLibraryIdentityReview(doc, pending.id, original.id)).not.toThrow()
})

it('未经核对的新卡不会进入批量出图或视频引用，也不会触发上游出图', () => {
  const { doc, pending, original, other } = setup()
  pending.dependencies = [{ sourceId: original.id, sourceName: original.name, editPrompt: '换衣' }]
  const onlyPending = buildDramaGenerationPlan(doc.library.assets, {}, { assetIds: [pending.id] })
  expect(onlyPending.waves).toEqual([])
  expect(onlyPending.blocked).toMatchObject([{ id: pending.id, reason: expect.stringContaining('核对') }])
  const plan = buildDramaGenerationPlan(doc.library.assets, {})
  expect(plan.waves.flat()).toEqual([original.id, other.id])
  expect(dramaVideoAssetDirectory(doc, 'p').map(c => c.id)).toEqual([original.id, other.id])
})

it('待核对卡已有图片时仍不可作为底图或生成三视图，其他卡正常制作', () => {
  const { doc, pending, original, other } = setup()
  const selected = image('手动上传')
  doc.generation[pending.id] = { status: 'ready', selected, history: [selected] }
  other.dependencies = [{ sourceId: pending.id, sourceName: pending.name, editPrompt: '换装' }]
  const plan = buildDramaGenerationPlan(doc.library.assets, doc.generation)
  expect(plan.blocked).toMatchObject([{ id: other.id, reason: expect.stringContaining('核对参考卡') }])
  expect(plan.waves.flat()).toEqual([original.id])
  expect(dramaVideoAssetDirectory(doc, 'p').some(c => c.imageUrl === selected.url)).toBe(false)
  expect(graphAssetIndex(doc.library, undefined, new Map(), doc).get(pending.id)?.[0]).toMatchObject({ status: 'identity', hasFinal: false })
  const turnaround = { assetId: pending.id, sourceMediaKey: selected.mediaKey, prompt: '三视图' }
  expect(buildDramaGenerationPlan(doc.library.assets, doc.generation, { turnaround }).waves).toEqual([])
})
