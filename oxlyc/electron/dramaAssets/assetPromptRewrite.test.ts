import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runAssetPromptRewrite } from './assetPromptRewrite'
import { WRITING_SELECTION_PATH } from '../shared/assetPromptRewriteTool'
import { canvasWritingFilter } from '../shared/canvasWritingFilter'
import { readSkillDraft } from './draftStore'
import { readDramaDocument, writeDramaDocument } from './libraryStore'
import { listDirectoryWritingSkills, setWritingDirectory } from './writingDirectory'
import { removeProjectWritingSkill, setProjectPromptSkill } from './writingSettings'
import { importNativeCanvasSkill } from '../ai/nativeCanvas/skills'
import { promptReviewBasis, restorePromptReview, type PromptReview } from '../shared/drama/assetPromptReview'
import type { DramaAsset, DramaLibrary } from '../shared/drama/model'
import { readSavedGenerationPrompt } from '../../src/workbench/dramaAssets/savedGenerationPromptDraft'
import type { LibraryDocument } from '../../src/workbench/dramaAssets/librarySession'
import { applyPromptChangesToLibrary } from '../../src/workbench/dramaAssets/promptRewrite'
import { ensureCharacterBases } from '../shared/drama/characterBases'
import { dramaAssetImagePrompt } from '../shared/drama/wardrobeEdit'

const projectId = 'P'
const card = (id: string): DramaAsset => ({ id, category: 'prop', name: id, canonicalName: id, sourceName: id, prompt: '', sourcePrompt: '',
  subject: id, subjectId: id, variant: '', scope: '', isLead: false, archived: false, usages: [], dependencies: [], states: [] })
const library: DramaLibrary = { title: '第一集', version: 1, scenes: [], assets: [card('铜钟'), card('黄符'), { ...card('旧道具'), archived: true }] }
let root: string
const run = (args: Record<string, unknown>) => runAssetPromptRewrite(root, projectId, args)
const submit = (version: unknown, id = '铜钟', args = {}) =>
  run({ action: 'submit', version, changes: [{ id, prompt: 'Cinematic still of ' + id }], ...args })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-rewrite-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  const dir = path.join(root, 'writers')
  fs.mkdirSync(dir)
  setWritingDirectory(dir)
  fs.writeFileSync(path.join(dir, 'ksrmj.md'), '---\nname: ksrmj\ndescription: Write a film still\n---\n素材写词规则')
  setProjectPromptSkill(root, projectId, listDirectoryWritingSkills()[0].id)
  writeDramaDocument(root, projectId, 0, { library, version: 1, generation: {}, layout: {} })
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

const imageFilter = canvasWritingFilter('把资产库里没生成的场景和道具的提示词都写出来')
const runFiltered = (args: Record<string, unknown>) => runAssetPromptRewrite(root, projectId, args, imageFilter)
const savedImage = { projectId, mediaKey: 'approved.png', url: 'asset://P/approved.png' }

