import { expect, it } from 'vitest'
import { assetWritingInput } from './assetWriting'
import { importDramaMasterTable } from './model'
import { mergeBreakdownUnit } from './originalBreakdownMerge'
import { cinematicPalettePack } from './palette'
import { addManualAsset } from './sceneSupplements'
import { extractVisualProfile, importedVisualProfile, updateVisualAnalysis } from './visualAnalysis'
import { mergeVisualProfile, readVisualProfile, visualPrompt, type DramaVisualProfile } from './visualProfile'
import { dramaAssetImagePrompt, withWardrobeIdentity } from './wardrobeEdit'

const raw = {
  roles: [{ key: 'A', name: '夏南', faction: '一队', identity_features: '圆眼', age_stage: '成年' }],
  assets: { 人物资产: [['夏南幼年', '01', '幼年'], ['夏南成年', '01', '成年'], ['夏南雨衣', '01', '穿黄色雨衣']],
    场景资产: [['车站', '01', '车站内部']], 道具资产: [] },
  asset_versions: { 人物资产: { 夏南幼年: { age_stage: '幼年', identity_features: '圆眼，缺门牙' } } },
  look_edits: { 夏南雨衣: { source_asset: '夏南成年', edit_kind: 'wardrobe', edit_prompt: '给图1的人物换上黄色雨衣。' } },
  scene_index: [{ sc: '01', scname: '车站', scenes: ['车站'] }],
  rows: ['夏南幼年', '夏南成年', '夏南雨衣'].map(asset =>
    ({ sc: '01', scname: '车站', asset, role_key: 'A', fit: asset, state: '无', scenes: [], props: [] })),
  source_check: { '01': [{ quote: '她在车站等车。' }] },
}

it('只根据本次剧本及可核对的模型摘句生成设定，不从例子和闪回推断', () => {
  const text = '时代背景：近未来\n美术风格：剪纸\n她在车站等车。\n闪回：唐朝长安城。\n请不要采用水彩画。'
  const profile = extractVisualProfile(text, {
    era: { value: '近未来', en: 'Near future', source: 'fact', quote: '时代背景：近未来', locked: true },
    genre: { value: '科幻', source: 'fact', quote: '时代背景：近未来' },
    world: { value: '城邦', source: 'inference', quote: '另一个项目中的一句话' },
    camera: { value: '长焦', source: 'manual', quote: '她在车站等车。' },
    art: { value: '写实', source: 'inference', quote: '她在车站等车。' },
  })
  expect(profile.fields).toEqual({
    era: { value: '近未来', en: 'Near future', source: 'fact', quote: '时代背景：近未来' },
    genre: { value: '科幻', source: 'inference', quote: '时代背景：近未来' },
    art: { value: '剪纸', source: 'fact', quote: '美术风格：剪纸' },
  })
  expect(extractVisualProfile('闪回：唐朝长安城。\n请不要采用水彩画。\n她在车站等车。')).toEqual({})
  expect(extractVisualProfile('急诊科的走廊很安静。').fields?.genre).toMatchObject({ source: 'inference', quote: '急诊科的走廊很安静' })
  expect(extractVisualProfile('**Art direction:** Hand-drawn\nGenre: Drama').fields).toMatchObject({
    art: { value: 'Hand-drawn', source: 'fact' }, genre: { value: 'Drama', source: 'fact' },
  })
})

it('原生与助手共用分段导入，实际剧本文字和模型证据进入资产库', () => {
  const delta = { ...raw, meta: { visual_profile: {
    genre: { value: '公路片', source: 'inference', quote: '她在车站等车。', paletteId: '14' },
    avoid: { value: '汽车', source: 'fact', quote: '不存在的依据' },
  } } }
  const result = mergeBreakdownUnit(null, delta, '时代：当代\n她在车站等车。', { mode: 'builtin', source: '内置', fingerprint: '' }, false, true)
  const library = importDramaMasterTable(result.raw)
  expect(library.visualProfile?.fields).toMatchObject({ era: { value: '当代' }, genre: { source: 'inference' } })
  expect(library.visualProfile?.fields?.avoid).toBeUndefined()
  expect(mergeVisualProfile(library.visualProfile, undefined).autoPalette).toMatchObject({ origin: 'agent', choice: { id: '14' } })
  expect(importDramaMasterTable(raw).visualProfile).toBeUndefined()
})

