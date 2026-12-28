import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { library } from '../../i18n/locales/dramaAssets/library'
import { characters } from '../../i18n/locales/dramaAssets/characters'
import { generation } from '../../i18n/locales/dramaAssets/generation'
import { studio } from '../../i18n/locales/dramaAssets/studio'
import { workflow } from '../../i18n/locales/dramaAssets/workflow'
import { review } from '../../i18n/locales/dramaAssets/review'
import { cinematicPalettePack } from '../../../electron/shared/drama/palette'
import { paletteLabel, paletteGroupLabel, palettePackLabel } from './palette/paletteLabels'
import { dramaGenerationErrorText } from './generation'
import { assetIssue, assetText } from './assetText'
import { EmptyAssetBoard } from './AssetBoard'
import { AssetPromptLanguages } from './AssetPromptLanguages'
import { matchesBoardSearch } from './assetBoardSearch'
import type { DramaAsset } from './model'

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

it('keeps translated asset labels unique and preserves every substitution', () => {
  const seen = new Set<string>()
  const fields = (text: string) => text.match(/\{\d+\}/g)?.sort() ?? []
  for (const group of [library, characters, generation, studio, workflow, review]) {
    for (const [key, text] of Object.entries(group)) {
      expect(seen.has(key), key).toBe(false)
      seen.add(key)
      expect(text.trim(), key).not.toBe('')
      expect(fields(text), key).toEqual(fields(key))
    }
  }
})

it('changes library actions in both directions while preserving user content', async () => {
  const renderBoard = () => renderToStaticMarkup(<EmptyAssetBoard category="all" query="" filtered={false}
    showActions onClearFilters={vi.fn()} onAnalyze={vi.fn()} onImport={vi.fn()} onAdd={vi.fn()} />)
  expect(renderBoard()).toContain('分析剧本')
  await i18n.changeLanguage('en')
  const english = renderBoard()
  expect(english).toContain('Analyze script')
  expect(english).toContain('Import draft')
  expect(english).not.toMatch(/\p{Script=Han}/u)
  const name = '项目 $& {0} “Alice”'
  expect(assetText('删除{0}「{1}」？', 'Character', name)).toBe('Delete Character “' + name + '”?')
  expect(assetIssue('请先核对参考卡「' + name + '」的身份')).toContain(name)
  expect(assetIssue('缺少图片提示词')).toBe('Missing image prompt')
  expect(assetIssue('Other provider text')).toBe('Other provider text')
  const prompt = renderToStaticMarkup(<AssetPromptLanguages versions={{ kind: 'pair', zh: '关闭', en: 'Close' }}
    editing={false} edit={vi.fn()} />)
  expect(prompt).toContain('Chinese original')
  expect(prompt).toContain('English original')
  expect(prompt).toContain('>关闭<')
  await i18n.changeLanguage('zh-CN')
  expect(assetIssue('缺少图片提示词')).toBe('缺少图片提示词')
  expect(renderBoard()).toContain('导入已有工作稿')
})

it('allows a status search in the active language and retains original names and labels', async () => {
  const asset: DramaAsset = {
    id: 'lin', name: '林岚', category: 'character', subject: '', subjectId: '', sourceName: '',
    prompt: '', sourcePrompt: '', scope: '', variant: '', isLead: true, archived: false,
    usages: [], dependencies: [], states: [],
  }
  const failed = { status: 'failed' as const, history: [] }
  await i18n.changeLanguage('en')
  expect(assetText('生成失败')).toBe('Failed')
  for (const term of ['林岚', 'failed', '生成失败']) expect(matchesBoardSearch(asset, failed, term)).toBe(true)
})

it('translates built-in palette labels without modifying saved choices or imported names', async () => {
  const row = structuredClone(cinematicPalettePack.rows[0])
  const original = structuredClone(row)
  expect(paletteLabel(row)).toBe(row.name)
  await i18n.changeLanguage('en')
  expect(palettePackLabel(cinematicPalettePack)).toBe('Cinematic Palette')
  for (const entry of cinematicPalettePack.rows) {
    expect(paletteLabel(entry), entry.name).not.toMatch(/\p{Script=Han}/u)
    expect(paletteGroupLabel(cinematicPalettePack, entry.group)).not.toMatch(/\p{Script=Han}/u)
  }
  expect(paletteLabel(row)).toBe('Dim Floral Hallway')
  expect(paletteLabel({ ...row, name: '我的颜色' })).toBe('我的颜色')
  expect(paletteLabel({ ...row, skillId: 'custom' })).toBe(row.name)
  expect(row).toEqual(original)
})

it('localizes recovery instructions without leaking the download address or changing the job', async () => {
  const record = { status: 'recoverable' as const, history: [], pendingUrl: 'https://example.invalid/private', error: 'ENOSPC' }
  await i18n.changeLanguage('en')
  const notice = dramaGenerationErrorText(record)
  expect(notice).toContain('Free up space')
  expect(notice).toContain('Recover results')
  expect(notice).not.toContain(record.pendingUrl)
  await i18n.changeLanguage('zh-CN')
  expect(dramaGenerationErrorText(record)).toContain('请先释放空间')
})
