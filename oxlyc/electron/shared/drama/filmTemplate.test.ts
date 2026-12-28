import { expect, it } from 'vitest'
import { assetWritingInput, prepareAssetPrompt } from './assetWriting'
import { buildFilmPrompt, filmParts, withFilmAspect } from './filmTemplate'
import { importDramaMasterTable, type DramaAsset } from './model'
import { mergeBreakdownUnit, priorDirectory } from './originalBreakdownMerge'
import { builtInDramaPalettes } from './palette'
import { composeStudioText, setBackdrop, studioSubject } from './studioPrompt'
import { mergeVisualProfile } from './visualProfile'

const writer = { mode: 'builtin' as const, source: 'prompt-skill', fingerprint: '', promptSkillId: '' }
const template = (text: string) => ({ skill: '', label: '总表', structured: true, state: '', text })

function fixture() {
  const versions = (family: string, variant: string, label: string, scene: string, base?: string, change?: string) => ({
    family, variant, states: [{ label, scenes: [scene] }], ...(base && { source_asset: base, edit_prompt: change }),
  })
  return {
    meta: { title: '车站' },
    roles: [{ key: 'C', name: '林青', type: '主角' }],
    assets: {
      人物资产: [['林青（童年）', '01', 'A child in a tunic.'], ['林青（成年）', '02', 'An adult in brown linen.'],
        ['林青（冬装）', '03', '给图1换上厚毛皮外套。']],
      场景资产: [['车站（日）', '01、02', 'An iron station hall.'], ['车站（夜）', '03', 'Dim the station lights in image 1.']],
      道具资产: [['钟（完好）', '01、02', 'A bronze bell.'], ['钟（开裂）', '03', 'Crack the rim of the bell in image 1.']],
    },
    asset_versions: {
      人物资产: { '林青（童年）': { age_stage: '童年' }, '林青（成年）': { age_stage: '成年' }, '林青（冬装）': { age_stage: '成年' } },
      场景资产: { '车站（日）': versions('车站', '日', '晴天', '01'),
        '车站（夜）': versions('车站', '夜', '断电', '03', '车站（日）', 'Dim the station lights in image 1.') },
      道具资产: { '钟（完好）': { ...versions('钟', '完好', '刚铸造', '01'), production: { status: 'independent', reason: '右臂比照' } },
        '钟（开裂）': versions('钟', '开裂', '裂纹', '03', '钟（完好）', 'Crack the rim of the bell in image 1.') },
    },
    look_edits: { '林青（冬装）': { source_asset: '林青（成年）', edit_kind: 'wardrobe', changes: '给图1换上厚毛皮外套。' } },
    scene_index: ['01', '02', '03'].map(sc => ({ sc, scname: '车站' })),
    rows: ['林青（童年）', '林青（成年）', '林青（冬装）'].map((asset, i) => ({ asset, sc: '0' + (i + 1), scname: '车站',
      role_key: 'C', state: '无', fit: asset, scenes: [i === 2 ? '车站（夜）' : '车站（日）'], props: [i === 2 ? '钟（开裂）' : '钟（完好）'] })),
    source_check: { '01': [{ quote: '少年' }], '02': [{ quote: '成年' }], '03': [{ quote: '夜晚' }] },
  }
}
const [child, adult, coat, hall, night, bell, broken] = importDramaMasterTable(fixture()).assets
const write = (asset: DramaAsset, text: string) => prepareAssetPrompt({ asset, prompt: text }, writer, !!asset.dependencies.length).prompt