it('keeps an explicit template and retrieves both portrait and reference edit without choosing an installed writer', async () => {
  const child = { ...card('年轻时期'), category: 'character' as const, subjectId: 'role:lead' }
  const adult = { ...child, id: 'adult', name: '成年时期', canonicalName: '成年时期', variant: '18岁',
    dependencies: [{ sourceId: child.id, sourceName: child.name, editPrompt: '' }] }
  const data = { ...library, assets: [child, adult] }
  writeDramaDocument(root, projectId, 1, { library: data, version: 1, generation: {} })
  const dir = path.join(root, 'writers')
  fs.unlinkSync(path.join(root, '.oxlyc/drama-writing.json'))
  fs.copyFileSync(path.join(dir, 'ksrmj.md'), path.join(dir, 'ksrmj-2.md'))
  expect(await run({ action: 'read' })).toMatchObject({ ruleSource: '默认写词规则', writingProfile: { mode: 'builtin' } })
  const rules = '使用用户指定格式。保留原始景别与构图。'
  const first = await run({ action: 'read', rules, assetIds: [adult.id] })
  expect(first).toMatchObject({ scope: { rules, assetIds: [adult.id] }, writingProfile: { mode: 'external', source: '用户自定义模板' } })
  expect(first.writingProfile).not.toHaveProperty('promptSkillId')
  expect((await run({ action: 'material', rules, path: 'writing-rules' })).text).toBe(rules)
  const prompt = 'Film still. A young hunter on the mountain, cinematic lighting.\n\nMuted blue.'
  const editPrompt = 'Age the child in image 1 into an adult hunter.'
  const save = { action: 'submit', ...first.scope as object, version: first.version, changes: [{ id: adult.id, prompt, editPrompt }] }
  expect(await run({ ...save, rules: rules + '另一版' })).toMatchObject({ status: 'version_conflict' })
  const receipt = await run(save)
  expect(receipt).toMatchObject({ status: 'preview', promptReceipts: [{ assetId: adult.id }] })
  expect(JSON.stringify(receipt.promptReceipts)).not.toContain(prompt)
  const read = { action: 'read_card', assetId: adult.id }
  const original = await run(read)
  expect(original).toMatchObject({ status: 'card_ready', prompt: '' })
  const candidate = await run({ ...read, promptView: 'candidate' })
  expect(candidate).toMatchObject({ status: 'prompt_ready', prompt, editPrompt,
    promptSource: { kind: 'candidate', profile: { source: '用户自定义模板' } } })
  expect(candidate).not.toHaveProperty('editable')
  expect(await run({ ...read, promptView: 'candidate', promptSkill: 'other' })).toMatchObject({ status: 'prompt_unavailable' })
  await expect(run({ ...read, action: 'update_card', promptView: 'candidate', version: candidate.version })).rejects.toThrow('只读')
  const review = readSkillDraft(root, projectId, 'library').value as PromptReview
  expect(review).toMatchObject({ selection: 'analysis:rules', writing: { rules } })
  const live = restorePromptReview(review, review, data).review
  expect(ensureCharacterBases(applyPromptChangesToLibrary(data, live.changed, live.writing!.profile)).assets[1])
    .toMatchObject({ prompt, sourcePrompt: prompt, dependencies: [{ editPrompt }] })
  expect(await run({ action: 'read' })).toMatchObject({ ruleSource: '默认写词规则', writingProfile: { mode: 'builtin' } })
})

it('keeps a user template intact on an old wardrobe card while sending the separate reference edit', async () => {
  const base = { ...card('常服'), category: 'character' as const, subjectId: 'role:lead' }
  const old = '将雨衣换成深蓝色。'
  const variant = { ...base, id: 'blue', name: '蓝色雨衣', canonicalName: '蓝色雨衣', prompt: old, sourcePrompt: old,
    dependencies: [{ sourceId: base.id, sourceName: base.name, editPrompt: old }] }
  const data = { ...library, assets: [base, variant] }
  writeDramaDocument(root, projectId, 1, { library: data, version: 1, generation: {} })
  const rules = '电影剧照，写出完整场景及构图。'
  const first = await run({ action: 'read', rules, assetIds: [variant.id] })
  const prompt = 'Film still of a hunter wearing a blue raincoat at a mountain stream.'
  const editPrompt = 'Change only the raincoat in image 1 to deep blue.'
  await run({ action: 'submit', ...first.scope as object, version: first.version, changes: [{ id: variant.id, prompt, editPrompt }] })
  const read = { action: 'read_card', assetId: variant.id }
  expect(await run({ ...read, promptView: 'candidate' })).toMatchObject({ status: 'prompt_ready', prompt, editPrompt })
  const draft = readSkillDraft(root, projectId, 'library').value as PromptReview
  const review = restorePromptReview(draft, draft, data).review
  const accepted = ensureCharacterBases(applyPromptChangesToLibrary(data, review.changed, review.writing!.profile))
  const look = accepted.assets[1]
  expect(look).toMatchObject({ prompt, sourcePrompt: prompt, dependencies: [{ editPrompt, editKind: 'wardrobe' }] })
  expect(dramaAssetImagePrompt(look)).toBe(editPrompt)
  writeDramaDocument(root, projectId, 2, { library: accepted, version: 1, generation: {} })
  expect(await run(read)).toMatchObject({ status: 'card_ready', prompt, editPrompt })
})

