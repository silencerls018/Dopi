import { dramaPromptReadingVersions, inspectDramaPromptText, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { wardrobePromptIssue } from '../../../electron/shared/drama/wardrobeContext'
import { dramaWritingSource, savedDramaSkillPrompt, type DramaImageWriting, type ImagePromptText } from './generationWriting'
import { withoutWritingReport } from '../../../electron/shared/drama/writingReport'
import { inspectImagePrompt } from './imagePromptSelection'
import { imagePromptBody } from './imagePromptBody'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import type { PromptProfile } from './originalBreakdownMerge'
import { poolNames, sourceWritingProfile } from './promptRewrite'

export type SavedGenerationPromptSource = { kind: 'asset' } | { kind: 'skill'; id?: string }
type PromptFields = { prompt: string; negativePrompt: string }
export type SavedGenerationPromptDrafts = Record<string, {
  signature: string
  active: DramaPromptLanguage
  versions: Partial<Record<DramaPromptLanguage, PromptFields>>
}>

export function savedGenerationPromptKey(assetId: string, source: SavedGenerationPromptSource) {
  return JSON.stringify([assetId, source.kind, source.kind === 'skill' ? source.id : undefined])
}

function cardMatchesSkill(doc: LibraryDocument, asset: DramaAsset, profile: PromptProfile | undefined, id?: string) {
  if (id === undefined || !profile || !asset.sourcePrompt.trim()) return false
  const source = doc.skillSource
  if (!asset.writingProfile) {
    // Independently added cards can share a project's global profile. Confirm this exact asset row.
    const pools = source?.raw.assets as Record<string, unknown> | undefined
    const rows = pools?.[poolNames[asset.category]]
    if (!Array.isArray(rows) || !rows.some(row => Array.isArray(row) && row[0] === asset.canonicalName &&
      typeof row[2] === 'string' && row[2].trim() === asset.sourcePrompt.trim())) return false
  }
  if (profile.promptSkillId !== undefined) return profile.promptSkillId === id
  if (profile.mode === 'builtin') return id === ''
  // Older analyses recorded the binding on the document. Its global profile must also match this card.
  const meta = source?.raw.meta as { prompt_profile?: PromptProfile } | undefined
  const documentProfile = meta?.prompt_profile
  return !!id && !!profile.fingerprint && source?.promptSkillId === id && source.promptSource === profile.source &&
    documentProfile?.mode === profile.mode && documentProfile.source === profile.source && documentProfile.fingerprint === profile.fingerprint &&
    (documentProfile.promptSkillId === undefined || documentProfile.promptSkillId === id)
}

export function readSavedGenerationPrompt(doc: LibraryDocument, asset: DramaAsset, source: SavedGenerationPromptSource, language: DramaPromptLanguage) {
  const direct = source.kind === 'asset'
  const skill = direct ? undefined : savedDramaSkillPrompt(doc, asset.id, source.id)
  const profile = sourceWritingProfile(doc.skillSource?.raw, asset)
  const showCard = !skill && (direct || cardMatchesSkill(doc, asset, profile, source.id))
  const state = showCard ? asset.statePrompts?.[0] : undefined
  const cardText = direct ? asset.prompt : asset.sourcePrompt
  const fromCard = (value: string) => !direct && showCard ? withoutWritingReport(value) : value
  const rawPrompt = skill?.prompt ?? fromCard(showCard && cardText.trim() ? cardText : state?.prompt ?? '')
  const card = skill?.verbatimPromptFields
    ? { versions: { kind: 'single' as const, text: rawPrompt }, hasNegative: false, negativePrompt: undefined, issue: undefined }
    : inspectImagePrompt(rawPrompt)
  const editedCard = direct && asset.prompt !== asset.sourcePrompt
  const rawNegative = skill?.negativePrompt ?? (card.hasNegative || editedCard ? card.negativePrompt : state?.negativePrompt && fromCard(state.negativePrompt))
  const savedNegative = inspectDramaPromptText(rawNegative ?? '')
  const positive = card.issue ? { kind: 'ambiguous' as const, text: rawPrompt } : skill?.verbatimPromptFields ? card.versions : dramaPromptReadingVersions(card.versions)
  const negative = dramaPromptReadingVersions(savedNegative)
  const prompt = positive.kind === 'pair' ? positive[language] : positive.text
  const negativePrompt = negative.kind === 'pair' ? negative[language] : negative.text
  const cardLabel = ['资产卡原文', profile?.mode === 'builtin' ? '总表内置规范' : profile?.source,
    direct && asset.prompt !== asset.sourcePrompt && '已手动编辑'].filter(Boolean).join(' · ')
  const label = skill ? 'Skill 成品 · ' + dramaWritingSource(skill) : showCard ? cardLabel : ''
  const editedFrom = skill && skill.profile.mode !== 'asset' ? skill.profile : !direct && showCard ? profile : undefined
  // Keep the source text intact until the same language/negative-field checks
  // that run during preview. A card must not become a cached model receipt.
  const original: DramaImageWriting | undefined = skill ?? (!direct && showCard && profile
    ? { prompt: rawPrompt, negativePrompt: rawNegative, profile } : undefined)
  return {
    assetId: asset.id, language, label, original, hasSaved: !!(rawPrompt.trim() || rawNegative?.trim()),
    bilingual: positive.kind === 'pair' || negative.kind === 'pair',
    inferred: positive.kind === 'pair' && positive !== card.versions || negative !== savedNegative,
    prompt, negativePrompt, editedFrom,
    promptLanguage: positive.kind === 'pair' ? language : skill?.promptLanguage,
    key: savedGenerationPromptKey(asset.id, source),
    signature: JSON.stringify([skill ? 'skill' : showCard ? 'card' : 'empty', rawPrompt, rawNegative, skill?.profile ?? (showCard ? profile : undefined), skill?.promptLanguage]),
  }
}

export type SavedGenerationPrompt = ReturnType<typeof readSavedGenerationPrompt>

/** The inherited project Skill and an explicitly selected Skill share the same saved text. */
export function reusableSavedSkillWriting(doc: LibraryDocument, asset: DramaAsset, skillId: string, visible: boolean) {
  const row = readSavedGenerationPrompt(doc, asset, { kind: 'skill', id: skillId }, doc.imagePromptLanguage ?? 'en')
  const saved = row.original
  if (!saved?.prompt.trim() || wardrobePromptIssue(asset, saved.prompt, doc.library.assets)) return
  // A clearly separated, unlabelled pair can be adopted from the visible editor.
  // Never silently pick an inferred version in a project-wide background plan.
  if (row.inferred && visible) {
    return { ...saved, prompt: row.prompt, negativePrompt: row.negativePrompt, promptLanguage: row.promptLanguage }
  }
  return saved
}

function currentDraft(row: SavedGenerationPrompt, drafts: SavedGenerationPromptDrafts) {
  const entry = drafts[row.key]
  return entry?.signature === row.signature ? entry : undefined
}

export function activeSavedGenerationPromptLanguage(row: SavedGenerationPrompt, drafts: SavedGenerationPromptDrafts) {
  return currentDraft(row, drafts)?.active
}

export function savedGenerationPromptText(row: SavedGenerationPrompt, drafts: SavedGenerationPromptDrafts) {
  const version = currentDraft(row, drafts)?.versions[row.language]
  return version ? { ...version, modified: true } : { prompt: row.prompt, negativePrompt: row.negativePrompt, modified: false }
}

/** Adopting the version on screen is explicit. Reading a different tab leaves it alone. */
export function selectSavedGenerationPromptLanguage(drafts: SavedGenerationPromptDrafts, row: SavedGenerationPrompt): SavedGenerationPromptDrafts {
  const previous = currentDraft(row, drafts)
  if (previous?.active === row.language) return drafts
  return { ...drafts, [row.key]: { signature: row.signature, active: row.language, versions: previous?.versions ?? {} } }
}

export function updateSavedGenerationPromptDraft(drafts: SavedGenerationPromptDrafts, row: SavedGenerationPrompt, change?: Partial<ImagePromptText>): SavedGenerationPromptDrafts {
  const entry = currentDraft(row, drafts)
  const versions = { ...entry?.versions }
  if (change) {
    const base = versions[row.language] ?? row
    const prompt = change.prompt ?? base.prompt
    const negativePrompt = change.negativePrompt ?? ''
    if (imagePromptBody({ prompt, negativePrompt }) !== imagePromptBody(row)) {
      versions[row.language] = { prompt, negativePrompt }
      return { ...drafts, [row.key]: { signature: row.signature, active: row.language, versions } }
    }
  }
  if (!entry) return drafts
  delete versions[row.language]
  const other = row.language === 'en' ? 'zh' : 'en'
  if (versions[other] || entry.active === other) {
    return { ...drafts, [row.key]: { signature: row.signature, active: other, versions } }
  }
  const next = { ...drafts }
  delete next[row.key]
  return next
}

export function savedGenerationPromptWriting(row: SavedGenerationPrompt, drafts: SavedGenerationPromptDrafts): DramaImageWriting | undefined {
  if (activeSavedGenerationPromptLanguage(row, drafts) !== row.language) return
  const { prompt, negativePrompt, modified } = savedGenerationPromptText(row, drafts)
  return {
    prompt, negativePrompt, promptLanguage: row.promptLanguage, verbatimPromptFields: true,
    profile: !modified && row.editedFrom ? row.editedFrom : { mode: 'asset', source: modified ? '本次手动编辑' : '资产提示词', fingerprint: '' },
    ...(modified && row.editedFrom && { editedFrom: row.editedFrom }),
  }
}

export function activeSavedGenerationPromptWriting(doc: LibraryDocument, asset: DramaAsset, source: SavedGenerationPromptSource, drafts: SavedGenerationPromptDrafts) {
  const active = drafts[savedGenerationPromptKey(asset.id, source)]?.active
  if (!active) return
  return savedGenerationPromptWriting(readSavedGenerationPrompt(doc, asset, source, active), drafts)
}
