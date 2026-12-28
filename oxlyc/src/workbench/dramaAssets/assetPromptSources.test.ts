import { expect, it } from 'vitest'
import { afterPromptAdoption, assetPromptSources, existing, initialPromptSource, overviewWritingMode, templateSource } from './assetPromptSources'
import { readSavedGenerationPrompt, updateSavedGenerationPromptDraft } from './savedGenerationPromptDraft'
import { poolNames } from './promptRewrite'
import { storeDramaSkillPrompt } from './generationWriting'
import type { DramaAsset } from './model'
import type { LibraryDocument } from './librarySession'

const card: DramaAsset = { id: 'ticket', name: '车票', canonicalName: '车票', category: 'prop',
  prompt: '手绘车票', sourcePrompt: '手绘车票', sourceName: '车票', subject: '', subjectId: 'p',
  variant: '', scope: '', isLead: false, archived: false, usages: [], states: [], dependencies: [] }
const doc: LibraryDocument = { version: 1, layout: {}, generation: {},
  library: { version: 1, title: '雨天', assets: [card], scenes: [] } }
const photo = { mode: 'external' as const, source: '实拍', fingerprint: 'ink', promptSkillId: 'user:photo' }
const builtin = { mode: 'builtin' as const, source: '总表', fingerprint: 'table' }
const template = { mode: 'external' as const, source: '用户自定义模板', fingerprint: 'rules' }
const camera = { promptSkillId: photo.promptSkillId, profile: photo, prompt: 'A ticket in the rain.' }
const table = { promptSkillId: '', profile: builtin, prompt: '泛黄的车票' }
it('补图预览在未选 Skill 时只给缺词项写词，保留已有正文和显式选择', () => {
  const empty = { ...card, id: 'second', prompt: '', sourcePrompt: '' }
  const cards = [card, empty]
  const ids = cards.map(c => c.id)
  expect(overviewWritingMode({}, cards, ids, false)).toBe('missing')
  expect(overviewWritingMode({}, cards, [card.id], false)).toBe('existing')
  expect(overviewWritingMode({ hasWritingSelection: true, inheritedFromImport: true }, cards, ids, false)).toBe('missing')
  expect(overviewWritingMode({ hasWritingSelection: true }, cards, ids, false)).toBe('project')
  expect(overviewWritingMode({}, cards, ids, true)).toBe('project')
  expect(overviewWritingMode({}, cards, ids, false, true)).toBe('missing')
  expect(overviewWritingMode({}, cards, ids, false, false)).toBe('existing')
})

const choose = (document: LibraryDocument, asset: DramaAsset = card, draft: Parameters<typeof initialPromptSource>[2] = {}) =>
  initialPromptSource(document, asset, draft, 'project')

it('uses exact saved sources, including the empty built-in ID and an uninstalled user Skill', () => {
  const first = storeDramaSkillPrompt(doc, card.id, camera)
  const both = storeDramaSkillPrompt(first, card.id, table)
  expect(choose(first)).toBe(photo.promptSkillId)
  expect(choose({ ...first, preparedImageWriting: undefined })).toBe(photo.promptSkillId)
  expect(choose(both)).toBe('')
  expect(assetPromptSources(both, card).sources.get(photo.promptSkillId)).toBe('实拍')
  expect(choose(doc, { ...card, writingProfile: builtin })).toBe('')
  expect(choose(doc, { ...card, writingProfile: template })).toBe(templateSource)
  expect(choose(doc)).toBe('project')
})

it('shows the adopted text over a previous prepared result, preserving unrelated Skills and the previous document', () => {
  const both = storeDramaSkillPrompt(storeDramaSkillPrompt(doc, card.id, table), card.id, camera)
  const adopted = { ...card, writingProfile: photo }
  const next = afterPromptAdoption(both, [card.id], photo.promptSkillId)
  expect(choose(next, adopted)).toBe(photo.promptSkillId)
  const read = (id: string) => readSavedGenerationPrompt(next, adopted, { kind: 'skill', id }, 'en')
  expect(read(photo.promptSkillId).prompt).toBe(card.prompt)
  expect(read('').prompt).toBe(table.prompt)
  expect(both.preparedImageWriting?.ticket).toEqual(camera)
  const custom = afterPromptAdoption(both, [card.id])
  expect(choose(custom, { ...card, writingProfile: template })).toBe(templateSource)
  expect(custom.preparedImageWritingBySkill?.ticket?.[photo.promptSkillId]).toEqual(camera)
})

it('preserves a signed draft and manual edits but ignores a draft from an older version of the same source', () => {
  const both = storeDramaSkillPrompt(storeDramaSkillPrompt(doc, card.id, camera), card.id, table)
  const row = readSavedGenerationPrompt(both, card, { kind: 'skill', id: photo.promptSkillId }, 'zh')
  const draft = { selection: photo.promptSkillId, savedPromptDrafts: updateSavedGenerationPromptDraft({}, row, { prompt: '车票正面' }) }
  expect(choose(both, card, draft)).toBe(photo.promptSkillId)
  expect(choose(both, { ...card, prompt: '手改版' })).toBe(existing.value)
  const next = afterPromptAdoption(both, [card.id], photo.promptSkillId)
  expect(choose(next, { ...card, writingProfile: template }, draft)).toBe(templateSource)
  expect(choose(both, card, { selection: existing.value, assetPromptDrafts: { ticket: '' } })).toBe(existing.value)
})

it('recovers a legacy project binding only for a matching card, matching writer and matching fingerprint', () => {
  const legacy = { ...photo, promptSkillId: undefined }
  const source = { skillId: 'master', version: '1', sha256: '', script: '', sourceChecked: true, html: '',
    promptSkillId: photo.promptSkillId, promptSource: photo.source, raw: {
    assets: { [poolNames[card.category]]: [[card.canonicalName, '', card.sourcePrompt]] }, meta: { prompt_profile: legacy },
  } }
  const project = { ...doc, skillSource: source }
  expect(choose(project)).toBe(photo.promptSkillId)
  expect(choose(project, { ...card, canonicalName: '同名车票的另一张卡' })).toBe('project')
  expect(choose(project, { ...card, sourcePrompt: '旧稿', prompt: '旧稿' })).toBe('project')
  expect(choose(project, { ...card, writingProfile: { ...legacy, fingerprint: 'other' } })).toBe(templateSource)
})