it('pages a candidate without guessing a different version after the original is changed', async () => {
  const read = await run({ action: 'read' })
  const prompt = '候选原文🥇'.repeat(2500)
  await run({ action: 'submit', version: read.version, changes: [{ id: '铜钟', prompt }] })
  const lookup = { action: 'read_card', assetName: '铜钟', promptView: 'candidate' }
  const first = await run(lookup)
  expect(first).toMatchObject({ status: 'prompt_ready', contentPage: { complete: false } })
  const next = { ...lookup, offset: (first.contentPage as { nextOffset: number }).nextOffset }
  expect(await run(next)).toMatchObject({ status: 'version_conflict' })
  expect(await run({ ...next, version: first.version })).toMatchObject({ status: 'prompt_ready' })
  writeDramaDocument(root, projectId, 1, { version: 1, generation: {}, library: { ...library, title: '另一批' } })
  expect(await run(lookup)).toMatchObject({ status: 'prompt_unavailable' })
})

it('separates missing images from missing prompts across card types and checks every submitted ID', async () => {
  const scene = (id: string) => ({ ...card(id), category: 'scene' as const })
  const assets = [scene('夜景'), scene('白天'), card('邀请函'), { ...card('邀请函（3视图）'), prompt: '三视图' },
    card('暂选'), card('历史'), { ...card('角色'), category: 'character' as const }, { ...card('已删除'), archived: true }]
  const generation = { 夜景: { status: 'failed', history: [], externalReferences: { ref: savedImage } },
    白天: { provisional: savedImage }, 邀请函: { selected: savedImage }, 暂选: { history: [savedImage] },
    历史: { status: 'failed', history: [savedImage], finalDemoted: true } }
  writeDramaDocument(root, projectId, 1, { library: { ...library, assets }, version: 1, generation })
  const original = readDramaDocument(root, projectId)
  const read = await runFiltered({ action: 'read' })
  expect(read).toMatchObject({ selectedCount: 2, targetFilter: { missing: 'image', count: 2 },
    available: [{ id: '夜景', hasImage: false, needsWriting: true }, { id: '邀请函（3视图）', hasImage: false, needsWriting: false }],
    assets: [{ id: '夜景' }, { id: '邀请函（3视图）', currentPrompt: '三视图' }] })
  const prompts = await runAssetPromptRewrite(root, projectId, { action: 'read' }, { categories: ['prop'], missing: 'prompt' })
  expect(prompts).toMatchObject({ selectedCount: 3, assets: [{ id: '邀请函' }, { id: '暂选' }, { id: '历史' }] })
  const changes = [{ id: '夜景', prompt: '月下长街' }, { id: '邀请函', prompt: '烫金' }]
  await expect(runFiltered({ action: 'submit', version: read.version, changes })).rejects.toThrow('不在本次选区')
  await expect(runFiltered({ action: 'update_card', assetId: '邀请函' })).rejects.toThrow('批量写词')
  expect(readSkillDraft(root, projectId, 'library').value).toBeNull()
  const saved = await runFiltered({ action: 'submit', version: read.version, changes: [
    changes[0], { id: '邀请函（3视图）', prompt: '烫金三视图' }] })
  expect(saved).toMatchObject({ candidateCount: 2, filterRemaining: 0, status: 'preview' })
  expect(readDramaDocument(root, projectId)).toEqual(original)
})

it('restricts index pages, card resources and explicit subsets, keeping earlier previews separate in counts', async () => {
  const assets = [{ ...card('已出图'), prompt: '旧图'.repeat(1600) }, ...Array.from({ length: 65 }, (_, i) => card('道具' + i))]
  writeDramaDocument(root, projectId, 1, { library: { ...library, assets }, version: 1, generation: { 已出图: { history: [savedImage] } } })
  const prior = await run({ action: 'read' })
  const path = (prior.assets as { contextMaterial: { path: string } }[])[0].contextMaterial.path
  await submit(prior.version, '已出图')
  await expect(runFiltered({ action: 'material', path })).rejects.toThrow('重新 read')
  await expect(runFiltered({ action: 'read', assetIds: ['已出图'] })).rejects.toThrow()
  const read = await runFiltered({ action: 'read', assetIds: ['道具1'] })
  expect(read).toMatchObject({ selectedCount: 1, availableMaterial: { count: 65 }, scope: { assetIds: ['道具1'] } })
  const index = await runFiltered({ action: 'material', path: (read.availableMaterial as { path: string }).path })
  expect(index.text).not.toContain('已出图')
  const saved = await runFiltered({ action: 'submit', version: read.version, assetIds: ['道具1'], changes: [{ id: '道具1', prompt: '青铜器' }] })
  expect(saved).toMatchObject({ candidateCount: 1, previewTotal: 2, remainingCount: 0, filterRemaining: 64 })
  expect(saved.guide).toContain('还有 64 张')
})

