import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { SavedGenerationPrompts as PromptEditor } from './SavedGenerationPrompts'
import { AssetPromptLanguages } from './AssetPromptLanguages'
import { inspectDramaPromptText } from '../../../electron/shared/drama/promptLanguage'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import { readSavedGenerationPrompt, updateSavedGenerationPromptDraft, type SavedGenerationPromptDrafts, type SavedGenerationPromptSource } from './savedGenerationPromptDraft'

function SavedGenerationPrompts(props: { assets: DramaAsset[]; doc: LibraryDocument; source: SavedGenerationPromptSource; drafts?: SavedGenerationPromptDrafts }) {
  return <PromptEditor drafts={{}} onDraftsChange={() => {}} {...props} />
}

const card: DramaAsset = { id: 'coat', name: '风衣', canonicalName: '风衣', category: 'prop',
  prompt: '中文：灰色风衣。\nEnglish: A grey coat.', sourcePrompt: '旧词', sourceName: '风衣', subject: '', subjectId: '',
  variant: '', scope: '', isLead: false, archived: false, usages: [], states: [], dependencies: [] }
const doc: LibraryDocument = { version: 1, layout: {}, generation: {}, library: { version: 1, title: '雨天', assets: [card], scenes: [] },
  preparedImageWritingBySkill: { coat: { 'local:photo': { prompt: '中文：雨水打在风衣上。\nEnglish: Raindrops on the coat.',
    promptSkillId: 'local:photo', profile: { mode: 'external', source: '摄影', fingerprint: '1' } } } } }

it('shows the stored result for the resolved writing Skill without preparing a new prompt', () => {
  const html = renderToStaticMarkup(<SavedGenerationPrompts assets={[card]} doc={doc} source={{ kind: 'skill', id: 'local:photo' }} />)
  expect(html).toContain('Skill 成品 · 摄影')
  expect(html).not.toContain('资产卡原文')
  expect(html).toContain('中文原文')
  expect(html).toContain('英文原文')
  expect(html).toContain('>雨水打在风衣上。</textarea>')
  expect(html).not.toMatch(/\breadonly=""/i)
  expect(html).not.toContain('负向')
  expect(html).toContain('aria-label="复制已保存的提示词"')
  expect(html.match(/<textarea/g)).toHaveLength(1)
  expect(html).toContain('本次使用中文版')
  expect(html).not.toContain('本次发送')
})

const originalProfile = { mode: 'external' as const, source: 'ksrmj', fingerprint: 'p' }
const imported: LibraryDocument = { ...doc, skillSource: { skillId: 'master', version: '1', sha256: '',
  promptSource: 'ksrmj', promptSkillId: 'writing-dir:original', script: '', sourceChecked: true, html: '',
  raw: { meta: { prompt_profile: originalProfile }, assets: { 道具资产: [['风衣', '1', card.sourcePrompt]] } } } }
function readSkill(id?: string, asset = card, document = imported) {
  return renderToStaticMarkup(<SavedGenerationPrompts assets={[asset]} doc={document} source={{ kind: 'skill', id }} />)
}

it.each([undefined, '', 'writing-dir:other'])('keeps an unwritten or unresolved source empty (%s)', id => {
  const html = readSkill(id, { ...card, statePrompts: [{ label: '旧版', prompt: '旧正词', negativePrompt: '旧负词' }] })
  expect(html).toContain('还没有为这项资产保存提示词')
  for (const unrelated of ['textarea', '复制', '英文原文', 'ksrmj', '旧正词', '旧负词']) expect(html).not.toContain(unrelated)
})

it('distinguishes a draft from saved Skill text and explains an unspecified outfit', () => {
  const use = { sceneId: '02', sceneName: '庄园', fragment: '', roleKey: 'A', roleName: '林', fit: '衣服款式未交代。', state: '无' }
  const look: DramaAsset = { ...card, category: 'character', sourcePrompt: '', prompt: '', usages: [use],
    dependencies: [{ sourceId: 'base', sourceName: '原型', editPrompt: '', editKind: 'wardrobe' }] }
  expect(readSkill('new', look)).toContain('剧本未写明服装细节')
  const ready = { ...look, usages: [{ ...use, fit: '灰色风衣' }] }
  expect(readSkill('new', ready)).toContain('已有剧本造型要求')
  expect(readSkill('local:photo', ready)).toContain('Skill 成品 · 摄影')
  expect(readSkill('local:photo', ready)).not.toContain('已有剧本造型要求')
})