it('锁定字段、手改字段和本项覆盖在再次拆解后保留，主动提取才替换未锁定的手改值', () => {
  const library = importDramaMasterTable(raw)
  const prior: DramaVisualProfile = { fields: {
    era: { value: '上世纪', source: 'manual', locked: true },
    genre: { value: '家庭片', source: 'manual' },
    camera: { value: '长焦', source: 'fact', quote: '摄影：长焦' },
  } }
  library.visualProfile = prior
  library.assets[0].visualProfile = { fields: { camera: { value: '近景', source: 'manual' } } }
  const result = extractVisualProfile('时代：未来\n题材：科幻\n美术风格：木刻')
  const reloaded = importDramaMasterTable({ ...raw, meta: { visual_profile: result.fields } }, library)
  expect(reloaded.visualProfile?.fields).toEqual({ ...prior.fields, art: result.fields?.art })
  expect(reloaded.assets[0].visualProfile).toEqual(library.assets[0].visualProfile)
  const updated = updateVisualAnalysis(prior, result, 'user')
  expect(updated?.fields).toEqual({ ...prior.fields, art: result.fields?.art, genre: result.fields?.genre })
  expect(prior.fields?.genre?.value).toBe('家庭片')
})

it('人物、场景按类别接收合并后的写词上下文，单项可跟随、改写或清空配色', () => {
  const library = importDramaMasterTable(raw)
  const palette = cinematicPalettePack.rows[0]
  const profile = readVisualProfile({ palette, fields: {
    wardrobe: { value: '棉布', source: 'manual' }, architecture: { value: '砖墙', source: 'manual' },
    genre: { value: '家庭片', source: 'manual' }, bad: { value: '未知', source: 'manual' },
  } })!
  const person = { ...library.assets[0], visualProfile: readVisualProfile({ noPalette: true, fields: {
    genre: { value: '', source: 'manual' }, art: { value: '剪纸', en: 'Paper cut', source: 'manual' },
  } }) }
  const scene = library.assets.find(a => a.category === 'scene')!
  expect(visualPrompt(mergeVisualProfile(profile, person.visualProfile), person)).toBe('Paper cut. 棉布。')
  expect(visualPrompt(profile, scene)).toContain('家庭片。 砖墙。')
  expect(visualPrompt(profile, scene)).toContain(palette.colors[0].name)
  expect(assetWritingInput(person, undefined, undefined, undefined, library.assets, profile).visualDesign)
    .toEqual({ 美术风格: { value: '剪纸', en: 'Paper cut', source: 'manual' }, 服装材质: { value: '棉布', source: 'manual' } })
  expect(importedVisualProfile({ art: { value: '测试', source: 'manual' }, genre: { value: '测试', source: 'fact' } })).toBeUndefined()
})

it('相同角色的不同年龄阶段各有底图，新增换装和状态沿用同阶段原型与辨识特征', () => {
  const library = importDramaMasterTable(raw)
  const [child, adult, coat] = library.assets
  expect(library.cast?.[0]).toMatchObject({ name: '夏南', faction: '一队', ageStage: '成年', identityFeatures: '圆眼' })
  expect(child).toMatchObject({ ageStage: '幼年', identityFeatures: '圆眼，缺门牙', dependencies: [] })
  expect(adult).toMatchObject({ ageStage: '成年', identityFeatures: '圆眼', dependencies: [] })
  expect(coat.dependencies[0].sourceId).toBe(adult.id)
  const edit = dramaAssetImagePrompt(coat)
  expect(edit).toMatch(/保留图1人物的长相.*换上黄色雨衣/)
  expect(withWardrobeIdentity(edit)).toBe(edit)
  expect(dramaAssetImagePrompt({ ...coat, prompt: '外套换成蓝色。' })).toBe('外套换成蓝色。')
  expect(dramaAssetImagePrompt({ ...coat, importedWritingProfile: { mode: 'external', source: '自定义', fingerprint: '' } }))
    .toBe(coat.dependencies[0].editPrompt)
  for (const lookKind of ['outfit', 'state'] as const) {
    const look = addManualAsset(library, { name: '夏南幼年雪地', category: 'character', lookKind, variant: '雪地', lookOfId: child.id }, [], '')
    expect(look.library.assets.find(a => a.id === look.assetId)).toMatchObject({
      ageStage: '幼年', identityFeatures: '圆眼，缺门牙', dependencies: [{ sourceId: child.id }],
    })
  }
})
