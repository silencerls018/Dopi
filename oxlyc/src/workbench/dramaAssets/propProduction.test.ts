import { expect, it } from 'vitest'
import { importDramaMasterTable } from './model'
import { annotateModelProps, decideProp, isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { addIdentityRule, identityUsageKey } from '../../../electron/shared/drama/identity'
import { buildDramaGenerationPlan } from './generation'
import { directDramaImageWriting } from './generationReferences'
import { basicPortraitPrompt, applyGeneratedLooks, ensureCharacterBases } from '../../../electron/shared/drama/characterBases'
import { dramaAssetImagePrompt, referenceChange } from '../../../electron/shared/drama/wardrobeEdit'

const raw = {
  roles: [{ key: 'role-A', name: '阿云' }, { key: 'role-B', name: '阿云' }],
  assets: { 场景资产: [['车厢', '01', '车厢内部']], 道具资产: [['遗书', '01', '纸张上的字'], ['水杯', '01', '灰色水杯']],
    人物资产: [['乘客', '01', '单人，黑眼睛，穿灰大衣'], ['雨中', '02', '又一次整段描写脸型与五官'], ['同名售票员', '02', '圆脸，短发']] },
  asset_versions: { 道具资产: { 遗书: { production: { status: 'independent', reason: '单次特写要清楚读出遗书内容' } } } },
  scene_index: [{ sc: '01', scname: '车厢', props: ['遗书', '水杯'], scenes: ['车厢'] }, { sc: '02', scname: '站外' }],
  rows: [['01', '车厢', 'role-A', '乘客', '灰大衣', '无'], ['02', '站外', 'role-A', '雨中', '雨衣', '有｜左颊淤青'],
    ['02', '站外', 'role-B', '同名售票员', '制服', '无']].map(([sc,scname,role_key,asset,fit,state]) =>
      ({ sc, scname, role_key, asset, fit, state, scenes: [], props: [] })),
  source_check: { '01': [{ quote: '她打开遗书，旁边放着水杯。', props: ['水杯', '遗书'] }] },
}

it('schedules a single-use clue, holds ambiguous props, and replays the human choice across analyses', () => {
  const draft = annotateModelProps(raw)
  const library = importDramaMasterTable(draft)
  const prop = library.assets.find(a => a.canonicalName === '水杯')!
  const clue = library.assets.find(a => a.canonicalName === '遗书')!
  const host = library.assets.find(a => a.category === 'scene')!
  expect(prop.propProduction?.status).toBe('review')
  expect(prop.usages[0].quote).toContain('水杯')
  const plan = buildDramaGenerationPlan(library.assets, {}, { assetIds: [clue.id, prop.id] })
  expect(plan.waves.flat()).toEqual([clue.id])
  const integrated = decideProp(library, prop.id, 'integrated', host.id)
  const reimported = importDramaMasterTable(raw, integrated)
  expect(isProductionAsset(reimported.assets.find(a => a.id === prop.id)!)).toBe(false)
  expect(directDramaImageWriting(host, undefined, undefined, reimported.assets).prompt).toContain('水杯')
  const accepted = decideProp(reimported, prop.id, 'independent')
  expect(buildDramaGenerationPlan(accepted.assets, {}, { assetIds: [prop.id] }).waves.flat()).toEqual([prop.id])
  expect(directDramaImageWriting(host, undefined, undefined, accepted.assets).prompt).not.toContain('水杯')
  expect(isProductionAsset(importDramaMasterTable(raw).assets.find(a => a.canonicalName === '水杯')!)).toBe(true)
})

it('keeps an externally authored portrait separate from the reference edit on import, refresh and reload', () => {
  const writer = { mode: 'external', source: '用户模板', fingerprint: 'a'.repeat(64) }
  const prompt = 'Portrait of a commuter in the rain with a bruise on her left cheek.'
  const editPrompt = 'Add a bruise to the left cheek in image 1.'
  const input = { ...raw, meta: { asset_prompt_profiles: { 人物资产: { 雨中: writer } } },
    assets: { ...raw.assets, 人物资产: raw.assets.人物资产.map(row => row[0] === '雨中' ? [row[0], row[1], prompt] : row) },
    look_edits: { 雨中: { source_asset: '乘客', edit_prompt: editPrompt } } }
  const imported = importDramaMasterTable(input)
  const generated = applyGeneratedLooks(input, imported, null, false)
  const reload = ensureCharacterBases(importDramaMasterTable(generated, imported))
  const look = reload.assets.find(a => a.canonicalName === '雨中')!
  expect(look).toMatchObject({ prompt, sourcePrompt: prompt, importedWritingProfile: writer, dependencies: [{ editPrompt }] })
  expect(look.writingProfile).toBeUndefined()
  expect(dramaAssetImagePrompt(look)).toBe(editPrompt)
  expect(reload.assets.find(a => a.canonicalName === '乘客')?.importedWritingProfile).toBeUndefined()
  const builtin = importDramaMasterTable({ ...input, meta: {} }, reload)
  expect(builtin.assets.find(a => a.id === look.id)?.importedWritingProfile).toBeUndefined()
})

it('links an unlinked state to its own role and gives the picture model only the changed costume and injury', () => {
  const library = importDramaMasterTable(raw)
  const looks = library.assets.filter(a => a.category === 'character')
  expect(looks.map(a => a.dependencies[0]?.sourceId)).toEqual([undefined, looks[0].id, undefined])
  const split = addIdentityRule(library, { kind: 'split', sourceId: looks[0].id, targetId: 'different-coat', name: '借来的外套',
    editPrompt: '给图1换上蓝色外套。', uses: [identityUsageKey(looks[0].usages[0])] })
  expect(split.assets.find(a => a.id === 'different-coat')?.prompt).toBe('给图1换上蓝色外套。')
  const empty = { ...raw, assets: { ...raw.assets, 人物资产: raw.assets.人物资产.map(([name, scope]) => [name, scope, '']) } }
  expect(importDramaMasterTable(empty, undefined, true).assets.filter(a => a.category === 'character').every(a => !a.prompt)).toBe(true)
  const staged = { ...raw, asset_versions: { ...raw.asset_versions, 人物资产: { 乘客: { identity_description: '黑眼睛，穿灰大衣' } } } }
  const updated = applyGeneratedLooks(staged, library, null, true)
  const cards = importDramaMasterTable(updated).assets.filter(a => a.category === 'character')
  expect(cards[0].prompt).toContain('纯灰色背景')
  expect(cards[0].prompt).toContain('单人，黑眼睛，穿灰大衣')
  expect(referenceChange('给图1换上蓝色制服，脸型方正，鼻梁高挺，左颊加一道淤青。')).toBe('给图1换上蓝色制服，左颊加一道淤青。')
  expect(dramaAssetImagePrompt(cards[1])).toContain('左颊淤青')
  expect(dramaAssetImagePrompt(cards[1])).not.toMatch(/五官|黑眼睛/)
  expect(basicPortraitPrompt('三视图，深棕色眼睛，外穿雨衣。')).toMatch(/单人定妆照.*纯灰色背景.*深棕色眼睛.*雨衣/)
  expect(basicPortraitPrompt('头部特写，她靠着车窗向外看。')).toContain('头部特写，她靠着车窗向外看。')
  expect(basicPortraitPrompt('三视图，深棕色眼睛，外穿雨衣。')).not.toContain('三视图')
  expect(basicPortraitPrompt(basicPortraitPrompt('') + '三视图，灰眼睛。')).toBe(basicPortraitPrompt('灰眼睛'))
  expect(importDramaMasterTable(applyGeneratedLooks(raw, library, null, false)).assets[0].prompt).toBe(looks[0].prompt)
})
