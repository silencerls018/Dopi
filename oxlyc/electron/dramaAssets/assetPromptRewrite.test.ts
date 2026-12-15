import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runAssetPromptRewrite } from './assetPromptRewrite'
import { WRITING_SELECTION_PATH } from '../shared/assetPromptRewriteTool'
import { readSkillDraft } from './draftStore'
import { readDramaDocument, writeDramaDocument } from './libraryStore'
import { listDirectoryWritingSkills, setWritingDirectory } from './writingDirectory'
import { removeProjectWritingSkill, setProjectPromptSkill } from './writingSettings'
import { importNativeCanvasSkill } from '../ai/nativeCanvas/skills'
import { promptReviewBasis, restorePromptReview, type PromptReview } from '../shared/drama/assetPromptReview'
import type { DramaAsset, DramaLibrary } from '../shared/drama/model'
import { readSavedGenerationPrompt } from '../../src/workbench/dramaAssets/savedGenerationPromptDraft'
import type { LibraryDocument } from '../../src/workbench/dramaAssets/librarySession'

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

it('asks before reading materials or saving candidates with an unresolved writer and accepts the chosen file ID', async () => {
  const dir = path.join(root, 'writers')
  fs.unlinkSync(path.join(root, '.oxlyc/drama-writing.json'))
  fs.copyFileSync(path.join(dir, 'ksrmj.md'), path.join(dir, 'ksrmj-2.md'))
  const [first, second] = listDirectoryWritingSkills()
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

it('reads a named card and updates exactly its requested positive language in the inspector and direct generation source', async () => {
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
  expect(read).toMatchObject({ status: 'card_ready', assetId: room.id, editable: { zh: '明亮的内室。', en: 'A brightly lit room.' },
    promptSource: { kind: 'asset_card' }, scope: { assetId: room.id }, prompt: original })
  const update = { action: 'update_card', assetId: room.id, version: read.version, edits: { zh: '内室昏暗，暖灯映着冷光。' } }
  const concurrent = readDramaDocument(root, projectId)
  writeDramaDocument(root, projectId, concurrent.revision, { ...concurrent.document,
    generation: { [room.id]: { status: 'idle', history: [] }, [other.id]: { status: 'running', history: [] } } })
  expect(await run(update)).toMatchObject({ status: 'card_updated', assetId: room.id, changed: true, languages: ['zh'], promptSource: { kind: 'asset_card' } })
  const document = readDramaDocument(root, projectId).document as unknown as LibraryDocument
  const changed = document.library.assets[0]
  expect(changed).toEqual({ ...room, prompt: original.replace('明亮的内室。', '内室昏暗，暖灯映着冷光。') })
  expect(document.library.assets[1]).toEqual(other)
  expect(readSavedGenerationPrompt(document, changed, { kind: 'asset' }, 'zh').prompt).toBe('内室昏暗，暖灯映着冷光。')
  expect(readSavedGenerationPrompt(document, changed, { kind: 'asset' }, 'en').prompt).toBe('A brightly lit room.')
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
      expect(part.nextOffset).toBe(joined.length)
      if (part.complete) return JSON.parse(joined)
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
