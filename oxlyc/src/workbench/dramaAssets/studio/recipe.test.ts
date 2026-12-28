import { expect, it, vi } from 'vitest'
import { builtInDramaPalettes, palettePrompt } from '../../../../electron/shared/drama/palette'
import { chooseStudioText, readBackdrop, setBackdrop, studioSubject, withoutPalette } from '../../../../electron/shared/drama/studioPrompt'
import { directDramaImageWriting } from '../generationReferences'
import { readSavedGenerationPrompt } from '../savedGenerationPromptDraft'
import { addManualAsset } from '../../../../electron/shared/drama/sceneSupplements'
import { existing } from '../assetPromptSources'
import { generateDramaImage } from '../generationTransport'
import { runDramaGenerationBatch, type DramaImageRef } from '../generation'
import type { LibraryDocument } from '../librarySession'
import { studioRecipe, studioWriterAsset } from './recipe'
import { studioPlan } from './submitStudio'

vi.mock('../../api/taskApi', () => ({ mintSpendGrant: vi.fn(async () => 'mock') }))
vi.mock('../generationTransport', () => ({ generateDramaImage: vi.fn(), DramaProviderFailure: class extends Error {} }))

function script(prompt = 'Short dark curls. Solid neutral gray background. --ar 9:16') {
  const { library } = addManualAsset({ version: 1, assets: [], scenes: [], title: '现代剧' },
    { name: 'Elena Ross', category: 'character' }, [], prompt)
  const doc: LibraryDocument = { version: 1, generation: {}, layout: {}, library }
  return { doc, asset: library.assets[0] }
}

it('只在结构化版本替换明确标注的配色，保留识别特征、模型参数和负向词', () => {
  const [old, next] = builtInDramaPalettes
  const { doc, asset } = script('Brown eyes. ' + palettePrompt(old) + ' --ar 9:16')
  doc.library.visualProfile = { fields: { era: { value: '当代都市', source: 'manual' } }, palette: next }
  const { full, item } = studioRecipe(doc, asset)
  expect(full).toContain('Brown eyes.')
  expect(full).toContain('当代都市。')
  expect(full).not.toMatch(/中世纪|medieval/i)
  expect(full).not.toContain(old.colors[0].hex)
  expect(full).toContain(palettePrompt(next))
  expect(full.endsWith('--ar 9:16')).toBe(true)
  asset.studio = chooseStudioText(undefined, '', 'custom', { ...item, skill: 'custom', text: '原样直出', structured: false, negative: '变形' })
  expect(studioRecipe(doc, asset).full).toBe('原样直出\n\nNegative prompt: 变形')
  asset.studio = chooseStudioText(asset.studio, '', 'another')
  expect(studioRecipe(doc, asset).full).toBe('')
  asset.studio = chooseStudioText(asset.studio, '', 'custom')
  expect(studioRecipe(doc, asset).full).toContain('原样直出')
})

it('按来源匹配已写词的导演 Skill，不按名称套入内置结构，切换状态和排序不串词', () => {
  const { doc, asset } = script()
  asset.writingProfile = { mode: 'external', source: 'cinematic-director', fingerprint: 'v1', promptSkillId: 'director' }
  asset.sourcePrompt = asset.prompt
  asset.statePrompts = [{ label: '常态', prompt: asset.prompt }, { label: '淋雨', prompt: 'rain' }]
  const first = studioRecipe(doc, asset)
  expect(first.skill).toBe('director')
  expect(first.item.structured).toBe(false)
  const wet = studioRecipe(doc, asset, 1)
  expect(wet.full).toBe('rain')
  asset.states = [{ label: '常态', scenes: ['1-1'] }, { label: '淋雨', scenes: ['1-2'] }]
  expect(studioWriterAsset(asset, wet.item).states).toEqual([asset.states[1]])
  expect(asset.states).toHaveLength(2)
  asset.studio = chooseStudioText(asset.studio, '淋雨', 'director', { ...wet.item, text: 'wet hair' })
  expect(studioRecipe(doc, asset, 0).full).toBe(first.full)
  asset.statePrompts.reverse()
  expect(studioRecipe(doc, asset, 0).full).toBe('wet hair')
})

it('切换纯色只改背景，保留中英文和参数', () => {
  expect(setBackdrop('纯灰色背景，黑色大衣', 'white')).toBe('纯白色背景，黑色大衣')
  expect(setBackdrop('Black coat, plain gray backdrop.', 'white')).toBe('Black coat, Solid white background.')
  const text = setBackdrop('人物 --ar 9:16', 'black')
  expect(text).toBe('人物\n纯黑色背景。 --ar 9:16')
  expect(readBackdrop(text)).toBe('black')
})