it('stops when all targets have images, even with empty prompts and no selected Skill', async () => {
  const read = await runFiltered({ action: 'read' })
  fs.unlinkSync(path.join(root, '.oxlyc/drama-writing.json'))
  writeDramaDocument(root, projectId, 1, { library, version: 1, generation: { 铜钟: { selected: savedImage }, 黄符: { history: [savedImage] } } })
  const result = await runFiltered({ action: 'read' })
  expect(result).toMatchObject({ selectedCount: 0, available: [], assets: [] })
  expect(result.guidance).toContain('无需')
  setProjectPromptSkill(root, projectId, listDirectoryWritingSkills()[0].id)
  const stale = await runFiltered({ action: 'submit', version: read.version, changes: [{ id: '铜钟', prompt: '铜钟' }] })
  expect(stale).toMatchObject({ status: 'version_conflict' })
  expect(readSkillDraft(root, projectId, 'library').value).toBeNull()
})

it('keeps the selected Skill in control and converts a legacy assistant response to one body', async () => {
  const first = await run({ action: 'read' })
  expect(first.guidance).toContain('按所选 Skill 交付一份可直接用于出图的完整正文')
  expect(first.guidance).not.toMatch(/负向|负面|排除项|negative prompt/iu)
  await run({ action: 'submit', version: first.version, changes: [{
    id: '铜钟', prompt: 'An engraved bronze bell.\n### 内部自检\nOK',
    negativePrompt: 'watermark\n- 文本与负向：画面无字。\n- 未交付项：无',
  }] })
  const [change] = (readSkillDraft(root, projectId, 'library').value as PromptReview).changed
  expect(change.prompt).toBe('An engraved bronze bell.\n\nNegative prompt: watermark')
  expect(change).not.toHaveProperty('negativePrompt')
})

it('resolves a wardrobe owner from the project when the user selected only the wearer', async () => {
  const current = readDramaDocument(root, projectId)
  const portrait = { ...card('林岚'), category: 'character' as const, subjectId: 'role:lin' }
  const owner = { ...card('程朗'), category: 'character' as const, subjectId: 'role:lang' }
  const look = { ...portrait, id: 'coat', name: '林岚外套', canonicalName: '林岚外套',
    dependencies: [{ sourceId: portrait.id, sourceName: portrait.name, editKind: 'wardrobe' as const, editPrompt: '' }] }
  writeDramaDocument(root, projectId, current.revision, { ...current.document, library: { ...library, assets: [portrait, owner, look] } })
  const assetIds = [look.id]
  const first = await run({ action: 'read', assetIds })
  expect(first.guidance).toContain('实际参考图编号')
  expect(first.guidance).toContain('wardrobeIssue')
  await run({ action: 'submit', version: first.version, assetIds, changes: [{ id: look.id, prompt: '披上程朗的工装衬衫。' }] })
  const [change] = (readSkillDraft(root, projectId, 'library').value as PromptReview).changed
  expect(change.prompt).toContain('工装衬衫')
  expect(change.prompt).not.toContain('程朗')
  expect(change.editPrompt).toBe(change.prompt)
})

it('answers the current Skill from settings even before an asset library exists', async () => {
  const emptyProject = 'empty'
  const directory = path.join(root, 'empty-workspace')
  fs.mkdirSync(directory)
  const skillId = listDirectoryWritingSkills()[0].id
  setProjectPromptSkill(directory, emptyProject, skillId)
  const ask = (args = {}) => runAssetPromptRewrite(directory, emptyProject, { action: 'material', path: WRITING_SELECTION_PATH, ...args })
  expect(await ask()).toMatchObject({ name: 'ksrmj', description: 'Write a film still', ruleSource: '项目写词设置', promptSkillId: skillId,
    choices: [{ name: 'ksrmj', id: skillId, fileName: 'ksrmj.md' }, { id: '' }] })
  await expect(ask({ promptSkill: 'ksrmj' })).rejects.toThrow('省略 promptSkill')
  expect(readSkillDraft(directory, emptyProject, 'library').value).toBeNull()
})

