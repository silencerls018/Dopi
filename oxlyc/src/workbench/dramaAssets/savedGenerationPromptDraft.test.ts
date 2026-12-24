import { expect, it } from 'vitest'
import type { DramaAsset } from './model'
import type { LibraryDocument } from './librarySession'
import { resolveDramaImageWriting } from './generationWriting'
import { activeSavedGenerationPromptLanguage, activeSavedGenerationPromptWriting, readSavedGenerationPrompt, reusableSavedSkillWriting, savedGenerationPromptText,
  selectSavedGenerationPromptLanguage, updateSavedGenerationPromptDraft, type SavedGenerationPromptDrafts } from './savedGenerationPromptDraft'

const card: DramaAsset = { id: 'coat', name: '风衣', canonicalName: '风衣', category: 'prop', prompt: '卡片手改', sourcePrompt: '原卡片词',
  sourceName: '风衣', subject: '', subjectId: '', variant: '', scope: '', isLead: false, archived: false, usages: [], states: [], dependencies: [] }
const profile = { mode: 'external' as const, source: '杂志', fingerprint: 'archive', promptSkillId: 'user:photo' }
const photo = { kind: 'skill' as const, id: 'user:photo' }, direct = { kind: 'asset' as const }
const saved = { prompt: '中文：雨水打在风衣上。\nEnglish: Raindrops on the coat.', negativePrompt: '中文：水印\nEnglish: Watermark', profile, promptSkillId: photo.id }
const doc: LibraryDocument = { version: 1, layout: {}, generation: {}, imagePromptLanguage: 'en',
  library: { version: 1, title: '雨天', assets: [card], scenes: [] },
  preparedImageWritingBySkill: { [card.id]: { [photo.id]: saved } } }

it('reuses the matching card without a draft, and never treats it as a new writer result', () => {
  const asset = { ...card, writingProfile: profile,
    sourcePrompt: '中文：雨中的风衣。\n负向提示词：杂点\nEnglish: A coat in the rain.\nNegative prompt: noise' }
  const fromCard = { ...doc, preparedImageWritingBySkill: undefined }
  const original = reusableSavedSkillWriting(fromCard, asset, photo.id, true)!
  expect(original.prompt).toBe(asset.sourcePrompt)
  expect(original.promptSkillId).toBeUndefined()
  expect(resolveDramaImageWriting(original, 'en')).toMatchObject({ prompt: 'A coat in the rain.\nNegative prompt: noise', profile })
  expect(resolveDramaImageWriting(original, 'zh').prompt).toBe('雨中的风衣。\n负向提示词：杂点')
  expect(reusableSavedSkillWriting(fromCard, asset, 'user:other', true)).toBeUndefined()
  expect(reusableSavedSkillWriting(fromCard, asset, '', true)).toBeUndefined()
  expect(reusableSavedSkillWriting(fromCard, { ...asset, sourcePrompt: '' }, photo.id, true)).toBeUndefined()
  expect(reusableSavedSkillWriting(doc, asset, photo.id, true)).toEqual(saved)
})

it('keeps explicit language choices and edits separate from the automatically reusable text', () => {
  const zh = readSavedGenerationPrompt(doc, card, photo, 'zh')
  const en = readSavedGenerationPrompt(doc, card, photo, 'en')
  expect(zh).toMatchObject({ prompt: '雨水打在风衣上。', negativePrompt: '水印', bilingual: true, inferred: false, label: 'Skill 成品 · 杂志' })
  expect(activeSavedGenerationPromptWriting(doc, card, photo, {})).toBeUndefined()
  let drafts = updateSavedGenerationPromptDraft({}, zh, { prompt: '湿透的衣摆。' })
  const writing = () => activeSavedGenerationPromptWriting(doc, card, photo, drafts)
  expect(writing()).toMatchObject({ prompt: '湿透的衣摆。', negativePrompt: '', promptLanguage: 'zh', editedFrom: profile })
  expect(savedGenerationPromptText(en, drafts)).toEqual({ prompt: 'Raindrops on the coat.', negativePrompt: 'Watermark', modified: false })
  expect(activeSavedGenerationPromptLanguage(en, drafts)).toBe('zh')
  drafts = selectSavedGenerationPromptLanguage(drafts, en)
  expect(writing()).toMatchObject({ prompt: 'Raindrops on the coat.', negativePrompt: 'Watermark', profile })
  drafts = updateSavedGenerationPromptDraft(drafts, en, { prompt: 'Raindrops on the coat.' })
  expect(writing()).toMatchObject({ negativePrompt: '', promptLanguage: 'en', profile: { mode: 'asset' } })
  drafts = updateSavedGenerationPromptDraft(drafts, en, { prompt: '' })
  expect(writing()).toMatchObject({ prompt: '', negativePrompt: '' })
  drafts = updateSavedGenerationPromptDraft(drafts, en)
  expect(writing()).toMatchObject({ prompt: '湿透的衣摆。', negativePrompt: '' })
  drafts = updateSavedGenerationPromptDraft(drafts, zh)
  expect(writing()).toBeUndefined()
  expect(doc.preparedImageWritingBySkill?.[card.id][photo.id]).toEqual(saved)
})

