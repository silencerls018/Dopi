import type { LibraryDocument } from './librarySession'
import { templateSource } from '../../../electron/shared/drama/importedPromptProfile'
import { assetNeedsWriting, type DramaAsset } from './model'
import type { DramaWritingSkillInventory } from '../../../electron/shared/dramaSkill'
import { storedSkillSources } from './generationWriting'
import { cardWritingProfile, readSavedGenerationPrompt, activeSavedGenerationPromptLanguage, type SavedGenerationPromptDrafts } from './savedGenerationPromptDraft'

export const existing = { value: 'asset:existing-prompts', label: '直接使用资产卡现有提示词' }
export { templateSource }

/** A new project can fill an empty card without rewriting the rest of the batch. */
export function overviewWritingMode(inventory: Pick<DramaWritingSkillInventory, 'hasWritingSelection' | 'inheritedFromImport'>,
  assets: readonly DramaAsset[], ids: readonly string[], chosen: boolean, restored?: boolean): 'existing' | 'missing' | 'project' {
  if (chosen) return 'project'
  if (restored === false) return 'existing'
  if (inventory.hasWritingSelection && !inventory.inheritedFromImport) return 'project'
  const selected = new Set(ids)
  return assets.some(asset => selected.has(asset.id) && assetNeedsWriting(asset)) ? 'missing' : 'existing'
}

export function assetPromptSources(doc: LibraryDocument, asset: DramaAsset) {
  const { sources, recent } = storedSkillSources(doc, asset.id)
  const profile = cardWritingProfile(doc, asset)
  const cardId = profile?.promptSkillId ?? (profile?.mode === 'builtin' ? '' : undefined)
  const template = profile?.mode === 'external' && cardId === undefined ? profile.source || '自定义模板' : undefined
  if (profile && cardId !== undefined) sources.set(cardId, profile.mode === 'builtin' ? '总表内置规范' : profile.source)
  const changed = asset.prompt !== asset.sourcePrompt && !!asset.prompt.trim()
  const state = asset.statePrompts?.[0]?.label ?? ''
  const selected = asset.studio?.choices[JSON.stringify(state)]
  for (const item of Object.values(asset.studio?.texts ?? {})) {
    if (item.state === state && item.skill !== existing.value && item.skill !== templateSource && item.text.trim()) sources.set(item.skill, item.label)
  }
  const active = selected !== undefined && sources.has(selected) ? selected : undefined
  const preferred = active ?? (changed ? existing.value : recent ?? cardId ?? (template ? templateSource : sources.keys().next().value))
  return { sources, template, preferred, cardId }
}

/** A valid, unfinished edit wins over a newer project default. An obsolete draft
 * signature must not reopen an empty source and hide the newly accepted card. */
export function initialPromptSource(doc: LibraryDocument, asset: DramaAsset, draft: {
  selection?: string; outfitNotes?: Record<string, string>; assetPromptDrafts?: Record<string, string>
  savedPromptDrafts?: SavedGenerationPromptDrafts
}, fallback: string) {
  const record = doc.generation[asset.id]
  if (record?.runId && (record.status === 'running' || record.status === 'recoverable')) return fallback
  const { selection, savedPromptDrafts } = draft
  if (draft.outfitNotes?.[asset.id]?.trim()) return selection ?? fallback
  if (selection === existing.value && draft.assetPromptDrafts?.[asset.id] !== undefined) return selection
  const { sources, preferred, template } = assetPromptSources(doc, asset)
  if (savedPromptDrafts && Object.keys(savedPromptDrafts).length) {
    for (const id of new Set([selection, ...sources.keys(), template && templateSource, existing.value])) {
      if (id === undefined) continue
      const source = id === existing.value ? { kind: 'asset' as const } :
        id === templateSource ? { kind: 'template' as const } : { kind: 'skill' as const, id }
      const row = readSavedGenerationPrompt(doc, asset, source, doc.imagePromptLanguage ?? 'en')
      if (row.hasSaved && activeSavedGenerationPromptLanguage(row, savedPromptDrafts)) return id
    }
  }
  return preferred ?? fallback
}

/** Adopting a new version supersedes the prepared cache for that writer only.
 * Other writers and all actual image receipts remain available. */
export function afterPromptAdoption(doc: LibraryDocument, ids: string[], writerId?: string) {
  if (!doc.preparedImageWriting && !doc.preparedImageWritingBySkill) return doc
  const latest = { ...doc.preparedImageWriting }
  const stored = { ...doc.preparedImageWritingBySkill }
  for (const id of ids) {
    const recent = latest[id]
    const versions = { ...stored[id] }
    if (recent?.promptSkillId !== undefined) versions[recent.promptSkillId] ??= recent
    if (writerId !== undefined) delete versions[writerId]
    delete latest[id]
    if (Object.keys(versions).length) stored[id] = versions
    else delete stored[id]
  }
  return { ...doc, preparedImageWriting: latest, preparedImageWritingBySkill: stored }
}