it('uses the table by default, asking only if the saved writer vanished, and accepts a chosen file ID', async () => {
  const dir = path.join(root, 'writers')
  fs.unlinkSync(path.join(root, '.oxlyc/drama-writing.json'))
  fs.copyFileSync(path.join(dir, 'ksrmj.md'), path.join(dir, 'ksrmj-2.md'))
  const [first, second] = listDirectoryWritingSkills()
  expect(await run({ action: 'read' })).toMatchObject({ ruleSource: '默认写词规则',
    writingProfile: { mode: 'builtin', promptSkillId: '' }, materialPaths: ['writing-rules'] })
  const missing = path.join(dir, 'retired.md')
  fs.writeFileSync(missing, '# Retired writer\nold rules')
  setProjectPromptSkill(root, projectId, listDirectoryWritingSkills().find(s => s.fileName === 'retired.md')!.id)
  fs.unlinkSync(missing)
  for (const args of [{ action: 'read' }, { action: 'material', path: 'SKILL.md' }, { action: 'submit' }]) {
    expect(await run(args)).toMatchObject({ status: 'writing_skill_required',
      choices: [ { id: first.id, fileName: first.fileName }, { id: second.id, fileName: second.fileName }, { id: '' } ] })
  }
  expect(readSkillDraft(root, projectId, 'library').value).toBeNull()
  const read = await run({ action: 'read', promptSkill: second.id })
  expect(read).toMatchObject({ promptSkillId: second.id })
  expect(await submit(read.version, '铜钟', { promptSkill: second.id })).toMatchObject({ status: 'preview' })
  expect((await run({ action: 'read' })).status).toBe('writing_skill_required')
})

it('lists the same visible user imports as the writing picker and excludes the breakdown Skill', async () => {
  const install = (name: string) => {
    const folder = path.join(root, name)
    fs.mkdirSync(folder)
    fs.writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: ' + name + '\ndescription: 导入技能\n---\n规则')
    return importNativeCanvasSkill(folder).skill.id
  }
  const visible = install('custom-portrait')
  const hidden = install('removed-writer')
  removeProjectWritingSkill(root, projectId, hidden)
  install('drama-master-table')
  const info = await run({ action: 'material', path: WRITING_SELECTION_PATH })
  expect(info.choices).toMatchObject([
    { name: 'ksrmj', source: '写词目录' }, { id: visible, source: '画布技能库' }, { id: '' },
  ])
})

it('rewrites existing assets without a script, resumes partial work, and opens the same review used by the library', async () => {
  const original = readDramaDocument(root, projectId)
  const first = await run({ action: 'read', promptSkill: 'ksrmj' })
  expect(first).toMatchObject({ selectedCount: 2, ruleSource: '本次指定', writingProfile: { source: 'ksrmj', promptSkillId: listDirectoryWritingSkills()[0].id } })
  expect((await run({ action: 'material', path: 'SKILL.md' })).text).toContain('素材写词规则')
  const receipt = await submit(first.version)
  expect(receipt).toMatchObject({ savedCount: 1, candidateCount: 1, selectedCount: 2, remainingCount: 1 })
  const resumed = await run({ action: 'read' })
  expect(resumed).toMatchObject({ ruleSource: '项目写词设置', promptSkillId: first.promptSkillId })
  expect(resumed.assets).toMatchObject([{ id: '铜钟', hasCandidate: true }, { id: '黄符', hasCandidate: false }])
  expect(await submit(first.version, '黄符')).toMatchObject({ status: 'version_conflict', read: { action: 'read' } })
  await expect(submit(resumed.version)).rejects.toThrow('已有候选')
  expect(await submit(resumed.version, '黄符')).toMatchObject({ remainingCount: 0, selectedCount: 2 })
  const preview = readSkillDraft(root, projectId, 'library').value as PromptReview
  const initial = { ...preview, basis: await promptReviewBasis(library.title, '') }
  const restored = restorePromptReview(preview, initial, library)
  expect(restored).toMatchObject({ restored: true, outdated: 0, review: { accepted: ['铜钟', '黄符'], wanted: ['铜钟', '黄符'] } })
  expect(restored.review.changed.map(c => c.prompt)).toEqual(['Cinematic still of 铜钟', 'Cinematic still of 黄符'])
  expect(readDramaDocument(root, projectId)).toEqual(original)
  expect(fs.existsSync(path.join(root, '.oxlyc/drama-analysis'))).toBe(false)
})