it('uses the original card body only for its verified legacy binding and keeps manual edits in direct mode', () => {
  const signed = readSkill('writing-dir:original')
  expect(signed).toContain('资产卡原文 · ksrmj')
  expect(signed).toContain('>旧词</textarea>')
  expect(signed).not.toContain('已手动编辑')
  const direct = renderToStaticMarkup(<SavedGenerationPrompts assets={[card]} doc={imported} source={{ kind: 'asset' }} />)
  expect(direct).toContain('>灰色风衣。</textarea>')
  expect(direct).toContain('已手动编辑')
  expect(readSkill('writing-dir:original', { ...card, canonicalName: '后加的资产' })).not.toContain('textarea')
  expect(readSkill('writing-dir:original', { ...card, writingProfile: { ...originalProfile, fingerprint: 'other' } })).not.toContain('textarea')
})

it('uses an explicit per-card Skill ID before a document default with the same name', () => {
  const asset = { ...card, writingProfile: { ...originalProfile, promptSkillId: 'writing-dir:second' } }
  expect(readSkill('writing-dir:second', asset)).toContain('>旧词</textarea>')
  expect(readSkill('writing-dir:original', asset)).not.toContain('textarea')
})

it('retains single-language originals and distinguishes an empty selection from an unwritten card', () => {
  const prompt = 'A black coat in the rain.'
  const show = (assets: DramaAsset[]) => renderToStaticMarkup(<SavedGenerationPrompts assets={assets} doc={doc} source={{ kind: 'asset' }} />)
  expect(show([{ ...card, prompt }])).toContain('>' + prompt + '</textarea>')
  expect(show([{ ...card, prompt }])).not.toContain('中文原文')
  expect(show([{ ...card, prompt: '' }])).toContain('还没有保存提示词')
  expect(show([])).toBe('')
})

it('offers separate reading for an unlabelled bilingual card in both inspectors', () => {
  const zh = '灰色风衣挂在窗边的衣架上，背后是一面白墙。落在衣领上的雨水顺着缝线流向袖口。'
  const en = 'The grey coat hangs on a rail by the window against a white wall. Rainwater follows the stitching from its collar to the cuffs.'
  const prompt = zh + '\n\n' + en
  const saved = renderToStaticMarkup(<SavedGenerationPrompts assets={[{ ...card, prompt }]} doc={doc} source={{ kind: 'asset' }} />)
  const inspector = renderToStaticMarkup(<AssetPromptLanguages versions={inspectDramaPromptText(prompt)} editing={false} edit={() => {}} />)
  for (const html of [saved, inspector]) {
    expect(html).toContain(zh)
    expect(html).not.toContain(en)
    expect(html).toContain('英文原文')
  }
  expect(saved).toContain('可选用任一版生成')
  expect(inspector).toContain('给两段分别标上')
})

it('keeps the chosen sending language visible when reading a different version', () => {
  const source = { kind: 'skill' as const, id: 'local:photo' }
  const row = readSavedGenerationPrompt(doc, card, source, 'en')
  const drafts = updateSavedGenerationPromptDraft({}, row, { prompt: 'A manually adjusted coat.' })
  const html = renderToStaticMarkup(<SavedGenerationPrompts assets={[card]} doc={doc} source={source} drafts={drafts} />)
  expect(html).toContain('本次发送 · 英文')
  expect(html).toContain('>雨水打在风衣上。</textarea>')
  expect(html).toContain('本次使用中文版')
})

it('reopens the active draft language in a generation plan even when the project default is different', () => {
  const source = { kind: 'skill' as const, id: 'local:photo' }
  const row = readSavedGenerationPrompt(doc, card, source, 'zh')
  const drafts = updateSavedGenerationPromptDraft({}, row, { prompt: '湿润的风衣。' })
  const html = renderToStaticMarkup(<PromptEditor assets={[card]} doc={{ ...doc, imagePromptLanguage: 'en' }}
    source={source} drafts={drafts} onDraftsChange={() => {}} submissions={new Map()} />)
  expect(html).toContain('本次发送 · 中文')
  expect(html).toContain('>湿润的风衣。</textarea>')
  expect(html).toContain('英文原文')
})