const lead = '单幅真人电影剧照，画面中只出现一次该角色。'
const englishLead = 'A single live-action film still. The character appears only once in the frame. '
const portrait = 'film still. Epic gothic dark fantasy adventure. "A towering giant wearing a rawhide cloak."'
const builtin = { mode: 'builtin' as const, source: 'prompt-skill', fingerprint: '', promptSkillId: '' }

it('总表和自选 Skill 各归原作者，切换项目默认和旧的直接生图选项不会重复列出原文', () => {
  const { doc, asset } = script()
  asset.sourcePrompt = asset.prompt
  for (const profile of [builtin, { mode: 'external' as const, source: '角色定妆', fingerprint: 'v1', promptSkillId: 'user:portrait' }]) {
    asset.importedWritingProfile = profile
    for (const choice of [undefined, chooseStudioText(undefined, '', existing.value)]) {
      asset.studio = choice
      const before = JSON.stringify(doc)
      const result = studioRecipe(doc, asset, 0, 'another')
      expect(result.full).toBe(asset.prompt)
      expect(result.skill).toBe(profile.promptSkillId)
      expect([...result.saved.sources.keys()]).toEqual([profile.promptSkillId])
      expect(result.originalKind).toBeUndefined()
      expect(JSON.stringify(doc)).toBe(before)
    }
  }
})

it('手填内容、无来源的导入稿和独立编辑都可切回，不能冒充默认 Skill 已写词', () => {
  const { doc, asset } = script('Manual copy.')
  const manual = studioRecipe(doc, asset, 0, 'custom')
  expect(manual.originalKind).toBe('manual')
  expect(manual.saved.sources.size).toBe(0)
  expect(manual.item.text).toBe(asset.prompt)
  asset.studio = chooseStudioText(undefined, '', 'custom')
  const empty = studioRecipe(doc, asset)
  expect(empty.full).toBe('')
  expect(empty.originalKind).toBe('manual')
  expect(empty.saved.sources.size).toBe(0)
  asset.studio = chooseStudioText(asset.studio, '', 'custom', { ...empty.item, text: 'Customized.' })
  expect(studioRecipe(doc, asset).full).toBe('Customized.')
  asset.studio = chooseStudioText(asset.studio, '', existing.value)
  const restored = studioRecipe(doc, asset)
  expect(restored.full).toBe('Manual copy.')
  expect([...restored.saved.sources.keys()]).toEqual(['custom'])
  asset.sourcePrompt = asset.prompt
  expect(studioRecipe(doc, asset).originalKind).toBe('unknown')
  expect(studioRecipe({ ...doc, importedBreakdown: true }, asset).originalKind).toBe('imported')
  asset.writingProfile = builtin
  asset.studio = chooseStudioText(asset.studio, '', existing.value, { ...manual.item, text: 'My edit.' })
  const edited = studioRecipe(doc, asset)
  expect(edited.full).toBe('My edit.')
  expect(edited.originalKind).toBe('manual')
  expect([...edited.saved.sources.keys()].sort()).toEqual(['', 'custom'])
  asset.studio = chooseStudioText(asset.studio, '', '')
  expect(studioRecipe(doc, asset).full).toBe('Manual copy.')
})

it('按英文正文修复内置构图和按钮产生的纯色副本，编辑、主体、完整提示词和生图一致，原稿不动', () => {
  const raw = lead + portrait + ' --ar 16:9'
  const { doc, asset } = script(raw)
  asset.sourcePrompt = raw
  asset.writingProfile = builtin
  const expected = englishLead + portrait + ' --ar 16:9'
  const first = studioRecipe(doc, asset)
  expect(first.item.text).toBe(expected)
  expect(studioSubject(first.item.text)).toBe(englishLead + portrait)
  expect(first.writing.prompt).toBe(first.full)
  expect(directDramaImageWriting(asset).prompt).toBe(expected)
  expect(readSavedGenerationPrompt(doc, asset, { kind: 'skill', id: '' }, 'en').original?.prompt).toBe(expected)
  for (const bg of ['gray', 'black', 'white'] as const) {
    const prior = setBackdrop(raw, bg)
    asset.studio = chooseStudioText(undefined, '', '', { ...first.item, text: prior })
    const copy = JSON.stringify(doc)
    const { item, full, writing } = studioRecipe(doc, asset)
    expect(item.text).toBe(setBackdrop(expected, bg))
    expect(full).toBe(item.text)
    expect(writing.prompt).toBe(full)
    expect(readSavedGenerationPrompt(doc, asset, { kind: 'skill', id: '' }, 'en').prompt).toBe(full)
    expect(JSON.stringify(doc)).toBe(copy)
  }
})