it('isolates a manually supplied empty-source prompt from other assets, duplicate writer names, and original changes', () => {
  const second = { kind: 'skill' as const, id: 'local:other' }
  const empty = readSavedGenerationPrompt(doc, card, second, 'zh')
  expect(empty).toMatchObject({ hasSaved: false, prompt: '', negativePrompt: '' })
  const drafts = updateSavedGenerationPromptDraft({}, empty, { prompt: '仅此来源的本次词' })
  expect(activeSavedGenerationPromptWriting(doc, card, second, drafts)?.prompt).toBe('仅此来源的本次词')
  for (const source of [direct, photo, { kind: 'skill' as const, id: '' }, { kind: 'skill' as const }]) {
    expect(activeSavedGenerationPromptWriting(doc, card, source, drafts)).toBeUndefined()
  }
  expect(activeSavedGenerationPromptWriting(doc, { ...card, id: 'other' }, second, drafts)).toBeUndefined()
  const changed: LibraryDocument = { ...doc, preparedImageWritingBySkill: { coat: {
    [second.id]: { ...saved, profile: { ...profile, promptSkillId: second.id }, promptSkillId: second.id },
  } } }
  expect(activeSavedGenerationPromptWriting(changed, card, second, drafts)).toBeUndefined()
  const original = readSavedGenerationPrompt(doc, card, photo, 'en')
  const originalEdits = updateSavedGenerationPromptDraft({}, original, { prompt: 'Waiting in the rain.' })
  const negativeChanged = { ...doc, preparedImageWritingBySkill: { coat: { [photo.id]: { ...saved, negativePrompt: 'lens flare' } } } }
  expect(activeSavedGenerationPromptWriting(negativeChanged, card, photo, originalEdits)).toBeUndefined()
})

it('uses the chosen reading version for an unlabelled pair and leaves untapped ambiguous instructions whole', () => {
  const zh = '灰色风衣挂在窗边的衣架上，背后是一面白墙。落在衣领上的雨水顺着缝线流向袖口。'
  const en = 'The grey coat hangs on a rail by the window against a white wall. Rainwater follows the stitching from its collar to the cuffs.'
  const asset = { ...card, prompt: zh + '\n\n' + en }
  const row = readSavedGenerationPrompt(doc, asset, direct, 'zh')
  expect(row).toMatchObject({ prompt: zh, inferred: true, bilingual: true })
  const published = { ...asset, id: 'published', writingProfile: profile, sourcePrompt: asset.prompt }
  expect(reusableSavedSkillWriting(doc, published, photo.id, true)).toMatchObject({ prompt: en, promptLanguage: 'en' })
  expect(reusableSavedSkillWriting(doc, published, photo.id, false)?.prompt).toBe(asset.prompt)
  expect(activeSavedGenerationPromptWriting(doc, asset, direct, {})).toBeUndefined()
  const adopt = selectSavedGenerationPromptLanguage({}, row)
  expect(resolveDramaImageWriting(activeSavedGenerationPromptWriting(doc, asset, direct, adopt)!, 'en'))
    .toMatchObject({ prompt: zh, promptLanguage: 'zh' })
  const mixed = { ...asset, prompt: zh + '\n\nAdd a warm practical light behind the coat and keep the shadows close to the window.' }
  const ambiguous = readSavedGenerationPrompt(doc, mixed, direct, 'zh')
  expect(ambiguous).toMatchObject({ bilingual: false, prompt: mixed.prompt })
  const unsafe = reusableSavedSkillWriting(doc, { ...published, sourcePrompt: mixed.prompt }, photo.id, true)
  expect(() => resolveDramaImageWriting(unsafe!, 'en')).toThrow('版本边界不清')
  expect(() => resolveDramaImageWriting({ prompt: mixed.prompt, profile }, 'en')).toThrow('版本边界不清')
})

it('shows the negative for its own version, including bundled fields and single-version negatives', () => {
  const asset = { ...card, prompt: '中文：旅客望向站台。\n负向提示词：水印、杂点\nEnglish: A passenger looks towards the platform.' }
  const zh = readSavedGenerationPrompt(doc, asset, direct, 'zh')
  const en = readSavedGenerationPrompt(doc, asset, direct, 'en')
  expect(zh).toMatchObject({ prompt: '旅客望向站台。\n负向提示词：水印、杂点', negativePrompt: '' })
  expect(en).toMatchObject({ prompt: 'A passenger looks towards the platform.', negativePrompt: '' })
  const skillDoc = { ...doc, preparedImageWritingBySkill: { coat: { [photo.id]: { ...saved, negativePrompt: undefined,
    prompt: 'FINAL PROMPT (English)\nA station.\nNEGATIVE PROMPT (English)\nhaze\n最终提示词（中文）\n车站。\n负向提示词（中文）\n雾霾' } } } }
  const row = readSavedGenerationPrompt(skillDoc, card, photo, 'en')
  expect(row).toMatchObject({ prompt: 'FINAL PROMPT:\nA station.\n\nNEGATIVE PROMPT:\nhaze', negativePrompt: '' })
  const prompt = 'A station.\n--no watermark'
  const edits: SavedGenerationPromptDrafts = JSON.parse(JSON.stringify(updateSavedGenerationPromptDraft({}, row, { prompt })))
  expect(activeSavedGenerationPromptWriting(skillDoc, card, photo, edits)).toMatchObject({ prompt, negativePrompt: '' })
})