it('keeps age, garment, location and prop variants and their independent scene states through the full merge', () => {
  const data = fixture()
  const result = mergeBreakdownUnit(null, data, '少年 成年 夜晚', writer, false, true)
  const { assets } = importDramaMasterTable(result.raw)
  expect(assets.map(a => a.canonicalName)).toEqual(importDramaMasterTable(data).assets.map(a => a.canonicalName))
  for (const source of [child, adult, hall, bell]) {
    const card = assets.find(a => a.id === source.id)!
    expect(card.dependencies).toEqual([])
    expect(studioSubject(card.prompt)).toBe(source.prompt)
    expect(card.states).toEqual(source.states)
  }
  for (const [source, derived] of [[adult, coat], [hall, night], [bell, broken]]) {
    const card = assets.find(a => a.id === derived.id)!
    expect(card.subjectId).toBe(source.subjectId)
    expect(card.dependencies[0].sourceId).toBe(source.id)
    expect(card.states).toEqual(derived.states)
    expect(card.usages.map(u => u.sceneId)).toEqual(['03'])
    expect(composeStudioText(card, template(card.prompt), { palette: builtInDramaPalettes[0] })).toBe(card.prompt)
    expect(card.prompt).not.toMatch(/film still|--ar|Color palette:/)
  }
  data.look_edits['林青（冬装）'].source_asset = child.canonicalName
  expect(() => mergeBreakdownUnit(null, data, '少年 成年 夜晚', writer, false, true)).toThrow(/其他年龄阶段/)
})

it('carries age, sources and per-scene states into the next unit, preserving earlier prompts', () => {
  const first = fixture()
  const spec = first.asset_versions.道具资产['钟（开裂）']
  Object.assign(spec, { state_prompts: [{ label: '裂纹', prompt: 'A manual hairline crack.' }] })
  const { raw } = mergeBreakdownUnit(null, first, '少年 成年 夜晚', writer, false, true)
  const history = priorDirectory(raw).versionContext!
  expect(history.人物资产['林青（冬装）'].age_stage).toBe('成年')
  expect(history.场景资产['车站（夜）'].source_asset).toBe('车站（日）')
  expect(history.道具资产['钟（开裂）']).toEqual({ source_asset: '钟（完好）', states: [{ label: '裂纹', scenes: ['03'] }] })
  const later = { assets: { 人物资产: [], 场景资产: [], 道具资产: [] }, roles: [],
    scene_index: [{ sc: '04', scname: '车站' }], rows: [{ ...first.rows[2], sc: '04' }],
    asset_versions: { 道具资产: { '钟（开裂）': { states: [{ label: '积雪', scenes: ['04'] }],
      state_prompts: [{ label: '裂纹', prompt: 'Replacement.' }, { label: '积雪', prompt: 'Add snow on the rim.' }] } } },
    source_check: { '04': [{ quote: '雪' }] } }
  const merged = mergeBreakdownUnit(raw, later, '雪', writer, false, true)
  const next = importDramaMasterTable(merged.raw).assets.find(a => a.id === broken.id)!
  expect(next.dependencies[0].sourceId).toBe(bell.id)
  expect(next.states).toEqual([...broken.states, { label: '积雪', scenes: ['04'] }])
  expect(next.statePrompts?.map(p => p.prompt)).toEqual(['A manual hairline crack.', 'Add snow on the rim.'])
  expect(next.usages.map(u => u.sceneId)).toEqual(['03', '04'])
  expect(spec.states).toEqual(broken.states)
})

it('uses quoted subjects, category-specific direction, palette and photographic finish before the flags', () => {
  for (const [asset, framing, ratio] of [[adult, 'solid neutral gray background', '9:16'],
    [hall, '40° downward', '21:9'], [bell, 'right forearm', '16:9']] as const) {
    const prompt = write(asset, asset.prompt)
    expect(studioSubject(prompt)).toBe(asset.prompt)
    expect(prompt.indexOf(framing)).toBeGreaterThan(prompt.indexOf('"' + asset.prompt + '"'))
    expect(prompt.indexOf('Color palette:')).toBeGreaterThan(prompt.indexOf(framing))
    expect(prompt.indexOf('film grain')).toBeGreaterThan(prompt.indexOf('Color grading:'))
    expect(prompt.endsWith('--ar ' + ratio + ' --v 9')).toBe(true)
    expect(write(asset, prompt)).toBe(prompt)
    expect(withFilmAspect(prompt, '4:3')).toBe(prompt.replace('--ar ' + ratio, '--ar 4:3'))
  }
  expect(assetWritingInput(bell).productionReason).toBe('右臂比照')
  expect(write(bell, 'A locomotive with a copper steam boiler.')).toContain('human mannequin')
  expect(write(bell, 'A flat artwork, edge to edge.')).not.toContain('forearm')
  expect(write(adult, 'Five railway workers standing together.')).not.toContain('single-character')
  expect(studioSubject(write(adult, '单幅真人电影剧照，画面中只出现一次该角色。A man in a wool coat.'))).toBe('A man in a wool coat.')
  expect(studioSubject(write(adult, '三视图，深棕色眼睛，外穿雨衣。'))).toBe('深棕色眼睛。外穿雨衣')
  expect(withFilmAspect('custom --ar 2:3', '4:3')).toBe('custom --ar 2:3')
  expect(() => write(hall, 'film still. Drama. [your subject here]')).toThrow(/占位符/)
})