it('不修改手写稿、外部模板、纯文本、真正双语和无法确认来源的旧词', () => {
  const raw = lead + portrait
  const { doc, asset } = script(raw)
  asset.sourcePrompt = raw
  expect(studioRecipe(doc, asset).full).toBe(raw)
  asset.writingProfile = { mode: 'external', source: 'cinematic-director', fingerprint: 'e', promptSkillId: 'writer' }
  expect(studioRecipe(doc, asset).full).toBe(raw)
  asset.writingProfile = builtin
  asset.prompt = raw + ' Hand-edited jacket.'
  expect(studioRecipe(doc, asset).full).toBe(asset.prompt)
  expect(directDramaImageWriting(asset).prompt).toBe(asset.prompt)
  asset.prompt = raw
  const first = studioRecipe(doc, asset)
  for (const row of [{ ...first.item, text: raw, structured: false }, { ...first.item, text: raw + ' Hand-edited jacket.' }]) {
    asset.studio = chooseStudioText(undefined, '', '', row)
    expect(studioRecipe(doc, asset).full).toBe(row.text)
  }
  delete asset.studio
  asset.prompt = asset.sourcePrompt = lead + '中文：深色毛发的猎人。\nEnglish: A hunter with dark fur.'
  expect(studioRecipe(doc, asset).full).toBe('A hunter with dark fur.')
  doc.imagePromptLanguage = 'zh'
  expect(studioRecipe(doc, asset).full).toBe('深色毛发的猎人。')
})

it('全剧配色和人物配色替换旧五色表及调色描述，保留主体、反差、光影、摄影参数', () => {
  const swatches = 'Color palette: #19171E, #542B38, #963E42, #857D89, #D9C6AC.'
  const grade = 'deep obsidian-violet shadows, rich black-cherry midtones, restrained crimson-red accents, muted ash-lavender transitions, luminous antique-parchment highlights'
  const subject = 'Amber eyes. Black-cherry coat.'
  const light = 'soft overcast daylight and motivated warm candlelight, organic Kodak Vision3 500T 35mm film grain.'
  const raw = subject + ' ' + swatches + ' Dramatic photochemical cinematic contrast, ' + grade + ', ' + light + ' --ar 16:9'
  const { doc, asset } = script(raw)
  const clean = subject + ' Dramatic photochemical cinematic contrast, ' + light
  expect(studioSubject(raw)).toBe(clean)
  expect(withoutPalette(subject + ' ' + grade)).toBe(subject + ' ' + grade)
  expect(studioRecipe(doc, asset).full).toBe(raw)
  const [project, local] = builtInDramaPalettes
  doc.library.visualProfile = { palette: project }
  expect(studioRecipe(doc, asset).full).toBe(clean + '\n\n' + palettePrompt(project) + ' --ar 16:9')
  asset.visualProfile = { palette: local }
  expect(studioRecipe(doc, asset).full).toBe(clean + '\n\n' + palettePrompt(local) + ' --ar 16:9')
  expect(asset.prompt).toBe(raw)
})

it('手动换装不允许无底图或跨项目引用，只提交已核对的当前造型，与显示全文完全一致', async () => {
  const { doc, asset } = script()
  const added = addManualAsset(doc.library, { category: 'character', name: 'Elena Ross（雪地冬装）', variant: '雪地冬装',
    lookOfId: asset.id, lookKind: 'outfit' }, [], '')
  doc.library = added.library
  const winter = doc.library.assets.find(a => a.id === added.assetId)!
  const { writing, full, skill } = studioRecipe(doc, winter)
  expect(skill).toBe(existing.value)
  expect(full).toContain('图1')
  expect(full).toContain('雪地冬装')
  expect(full).toContain('长相')
  expect(studioPlan('p', doc, winter, writing).reason).toContain('底图')
  const ref: DramaImageRef = { projectId: 'p', mediaKey: 'base', name: 'base', url: 'oxlyc-local://media/base' }
  doc.generation[asset.id] = { status: 'ready', selected: ref, history: [ref] }
  expect(studioPlan('other', doc, winter, writing).reason).toContain('底图')
  const plan = studioPlan('p', doc, winter, writing)
  expect(plan.reason).toBe('')
  expect(generateDramaImage).not.toHaveBeenCalled()
  vi.mocked(generateDramaImage).mockResolvedValueOnce('oxlyc-local://media/next')
  const result = await runDramaGenerationBatch({ ...plan.scope, assets: doc.library.assets, readRecords: () => doc.generation,
    onUpdate: (id, change) => { doc.generation[id] = change },
    bindImage: async (projectId, url, name) => ({ projectId, url, name, mediaKey: 'next' }) })
  expect(result.completed).toEqual([winter.id])
  expect(generateDramaImage).toHaveBeenCalledTimes(1)
  expect(vi.mocked(generateDramaImage).mock.calls[0][0]).toMatchObject({ references: [ref.url], writing: { prompt: full } })
})