it('validates the complete batch, binds its asset scope and detects concurrent edits', async () => {
  const one = { assetIds: ['黄符'] }
  const { version } = await run({ action: 'read', ...one })
  expect(await submit(version, '铜钟')).toMatchObject({ status: 'version_conflict', read: { action: 'read' } })
  await expect(submit(version, '铜钟', one)).rejects.toThrow('不在本次选区')
  await expect(run({ action: 'submit', version, ...one, changes: [{ id: '黄符', prompt: '成品' }, { id: '黄符', prompt: '重复' }] })).rejects.toThrow('重复')
  await expect(run({ action: 'read', assetIds: ['旧道具'] })).rejects.toThrow('移除')
  const current = readDramaDocument(root, projectId)
  writeDramaDocument(root, projectId, current.revision, { ...current.document, library: { ...library, title: '改名' } })
  expect(await submit(version, '黄符', one)).toMatchObject({ status: 'version_conflict', read: { action: 'read', ...one } })
  expect(readSkillDraft(root, projectId, 'library').value).toBeNull()
  const directory = await run({ action: 'read' })
  const mismatch = await submit(directory.version, '黄符', one)
  expect(mismatch).toMatchObject({ status: 'version_conflict', read: { action: 'read', ...one } })
  const scoped = await run(mismatch.read as Record<string, unknown>)
  expect(await submit(scoped.version, '黄符', scoped.scope as object)).toMatchObject({ status: 'preview', selectedCount: 1 })
  expect((readDramaDocument(root, projectId).document!.library as DramaLibrary).assets[1].prompt).toBe('')
})

it('resolves a saved Skill from the same delivery or adopted card as the image editor', async () => {
  const writer = { mode: 'external' as const, source: '标准版', fingerprint: 'v', promptSkillId: 'skill-b' }
  const adopted = { ...card('海边'), prompt: 'Edited by user.', sourcePrompt: 'The approved body.', writingProfile: writer }
  const item = { ...card('海岛'), prompt: 'Another asset.', sourcePrompt: 'Another asset.' }
  const record = { status: 'idle', history: [{ mediaKey: 'sheet' }, { mediaKey: 'normal' }], turnaroundSources: { sheet: 'normal' },
    writingByImage: { sheet: { prompt: 'Three views.', promptSkillId: 'skill-b', profile: writer },
      normal: { prompt: 'A remote island.', promptSkillId: 'skill-b', profile: writer, negativePrompt: 'run-only', skillNegativePrompt: null } } }
  const doc = { version: 1, generation: { [item.id]: record, [adopted.id]: record }, library: { ...library, assets: [item, adopted] } }
  writeDramaDocument(root, projectId, 1, doc)
  for (const asset of [item, adopted]) {
    const ui = readSavedGenerationPrompt(doc as unknown as LibraryDocument, asset, { kind: 'skill', id: 'skill-b' }, 'en')
    const read = await run({ action: 'read_card', assetId: asset.id, promptView: 'saved', promptSkill: 'skill-b' })
    expect(read).toMatchObject({ status: 'prompt_ready', prompt: ui.prompt })
    expect(read.prompt).toBe(asset === item ? 'A remote island.' : 'The approved body.')
  }
})

