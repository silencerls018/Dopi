import { describe, expect, it } from 'vitest'
import { assetWritingInput, prepareAssetPrompt } from '../../../electron/shared/drama/assetWriting'
import { characterLookDraft, lookRequirement } from '../../../electron/shared/drama/characterLook'
import { wardrobePromptIssue } from '../../../electron/shared/drama/wardrobeContext'
import { directDramaImageWriting, planDramaPromptWriting } from './generationReferences'
import { buildDramaGenerationPlan } from './generation'
import type { DramaAsset } from './model'

const use = { sceneId: '2-1', sceneName: '室内', fragment: '', roleName: '林岚', roleKey: 'L', state: '无', fit: '剧本未交代' }
const base: DramaAsset = { id: 'base', category: 'character', canonicalName: '林岚', name: '林岚', sourceName: '林岚',
  subject: '林岚', subjectId: 'role:L', prompt: '', sourcePrompt: '', archived: false, usages: [use], variant: '',
  states: [], dependencies: [], scope: '2-1', isLead: true }
const other: DramaAsset = { ...base, id: 'owner', subject: '伊森·科尔', subjectId: 'role:E', usages: [
  { ...use, roleName: '伊森·科尔', roleKey: 'E', fit: '赤膊，穿工装裤。' }] }
const shirt: DramaAsset = { ...base, id: 'shirt', variant: '男士工装衬衫',
  dependencies: [{ sourceId: 'base', sourceName: '林岚', editKind: 'wardrobe', editPrompt: '' }],
  usages: [{ ...use, fit: '在原有衣着外披上伊森的工装衬衫。', state: '有｜披上伊森的工装衬衫。' }] }
const leaving: DramaAsset = { ...shirt, id: 'leave', variant: '外出服与高跟鞋',
  usages: [{ ...use, fit: '换回来时的衣服，穿高跟鞋。外衣款式剧本未交代。', state: '有｜换回自己的外衣，穿上高跟鞋。' }] }
const assets = [base, other, shirt, leaving]
const profile = { mode: 'external' as const, source: 'my-skill', fingerprint: '1' }