it('uses one editor for a resolved Skill submission and keeps later edits in it', () => {
  const source = { kind: 'skill' as const, id: 'local:photo' }
  const row = readSavedGenerationPrompt(doc, card, source, 'en')
  const writing = { prompt: 'Coat under daylight.', negativePrompt: 'glare', profile: originalProfile }
  const show = (drafts: SavedGenerationPromptDrafts) => renderToStaticMarkup(<PromptEditor
    assets={[card]} doc={doc} source={source} drafts={drafts} onDraftsChange={() => {}}
    submissions={new Map([[card.id, { writing }]])} />)
  const resolved = show({})
  expect(resolved.match(/<textarea/g)).toHaveLength(1)
  expect(resolved).toContain('>Coat under daylight.\n\nNegative prompt: glare</textarea>')
  expect(resolved).not.toContain('Raindrops on the coat.')
  const edited = show(updateSavedGenerationPromptDraft({}, row, { prompt: 'Coat under moonlight.' }))
  expect(edited.match(/<textarea/g)).toHaveLength(1)
  expect(edited).toContain('>Coat under moonlight.</textarea>')
  expect(edited).not.toContain('glare')
})

it('keeps a cleared draft editable and exposes restore for the whole prompt', () => {
  const source = { kind: 'asset' as const }
  const row = readSavedGenerationPrompt(doc, card, source, 'zh')
  const drafts = updateSavedGenerationPromptDraft({}, row, { prompt: '', negativePrompt: undefined })
  const html = renderToStaticMarkup(<SavedGenerationPrompts assets={[card]} doc={doc} source={source} drafts={drafts} />)
  expect(html).toContain('恢复原文')
  expect(html).toContain('请填写提示词')
  expect(html).not.toContain('负向')
  expect(html).not.toMatch(/\breadonly=""/i)
})

it('combines an old saved exclusion once and keeps it deleted when editing the unified prompt', () => {
  const source = { kind: 'skill' as const, id: 'local:ink' }
  const original = { prompt: '灰色风衣', negativePrompt: '高光', profile: originalProfile, promptSkillId: source.id }
  const saved = { ...doc, preparedImageWriting: { [card.id]: original } }
  const row = readSavedGenerationPrompt(saved, card, source, 'zh')
  const show = (drafts?: SavedGenerationPromptDrafts) => renderToStaticMarkup(
    <SavedGenerationPrompts assets={[card]} doc={saved} source={source} drafts={drafts ?? {}} />)
  expect(show()).toContain('>灰色风衣\n\nNegative prompt: 高光</textarea>')
  expect(show().match(/<textarea/g)).toHaveLength(1)
  const edited = updateSavedGenerationPromptDraft({}, row, { prompt: '灰色风衣', negativePrompt: undefined })
  expect(show(edited)).toContain('>灰色风衣</textarea>')
  expect(show(edited)).not.toContain('高光')
  expect(show(updateSavedGenerationPromptDraft(edited, row))).toContain('>灰色风衣\n\nNegative prompt: 高光</textarea>')
  expect(original.negativePrompt).toBe('高光')
})

it.each(['running', 'recoverable'] as const)('keeps prompts read-only while a %s task still has a run ID', status => {
  const running = { ...doc, generation: { [card.id]: { status, history: [], runId: 'current-run' } } }
  const source = { kind: 'asset' as const }
  const row = readSavedGenerationPrompt(doc, card, source, 'zh')
  const drafts = updateSavedGenerationPromptDraft({}, row, { prompt: '尚未提交的词' })
  const html = renderToStaticMarkup(<SavedGenerationPrompts assets={[card]} doc={running} source={source} drafts={drafts} />)
  expect(html.match(/\breadonly=""/gi)).toHaveLength(1)
  expect(html).not.toContain('负向')
  expect(html).toContain('原任务沿用提交时的用词')
  expect(html).not.toContain('本次使用中文版')
  expect(html).not.toContain('尚未提交的词')
})

it('opens the saved prompt immediately and leaves unused Skills empty', () => {
  const render = (id?: string) => renderToStaticMarkup(<PromptEditor compact assets={[card]} doc={doc}
    source={{ kind: 'skill', id }} drafts={{}} onDraftsChange={() => {}} />)
  expect(render()).toBe('')
  expect(render('local:other')).toBe('')
  const saved = render('local:photo')
  expect(saved).toContain('<div class="studio-saved">')
  expect(saved).not.toContain('<details')
  expect(saved).toContain('已保存的提示词')
  expect(saved).toContain('>雨水打在风衣上。</textarea>')
  expect(saved).not.toContain(card.sourcePrompt)
})