it('edits the whole requested language version without reattaching deleted lines or changing the other version', async () => {
  const original = '中文：明亮的内室。\n负向提示词：水印\n\nEnglish: A brightly lit room.\nNegative prompt: logos'
  const room = { ...card('asset-1'), name: '客房洗手间', prompt: original, sourcePrompt: original }
  const other = { ...card('asset-2'), name: '走廊' }
  const writing = { prompt: 'Separate artwork from the saved Skill.', promptSkillId: 'skill-a',
    profile: { mode: 'external', source: '独立 Skill', fingerprint: 'v1', promptSkillId: 'skill-a' } }
  const current = readDramaDocument(root, projectId)
  writeDramaDocument(root, projectId, current.revision, { ...current.document, library: { ...library, assets: [room, other] },
    preparedImageWritingBySkill: { [room.id]: { 'skill-a': writing } }, generation: { [room.id]: { status: 'idle', history: [] } } })
  const batch = await run({ action: 'read', assetIds: [other.id] })
  await submit(batch.version, other.id, { assetIds: [other.id] })
  const originalPreview = readSkillDraft(root, projectId, 'library')
  const read = await run({ action: 'read_card', assetName: '洗手间' })
  expect(await run({ action: 'read_card', assetName: '洗手间', promptView: 'saved', promptSkill: 'skill-a' }))
    .toMatchObject({ status: 'prompt_ready', prompt: writing.prompt, promptSource: { kind: 'saved' } })
  expect(await run({ action: 'read_card', assetName: '洗手间', promptView: 'saved', promptSkill: 'missing' }))
    .toMatchObject({ status: 'prompt_unavailable' })
  expect(read).toMatchObject({ status: 'card_ready', assetId: room.id, editable: { zh: '明亮的内室。\n负向提示词：水印', en: 'A brightly lit room.\nNegative prompt: logos' },
    promptSource: { kind: 'asset_card' }, scope: { assetId: room.id }, prompt: original })
  const revised = '内室昏暗，暖灯映着冷光。\n负面提示词：过度曝光'
  const update = { action: 'update_card', assetId: room.id, version: read.version, edits: { zh: revised } }
  const concurrent = readDramaDocument(root, projectId)
  writeDramaDocument(root, projectId, concurrent.revision, { ...concurrent.document,
    generation: { [room.id]: { status: 'idle', history: [] }, [other.id]: { status: 'running', history: [] } } })
  expect(await run(update)).toMatchObject({ status: 'card_updated', assetId: room.id, changed: true, languages: ['zh'], promptSource: { kind: 'asset_card' } })
  const document = readDramaDocument(root, projectId).document as unknown as LibraryDocument
  const changed = document.library.assets[0]
  expect(changed).toEqual({ ...room, prompt: original.replace('明亮的内室。\n负向提示词：水印', revised) })
  expect(document.library.assets[1]).toEqual(other)
  expect(readSavedGenerationPrompt(document, changed, { kind: 'asset' }, 'zh').prompt).toBe(revised)
  expect(readSavedGenerationPrompt(document, changed, { kind: 'asset' }, 'en').prompt).toBe('A brightly lit room.\nNegative prompt: logos')
  expect(readSavedGenerationPrompt(document, changed, { kind: 'skill', id: 'skill-a' }, 'en').prompt).toBe(writing.prompt)
  expect(document.preparedImageWritingBySkill?.[room.id]?.['skill-a']).toEqual(writing)
  expect(document.generation[room.id]).toEqual({ status: 'idle', history: [] })
  expect(document.generation[other.id]).toEqual({ status: 'running', history: [] })
  expect(readSkillDraft(root, projectId, 'library')).toEqual(originalPreview)
  expect(await run(update)).toMatchObject({ status: 'version_conflict', read: { action: 'read_card', assetId: room.id } })
})