it('normalizes linked swatches, swaps their names and grading in place, and leaves the stop-motion style intact', () => {
  const colors = ['22241F', '484B43', '73766B', 'A5A79B', 'D1D2C7'].map(hex => 'https://x.com/hashtag/' + hex + '?src=hashtag_click')
  const text = 'Cinematic stop-motion movie still. Gothic dark fantasy. [A puppet in a blue coat]. The palette is ' +
    colors.join(' , ') + ' . Handcrafted puppet animation, deep charcoal shadows, dusty silver reflections, aged off-white highlights, soft lighting, fine film grain --v 9'
  const draft = write(adult, text)
  expect(draft).toContain('#22241F (Charcoal Black)')
  expect(studioSubject(draft)).toBe('A puppet in a blue coat')
  expect(draft).not.toMatch(/https:|live-action|photographic realism/)
  const next = composeStudioText(adult, template(draft), { palette: builtInDramaPalettes[0] })
  expect(next).not.toMatch(/#22241F|dusty silver reflections|aged off-white highlights/)
  expect(next.match(/Color palette:/g)).toHaveLength(1)
  expect(next).toMatch(/Color grading:.*Handcrafted puppet animation.*film grain.*--ar 9:16 --v 9/)
  const none = composeStudioText(adult, template(next), mergeVisualProfile({ palette: builtInDramaPalettes[0] }, { noPalette: true }))
  expect(none).not.toMatch(/Color palette|Color grading|#[0-9A-F]{6}/)
  expect(none).toContain('film grain')
  expect(composeStudioText(adult, { ...template(text), structured: false }, { palette: builtInDramaPalettes[0] })).toBe(text)
})

it('preserves explicit backgrounds and custom edits without restyling reference derivatives', () => {
  const draft = write(adult, 'An adult wearing a black shirt.')
  const white = setBackdrop(draft, 'white')
  expect(studioSubject(white)).toBe('An adult wearing a black shirt.')
  expect(white).toMatch(/Solid white background/)
  expect(white).not.toContain('gray background')
  expect(buildFilmPrompt(night, night.prompt)).toBe(night.prompt)
  expect(buildFilmPrompt(broken, broken.prompt)).toBe(broken.prompt)
  const edit = { ...broken, visualProfile: { palette: builtInDramaPalettes[1] } }
  const recolored = composeStudioText(edit, template(broken.prompt), { palette: builtInDramaPalettes[0] })
  expect(recolored).toContain(builtInDramaPalettes[1].colors[0].hex)
  expect(recolored).not.toContain('film still.')
  expect(composeStudioText(broken, template(broken.prompt))).toBe(broken.prompt)
  expect(filmParts(write(hall, 'film still. Historical mystery. "A station." --ar 3:2 --v 7'))?.flags).toBe('--ar 3:2 --v 7')
  const manual = 'Compose in gouache. --ar 2:3'
  expect(prepareAssetPrompt({ asset: hall, prompt: manual }, { ...writer, mode: 'external', source: 'user' }, false).prompt).toBe(manual)
})
