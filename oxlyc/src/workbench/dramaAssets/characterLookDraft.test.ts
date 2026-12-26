import { expect, it } from 'vitest'
import { assetWritingInput } from '../../../electron/shared/drama/assetWriting'
import { characterLookDraft } from '../../../electron/shared/drama/characterLook'
import { buildDramaGenerationPlan } from './generation'
import { directDramaImageWriting, planDramaPromptWriting } from './generationReferences'
import type { DramaAsset } from './model'

const use = { sceneId: '02', sceneName: '工场', fragment: '坐起', roleName: '程安', roleKey: 'A',
  fit: '赤膊，工装裤，赤脚。脊背浮现密集光纹。', state: '有｜脊背密集光纹显现，双眼闭合。', quote: '不要把台词拼入提示词' }
const base: DramaAsset = { id: 'base', category: 'character', canonicalName: '程安', name: '程安', sourceName: '程安',
  subjectId: 'role:A', subject: '程安', variant: '', scope: '01', isLead: true, prompt: '', sourcePrompt: '',
  dependencies: [], states: [], usages: [use], archived: false }
const look: DramaAsset = { ...base, id: 'look', name: '程安02', canonicalName: '程安（光纹）', variant: '光纹', scope: '02',
  dependencies: [{ sourceId: base.id, sourceName: base.name, editPrompt: '' }],
  usages: [use, { ...use, fit: '沿用工装裤，赤膊赤脚，背部光纹延续。', state: '无' }, use] }
const image = { projectId: 'p', name: '底图', mediaKey: 'id', url: 'oxlyc-local://media/id' }

it.each(['character', 'scene', 'prop'] as const)('passes a new %s description to the optional writer without treating it as a clothing change', category => {
  const asset = { ...base, category }
  const direction = '逆光，侧面构图，保留轮廓。'
  const input = assetWritingInput(asset, undefined, { base: direction })
  expect(input.requestedImage).toBe(direction)
  expect(input).not.toHaveProperty('requestedOutfit')
  expect(assetWritingInput(asset, undefined, { base: ' ' })).not.toHaveProperty('requestedImage')
})

it('derives one usable reference edit from older breakdown cards without populating Skill history or skipping the writer', () => {
  const before = structuredClone(look)
  const draft = characterLookDraft(look)!
  expect(draft.wardrobe).toBe(false)
  expect(draft.prompt).toContain('工装裤，赤脚。脊背浮现密集光纹。双眼闭合。')
  expect(draft.prompt.match(/光纹/gu)).toHaveLength(1)
  expect(draft.prompt).not.toMatch(/台词|有｜|只调整以下衣装/u)
  const data = assetWritingInput(look)
  expect(data).toMatchObject({ breakdownLook: draft.prompt, references: [{ editPrompt: draft.prompt }] })
  expect(data).not.toHaveProperty('requestedOutfit')
  expect(planDramaPromptWriting([look], [look.id], {}, {}, {}, false)).toEqual({ notes: {}, skillAssets: [look] })
  expect(directDramaImageWriting(look)).toMatchObject({ prompt: draft.prompt, profile: { source: '剧本拆解' } })
  const plan = buildDramaGenerationPlan([base, look], { base: { status: 'ready', selected: image, history: [image] } },
    { projectId: 'p', assetIds: [look.id] })
  expect(plan.waves).toEqual([['look']])
  expect(look).toEqual(before)
})

it('lets the current user edit or remove the suggestion and treats a replacement clothing photo separately', () => {
  const edited = '背部光纹减弱，睁开双眼。'
  const input = assetWritingInput(look, undefined, { look: edited })
  expect(input.requestedLook).toBe(edited)
  expect(input.breakdownLook).toBeUndefined()
  expect(input.references[0].editPrompt).toBe(edited)
  expect(directDramaImageWriting(look, edited).prompt).toBe(edited)
  expect(assetWritingInput(look, undefined, { look: '' }).breakdownLook).toBeUndefined()
  const outfit = { image, sourceName: '新服装', sourceId: null }
  expect(assetWritingInput(look, undefined, {}, { look: outfit }).breakdownLook).toBeUndefined()
  expect(directDramaImageWriting(look, undefined, outfit).prompt).not.toContain('工装裤')
})

it('respects authored changes and separates a wardrobe-only instruction from the character state', () => {
  const wardrobe: DramaAsset = { ...look, dependencies: [{ ...look.dependencies[0], editKind: 'wardrobe' }],
    usages: [{ ...use, fit: '换上外套。' }] }
  const draft = characterLookDraft(wardrobe)!
  expect(draft.wardrobe).toBe(true)
  expect(draft.prompt).toContain('换上外套')
  expect(draft.prompt).not.toContain('光纹')
  const later = { ...wardrobe, usages: [{ ...use, fit: '驾驶室内暂沿用3-2下车时的工装。' },
    { ...use, fit: '机械师工装，沾满机油的工装靴。' }] }
  expect(characterLookDraft(later)?.prompt).toContain('沾满机油的工装靴')
  expect(assetWritingInput(wardrobe, undefined, { look: '蓝色大衣' }).requestedOutfit).toBe('蓝色大衣')
  const explicit = { ...look, dependencies: [{ ...look.dependencies[0], editPrompt: '换上灰色夹克。' }] }
  expect(characterLookDraft(explicit)?.prompt).toMatch(/保留图1人物的长相.*换上灰色夹克。/)
  expect(characterLookDraft({ ...look, prompt: '使用手改原文' })).toBeUndefined()
  expect(directDramaImageWriting({ ...look, prompt: '使用手改原文' }).prompt).toBe('使用手改原文')
  expect(characterLookDraft(base)).toBeUndefined()
  expect(characterLookDraft({ ...look, identityReview: { reason: '', candidateIds: [], originalName: 'A' } })).toBeUndefined()
})

it('never turns an unknown outfit into an instruction or uses bare continuity placeholders', () => {
  const blank = { ...look, variant: '庄园造型', usages: [{ ...use, fit: '庄园登场服饰剧本未交代，暂按独立换装预留。', state: '无' }] }
  expect(characterLookDraft(blank)).toBeUndefined()
  expect(directDramaImageWriting(blank).prompt).toBe('')
  expect(characterLookDraft({ ...blank, variant: '', usages: [{ ...use, fit: '同上', state: '无明显变化' }] })).toBeUndefined()
})