it('requires a single real target, scoped read and unchanged project/writing source for a direct save', async () => {
  const before = readDramaDocument(root, projectId)
  const cards = [card('hall-one'), card('hall-two')].map((asset, i) => ({ ...asset, name: '大厅', variant: String(i), prompt: 'original' }))
  writeDramaDocument(root, projectId, before.revision, { ...before.document, library: { ...library, assets: cards } })
  expect(await run({ action: 'read_card', assetName: '大厅' })).toMatchObject({ status: 'asset_selection_required',
    choices: [{ id: 'hall-one' }, { id: 'hall-two' }] })
  expect(await run({ action: 'read_card', assetId: 'guessed' })).toMatchObject({ status: 'asset_selection_required', choices: [] })
  const read = await run({ action: 'read_card', assetId: 'hall-one' })
  const update = { action: 'update_card', assetId: 'hall-one', version: read.version, edits: { original: 'cooler light' } }
  expect(await run({ ...update, assetId: 'hall-two' })).toMatchObject({ status: 'version_conflict' })
  await expect(run({ ...update, edits: { en: 'wrong slot' } })).rejects.toThrow('editable')
  await expect(run({ ...update, assetName: '大厅' })).rejects.toThrow('assetId')
  const file = path.join(root, 'writers', 'ksrmj.md')
  fs.appendFileSync(file, '\n新版写词规则')
  expect(await run(update)).toMatchObject({ status: 'version_conflict', read: { assetId: 'hall-one' } })
  const again = await run({ action: 'read_card', assetId: 'hall-one' })
  const current = readDramaDocument(root, projectId)
  writeDramaDocument(root, projectId, current.revision, { ...current.document, importedScript: '来源已更新' })
  expect(await run({ ...update, version: again.version })).toMatchObject({ status: 'version_conflict' })
  expect((readDramaDocument(root, projectId).document!.library as DramaLibrary).assets).toEqual(cards)
})

it('stops writing Skill reads at the exact page boundary, including cursors from older clients', async () => {
  const skill = path.join(root, 'writers', 'ksrmj.md')
  const source = fs.readFileSync(skill, 'utf8').padEnd(16000, '字')
  fs.writeFileSync(skill, source)
  const read = (offset?: number) => run({ action: 'material', path: 'SKILL.md', offset })
  const page = await read()
  expect(page).toMatchObject({ text: source, complete: true })
  expect(page).not.toHaveProperty('nextOffset')
  const eof = await read(source.length)
  expect(eof).toMatchObject({ complete: true, text: '' })
  expect(eof).not.toHaveProperty('nextOffset')
  await expect(read(source.length + 1)).rejects.toThrow('读取位置')
  expect(await read(0)).toEqual(page)
})

it('pages large card inputs and the library directory without dropping references or mixing project revisions', async () => {
  const current = readDramaDocument(root, projectId)
  const prompt = '保留铜器磨损细节🌧'.repeat(3500)
  const assets = [ { ...card('钟/甲'), prompt, sourcePrompt: prompt }, ...Array.from({ length: 100 }, (_, n) => card('道具' + n)) ]
  writeDramaDocument(root, projectId, current.revision, { ...current.document, library: { ...library, assets } })
  const read = await run({ action: 'read' })
  const cards = read.assets as Array<{ contextMaterial?: { path: string }; currentPrompt?: string }>
  const index = read.availableMaterial as { path: string; count: number }
  expect(index.count).toBe(101)
  expect(read.available).toBeUndefined()
  expect(read.nextOffset).toBe(5)
  expect(read.guidance).not.toContain('人物底图')
  expect(JSON.stringify(read)).not.toContain('保留铜器磨损细节')
  expect(JSON.stringify(read)).not.toContain('道具99')
  expect(cards[1].currentPrompt).toBe('')
  const path = cards[0].contextMaterial!.path
  const material = async (path: string, offset = 0) => run({ action: 'material', path, offset })
  const readComplete = async (resource: string) => {
    let joined = ''
    for (;;) {
      const part = await material(resource, joined.length)
      const text = String(part.text)
      expect(text.length).toBeGreaterThan(0)
      expect(text.length).toBeLessThanOrEqual(6000)
      expect(text).not.toMatch(/[\uD800-\uDBFF]$/u)
      joined += text
      if (part.complete) {
        expect(part).not.toHaveProperty('nextOffset')
        return JSON.parse(joined)
      }
      expect(part.nextOffset).toBe(joined.length)
    }
  }
  expect(await readComplete(path)).toMatchObject({ id: '钟/甲', currentPrompt: prompt, references: [], uses: [], states: [] })
  expect(await readComplete(index.path)).toHaveLength(101)
  expect((await run({ action: 'read', offset: 5 })).version).toBe(read.version)
  const latest = readDramaDocument(root, projectId)
  writeDramaDocument(root, projectId, latest.revision, { ...latest.document, library })
  await expect(material(path, 16000)).rejects.toThrow('重新 read')
  await expect(material(index.path)).rejects.toThrow('重新 read')
})