describe('将剧本中的服装指代整理成画面要求', () => {
  it('预填、写词材料、直接生成及自定义 Skill 回传都使用可见衣物，保留拆解依据', () => {
    const before = structuredClone(assets)
    const direct = directDramaImageWriting(shirt, undefined, undefined, assets)
    const expected = '在图1人物现有衣着外披上一件男士工装衬衫。'
    expect(direct.prompt).toContain(expected)
    expect(direct.prompt).not.toMatch(/伊森|工装裤|白色/u)
    const card = assetWritingInput(shirt, undefined, undefined, undefined, assets)
    expect(card.breakdownLook).toBe(direct.prompt)
    expect(card.references[0].editPrompt).toBe(direct.prompt)
    const raw = shirt.usages[0].fit
    expect(prepareAssetPrompt({ asset: shirt, prompt: raw, editPrompt: raw }, profile, true, assets))
      .toMatchObject({ prompt: expected, editPrompt: expected })
    expect(assets).toEqual(before)
  })

  it('保留高跟鞋，缺失信息不进入生图文本，不因底图就绪而猜服装', () => {
    const { text, issue } = lookRequirement(leaving, assets)
    expect(text).toContain('穿高跟鞋')
    expect(text).not.toMatch(/来时|换回|未交代|待补|伊森/u)
    expect(issue).toContain('服装参考图')
    const card = assetWritingInput(leaving, undefined, undefined, undefined, assets)
    expect(card.wardrobeIssue).toBe(issue)
    expect(card.references[0].editPrompt).toBe(text)
    expect(lookRequirement(leaving, assets, text + '穿米色连衣裙。').issue).toBeUndefined()
    expect(lookRequirement(leaving, assets, '把这个人物的帽子摘了').issue).toBeUndefined()
    expect(lookRequirement(leaving, assets, ' ').issue).toBe(issue)
    expect(() => prepareAssetPrompt({ asset: leaving, prompt: '换回来时的衣服' }, profile, true, assets)).toThrow('服装参考图')
  })

  it('明确是同一人到达时的穿着才可还原，多件冲突、其他身份、归档及未来造型不作依据', () => {
    const past = { ...base, usages: [{ ...use, sceneId: '1-1', fit: '来时穿白色亚麻长裙。' }] }
    const different = { ...past, id: 'dark', usages: [{ ...use, sceneId: '1-2', fit: '进门时穿黑色连衣裙。' }] }
    const resolved = lookRequirement(leaving, [past, leaving])
    expect(resolved.issue).toBeUndefined()
    expect(resolved.text).toContain('换上白色亚麻长裙，穿高跟鞋')
    for (const context of [[past, different], [{ ...past, archived: true }], [{ ...past, subjectId: 'role:E' }],
      [{ ...past, identityReview: { originalName: '', candidateIds: [], reason: '' } }],
      [{ ...base, usages: [{ ...use, sceneId: '1-1', fit: '白色亚麻长裙。' }] }],
      [{ ...base, usages: [{ ...use, sceneId: '10-1', fit: '来时穿白色亚麻长裙。' }] }]]) {
      expect(lookRequirement(leaving, context).issue).toContain('服装参考图')
    }
  })

  it('不因同一句中有未交代的信息丢失鞋子，也不把句号当作补充衣物', () => {
    const partial = { ...leaving, usages: [{ ...use, fit: '外衣未交代，穿高跟鞋。' }] }
    const { text, issue } = lookRequirement(partial, assets)
    expect(text).toContain('穿高跟鞋')
    expect(issue).toContain('服装参考图')
    expect(lookRequirement(partial, assets, '，').issue).toBe(issue)
    expect(lookRequirement(partial, assets, text + '，').issue).toBe(issue)
    expect(lookRequirement(partial, assets, '换上，穿高跟鞋。').issue).toBe(issue)
    expect(lookRequirement({ ...partial, prompt: text + '，', sourcePrompt: text + '，' }, assets).issue).toBe(issue)
    // Explicitly deleting the missing-clothes slot is a choice to keep only the shoes.
    expect(lookRequirement(partial, assets, text)).toMatchObject({ text, issue: undefined })
    expect(assetWritingInput(partial, undefined, { [partial.id]: text }, undefined, assets).wardrobeIssue).toBeUndefined()
    expect(lookRequirement(partial, assets, text + '换上「请补充服装」。').issue).toBeTruthy()
    expect(lookRequirement(partial, assets, undefined, true).text).toBe('穿高跟鞋。')
    const written = { ...partial, prompt: '穿高跟鞋。', sourcePrompt: '穿高跟鞋。' }
    expect(lookRequirement(written, assets).issue).toBeTruthy()
    expect(lookRequirement(written, assets).text).toBe('穿高跟鞋。')
    expect(lookRequirement(written, assets, undefined, true).text).toBe('穿高跟鞋。')
    expect(lookRequirement({ ...written, prompt: '白衬衫，深蓝长裙，穿高跟鞋。' }, assets).issue).toBeUndefined()
  })

  it('用具体衣物替代代词，只在出借人、款式和时点都明确时补充细节', () => {
    const owner = { ...other, usages: [{ ...other.usages[0], fit: '穿蓝色男士工装衬衫，工装裤。' }] }
    expect(lookRequirement(shirt, [shirt, owner]).text).toContain('一件蓝色男士工装衬衫')
    const ambiguous = { ...owner, id: 'other', subjectId: 'second' }
    expect(lookRequirement(shirt, [shirt, owner, ambiguous]).text).not.toContain('蓝色')
    const pronoun = { ...shirt, usages: [{ ...use, fit: '披上他的工装衬衫。' }] }
    expect(lookRequirement(pronoun, assets).text).toContain('披上男士工装衬衫')
  })

  it('批量跳过待补资产和不再需要的底图，其他项正常排队', () => {
    const plan = buildDramaGenerationPlan(assets, {}, { assetIds: ['leave', 'owner'], writeMissingPrompts: true })
    expect(plan.waves).toEqual([['owner']])
    expect(plan.blocked).toEqual([{ id: 'leave', reason: expect.stringContaining('服装参考图') }])
    const ready = buildDramaGenerationPlan(assets, {}, { assetIds: ['leave'], writeMissingPrompts: true, outfitNotes: { leave: '白色礼服，穿高跟鞋' } })
    expect(ready.waves).toEqual([['base'], ['leave']])
  })

  it('用第二张图补齐外衣，保留独立的鞋子要求，并尊重手动清空', () => {
    const clothing = { sourceName: '衣服', sourceId: null, image: { mediaKey: 'shirt', name: '衣服', url: 'local://shirt', projectId: 'p' } }
    const { notes } = planDramaPromptWriting([leaving], ['leave'], {}, {}, undefined, true, { leave: clothing }, assets)
    expect(notes.leave).toBe('穿高跟鞋。')
    const input = assetWritingInput(leaving, {}, notes, { leave: clothing }, assets)
    expect(input.wardrobeIssue).toBeUndefined()
    expect(input.requestedOutfit).toBe(notes.leave)
    expect(directDramaImageWriting(leaving, notes.leave, clothing, assets).prompt).toMatch(/图2.*\n穿高跟鞋/u)
    expect(directDramaImageWriting(leaving, '', clothing, assets).prompt).not.toContain('高跟鞋')
  })

  it('换装时旧卡和编辑指令不再决定衣服，手填的多语言补充在预览、重开、发送时一致', () => {
    const old = 'She wears a porcelain-white overcoat with a silk lining and a very high collar.\n以白色大衣为主，黑色短发，头发紧贴耳后，始终保持发型不变。'
    const asset = { ...leaving, prompt: old, sourcePrompt: old,
      dependencies: [{ ...leaving.dependencies[0], editPrompt: old }] }
    const photo = { sourceName: '红裙', sourceId: null, image: { mediaKey: 'red', name: '衣服', url: 'local://red', projectId: 'p' } }
    const input = assetWritingInput(asset, {}, {}, { [asset.id]: photo }, assets)
    expect(input.currentPrompt).toBe('')
    expect(JSON.stringify(input.references)).not.toContain('overcoat')
    const direct = directDramaImageWriting(asset, undefined, photo, assets, old)
    expect(direct.prompt).toContain('穿高跟鞋')
    expect(direct.prompt).not.toMatch(/overcoat|短发/u)
    const note = '保留帽子和鞋子，画面左侧的人物不要换装，只更换靠右的人物衣服。\nKeep the exact stitching around the collar of the dress with small buttons down the front.'
    const body = directDramaImageWriting(asset, note, photo, assets)
    expect(body.prompt).toContain('图2')
    expect(body.prompt.endsWith(note)).toBe(true)
    expect(body.verbatimPromptFields).toBe(true)
  })

  it('显式编辑词也要按角色解析，并保留明确的画内文字与用户改色', () => {
    const explicit = { ...shirt, dependencies: [{ ...shirt.dependencies[0], editPrompt: '披上伊森·科尔的工装衬衫' }] }
    expect(characterLookDraft(explicit, assets)?.prompt).toMatch(/保留图1人物的长相.*披上一件男士工装衬衫$/u)
    for (const text of ['白色的男士工装衬衫，左胸印着“伊森的衣服”', '沿用图1中的服装，把帽子摘了', '穿一套衣服，黑色西装。',
      "Men's work shirt, white cotton.", '保留图1角色原来的衣服，换上运动鞋。']) {
      expect(wardrobePromptIssue(shirt, text, assets), text).toBeUndefined()
    }
    for (const text of ['换回原来的衣服', '换上伊森的工装衬衫', 'wear Ethan’s work shirt', 'Put her in the clothes she came in.']) {
      expect(wardrobePromptIssue(shirt, text, assets), text).toBeTruthy()
    }
  })
})
