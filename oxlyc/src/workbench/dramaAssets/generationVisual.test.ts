import { expect, it } from 'vitest'
import { assetReviewPrompt, prepareAssetPrompt } from '../../../electron/shared/drama/assetWriting'
import { chooseStudioText, studioKey } from '../../../electron/shared/drama/studioPrompt'
import { renderDramaPromptMarkdown } from '../../../electron/shared/drama/promptMarkdown'
import { applyPromptChangesToLibrary } from './promptRewrite'
import { type DramaAsset } from './model'
import { type LibraryDocument } from './librarySession'
import { generationPromptRows } from './generationPromptRows'
import { withGenerationDesign, type DramaImageWriting } from './generationWriting'

const asset: DramaAsset = { id: 'A', category: 'character', name: '夏南', canonicalName: '夏南', scope: '01',
  archived: false, subject: '夏南', subjectId: 'role:A', variant: '出行', sourceName: '夏南', isLead: false,
  prompt: '身穿黄色雨衣。', sourcePrompt: '身穿黄色雨衣。', dependencies: [], usages: [], states: [] }
const doc: LibraryDocument = { version: 1, layout: {}, generation: {}, library: { version: 1, scenes: [], title: '车站', assets: [asset],
  visualProfile: { fields: { era: { value: '当代都市', source: 'manual' }, wardrobe: { value: '防水面料', source: 'manual' } } } } }
const profile = { mode: 'builtin' as const, source: 'prompt-skill', fingerprint: '', promptSkillId: '' }
const director = { mode: 'external' as const, source: 'cinematic-director', fingerprint: 'a'.repeat(64), promptSkillId: 'director' }
const saved: DramaImageWriting = { prompt: '身穿黄色雨衣。 --ar 9:16', profile, promptSkillId: '' }
const options: Parameters<typeof generationPromptRows>[0] = {
  doc, byId: new Map([[asset.id, asset]]), language: 'zh', activeDrafts: {}, notes: {}, outfitNotes: {}, batchOutfits: {}, batchReferences: {},
  editingAssetText: true, directDrafts: {}, savedSkillPrompts: new Map(), savedEdits: new Map(), selectedIds: [asset.id],
  plannedSet: new Set([asset.id]), canSubmitOutfit: false, savedSource: { kind: 'asset' }, statePrompt: false,
}

it('导出当前 Skill 已保存的正文，切换到空项时保留原卡，重新采纳只更新本次选定的 Skill', () => {
  const custom = { state: '', skill: 'custom', label: '手写', text: '另一份全文。', structured: false }
  const primary = { ...custom, skill: 'director', label: 'cinematic-director', text: '导演版正文。', negative: '避免炫光', structured: true }
  const first = chooseStudioText(undefined, '', primary.skill, primary)
  const saved = chooseStudioText(first, '', custom.skill, custom)
  const card = { ...asset, studio: saved }
  const library = { ...doc.library, assets: [card] }
  const md = renderDramaPromptMarkdown(library)
  expect(md).toContain(custom.text)
  expect(md).not.toMatch(/当代都市|导演版正文|黄色雨衣/)
  const selected = (skill: string) => renderDramaPromptMarkdown({ ...library, assets: [{ ...card, studio: chooseStudioText(saved, '', skill) }] })
  expect(selected('director')).toContain('导演版正文。\n\n当代都市。 防水面料。\n\nNegative prompt: 避免炫光')
  expect(selected('empty')).toContain('身穿黄色雨衣。\n\n当代都市。 防水面料。')
  const accepted = applyPromptChangesToLibrary(library, [{ asset: card, prompt: '已采纳正文。' }], director)
  expect(accepted.assets[0].studio).toEqual({
    choices: { [JSON.stringify('')]: 'director' }, texts: { [studioKey('', 'custom')]: custom },
  })
  expect(renderDramaPromptMarkdown(accepted)).toContain('已采纳正文。')
  expect(renderDramaPromptMarkdown(accepted)).not.toContain('当代都市')
  expect(saved.texts[studioKey('', 'director')]).toEqual(primary)
})

it('总表按结构化方式补人物底图背景，同名导演和自定义写词 Skill 均保留原文', () => {
  const change = () => assetReviewPrompt(asset, { prompt: asset.prompt })
  expect(prepareAssetPrompt(change(), profile, false).prompt).toMatch(/电影剧照.*"[^"]*黄色雨衣[^"]*".*单人定妆照.*纯灰色背景.*Color palette:.*--ar 9:16 --v 9/s)
  expect(prepareAssetPrompt(change(), director, false).prompt).toBe(asset.prompt)
  expect(prepareAssetPrompt(change(), { ...director, source: '自带' }, false).prompt).toBe(asset.prompt)
})

it('批量预览与提交采用同一份视觉设定，已审阅内容、自定义写词和本次手动编辑保留原文', () => {
  const base = generationPromptRows(options)
  const direct = base.directText(asset, true)
  expect(direct.prompt).toBe('身穿黄色雨衣。\n\n当代都市。 防水面料。')
  expect(base.directRows[0].submission.writing?.prompt).toBe(direct.prompt)
  const builtIn = generationPromptRows({ ...options, savedSkillPrompts: new Map([[asset.id, saved]]) })
  const review = builtIn.reviewedSkillPrompts.get(asset.id)!.writing!
  expect(review.prompt).toBe('身穿黄色雨衣。\n\n当代都市。 防水面料。 --ar 9:16')
  expect(withGenerationDesign(doc, asset, review).prompt).toBe(review.prompt)
  expect(saved.prompt).toBe('身穿黄色雨衣。 --ar 9:16')
  const authored = { ...saved, profile: director, promptSkillId: director.promptSkillId }
  expect(withGenerationDesign(doc, asset, authored)).toBe(authored)
  const manual = generationPromptRows({ ...options, activeDrafts: { [asset.id]: '手动输入的成品' } })
  expect(manual.directText(asset, true).prompt).toBe('手动输入的成品')
  const local: DramaAsset = { ...asset, visualProfile: { fields: { era: { value: '未来都市', source: 'manual' } } } }
  expect(withGenerationDesign(doc, local, saved).prompt).toContain('未来都市。 防水面料。')
})
