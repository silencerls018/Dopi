import { expect, it } from 'vitest'
import { cinematicPalettePack as pack } from './index'
import { paletteAdvice, paletteGuide } from './recommend'
import { addManualAsset } from '../sceneSupplements'
import { extractVisualProfile, updateVisualAnalysis } from '../visualAnalysis'
import { mergeVisualProfile, readVisualProfile, restoreVisualProfiles } from '../visualProfile'
import { composeStudioText } from '../studioPrompt'

const quote = '题材：工业边境奇幻'
const genre = { value: '工业边境奇幻', source: 'fact', en: 'Industrial frontier fantasy', quote, paletteId: '09' }
const inferred = extractVisualProfile(quote)
const selected = extractVisualProfile(quote, { genre, palette: pack.rows[0], paletteLocked: true })
const { library } = addManualAsset({ version: 1, title: '', assets: [], scenes: [] },
  { name: '猎手', category: 'character' }, [], 'A young hunter.')
const first = library.assets[0]

it('拆解只接纳有原文依据的配色编号，增量补录英文时保留同一题材的选择', () => {
  expect(paletteGuide({})).toContain('09 烛光里的绿')
  expect(paletteGuide({ meta: { visual_profile: selected.fields } })).toBe('')
  expect(selected.paletteLocked).toBeUndefined()
  expect(selected.palette).toBeUndefined()
  expect(paletteAdvice(selected)).toMatchObject({ origin: 'agent', choice: { id: '09' } })
  for (const change of [{ quote: '另一部剧' }, { paletteId: 'invalid' }, { paletteId: 9 }]) {
    const rejected = extractVisualProfile(quote, { genre: { ...genre, ...change } })
    expect(paletteAdvice(rejected)).toMatchObject({ origin: 'style', choice: { id: '03' } })
  }
  const early = extractVisualProfile(quote, { genre: { ...genre, en: '' } })
  const next = extractVisualProfile(quote, { genre: { ...genre, paletteId: '' } })
  expect(updateVisualAnalysis(early, next, 'segment')?.fields?.genre).toMatchObject(genre)
  expect(updateVisualAnalysis(selected, extractVisualProfile('题材：浪漫爱情'))?.fields?.genre?.paletteId).toBeUndefined()
})

it('全剧默认跟随题材，尊重手选、单项、锁定和不用配色', () => {
  const loaded = restoreVisualProfiles({ ...library, visualProfile: selected }).visualProfile!
  expect(mergeVisualProfile(loaded, undefined).palette?.id).toBe('09')
  const science = extractVisualProfile('题材：冷峻科幻')
  const update = { ...loaded, ...science }
  expect(mergeVisualProfile(update, undefined).palette?.id).toBe('11')
  expect(mergeVisualProfile({ ...update, paletteLocked: true }, undefined).palette?.id).toBe('09')
  expect(mergeVisualProfile({ ...loaded, palette: pack.rows[0] }, undefined).palette?.id).toBe('01')
  expect(mergeVisualProfile(loaded, { palette: pack.rows[1] }).palette?.id).toBe('02')
  expect(mergeVisualProfile(loaded, { noPalette: true }).palette).toBeUndefined()
  expect(mergeVisualProfile({ ...loaded, noPalette: true }, undefined).palette).toBeUndefined()
  expect(paletteAdvice(extractVisualProfile('时代：当代都市'))).toBeUndefined()
  expect(paletteAdvice(extractVisualProfile('题材：现代都市爱情'))?.choice.id).toBe('15')
})

it('使用项目打开时的自选色库，更新本机色库不改变已保存项目的色值', () => {
  const row = { ...pack.rows[2], name: '边境', id: 'a1', skillId: 'custom' }
  const custom = { id: 'custom', name: '我的色库', version: '2', rows: [row] }
  const loaded = restoreVisualProfiles({ ...library, visualProfile: inferred }, custom)
  expect(loaded.visualProfile?.autoPalette?.choice.name).toBe('边境')
  const changed = { ...custom, rows: [{ ...row, name: '修订', colors: pack.rows[4].colors }] }
  const saved = restoreVisualProfiles(JSON.parse(JSON.stringify(loaded)), changed)
  const effective = mergeVisualProfile(readVisualProfile(saved.visualProfile), undefined)
  expect(effective.palette?.colors).toEqual(row.colors)
  expect(paletteAdvice(inferred, changed)?.choice.colors).toEqual(changed.rows[0].colors)
  expect(paletteAdvice(selected, custom)?.choice.skillId).toBe('custom')
})

it('旧项目仅以多个内置原稿的共同风格为依据，不改原稿、空白或纯文本 Skill', () => {
  const text = 'film still. Epic gothic dark fantasy adventure. "A young hunter." --ar 9:16'
  const asset = { ...first, sourcePrompt: text, writingProfile: { mode: 'builtin' as const, source: '', fingerprint: '' } }
  const other = { ...asset, id: 'b', sourcePrompt: text.replace('hunter', 'giant') }
  const project = (assets: typeof asset[]) => restoreVisualProfiles({ ...library, assets }).visualProfile
  expect(project([asset])).toBeUndefined()
  expect(project([asset, { ...other, sourcePrompt: text.replace('fantasy', 'romance') }])).toBeUndefined()
  const effective = mergeVisualProfile(project([asset, other]), undefined)
  expect(effective.palette?.name).toBe('林间赭黄')
  expect(effective.fields).toBeUndefined()
  const item = { skill: '', label: '', state: '', structured: true, text }
  expect(composeStudioText(asset, item, effective)).toContain('#53633D')
  expect(composeStudioText(asset, { ...item, structured: false }, effective)).toBe(text)
  expect(composeStudioText(asset, { ...item, text: '' }, effective)).toBe('')
  expect(asset.sourcePrompt).toBe(text)
})
