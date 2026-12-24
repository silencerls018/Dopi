import { includedProps } from '../../../electron/shared/drama/productionRules'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { directDramaImageWriting, rawDirectDramaImageWriting, type DramaReferenceOverrides } from './generationReferences'
import { dramaWritingSource, resolveDramaImageWriting, type DramaImageWriting } from './generationWriting'
import { inspectDramaSubmission, type DramaGenerationPreviewContext } from './generationPreviewSession'
import { readSavedGenerationPrompt, type SavedGenerationPromptSource } from './savedGenerationPromptDraft'
import { imagePromptBody } from './imagePromptBody'
import { verbatimDirection, type studioDirection } from './studioDirection'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'

type Options = {
  doc: LibraryDocument
  byId: Map<string, DramaAsset>
  language: DramaPromptLanguage
  activeDrafts: Record<string, string>
  notes: Record<string, string>
  outfitNotes: Record<string, string>
  batchOutfits: DramaReferenceOverrides
  batchReferences: DramaReferenceOverrides
  direction?: ReturnType<typeof studioDirection>
  studioAsset?: DramaAsset
  editingAssetText: boolean
  directDrafts: DramaGenerationPreviewContext['directDrafts']
  chosenSkill?: string
  savedSkillPrompts: Map<string, DramaImageWriting>
  savedEdits: Map<string, DramaImageWriting>
  selectedIds: string[]
  plannedSet: Set<string>
  canSubmitOutfit: boolean
  savedSource: SavedGenerationPromptSource
  statePrompt: boolean
}

/** Build the editable rows and the text actually submitted from the same sources. */
export function generationPromptRows({ doc, byId, language, activeDrafts, notes, outfitNotes,
  batchOutfits, batchReferences, direction, studioAsset, editingAssetText, directDrafts, chosenSkill,
  savedSkillPrompts, savedEdits, selectedIds, plannedSet, canSubmitOutfit, savedSource, statePrompt }: Options) {
  const assets = doc.library.assets
  const directInputs = (asset: DramaAsset, verbatim: boolean, promptDraft = activeDrafts[asset.id]) => {
    const id = asset.id
    const clothing = batchOutfits[id]
    const exactNote = verbatim && !clothing && !editingAssetText
    const draft = exactNote ? outfitNotes[id] : promptDraft
    const raw = rawDirectDramaImageWriting(asset, notes[id], clothing, assets, draft)
    const stateNegative = asset.statePrompts?.[0]?.negativePrompt
    const source = JSON.stringify([language, raw.prompt, null, clothing?.image.mediaKey,
      ...(stateNegative ? [stateNegative] : [])])
    const edited = clothing && studioAsset ? undefined : directDrafts?.[id]
    return { draft, raw, source, edit: edited?.source === source ? edited.text : undefined }
  }
  const directText = (asset: DramaAsset, verbatim: boolean) => {
    if (direction && asset.id === studioAsset?.id && (verbatim || direction.manual)) return verbatimDirection(direction.text)
    const { draft, raw, edit } = directInputs(asset, verbatim)
    if (edit) return resolveDramaImageWriting({ ...edit, verbatimPromptFields: true, profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' } }, language)
    if (draft !== undefined) return { ...raw, verbatimPromptFields: true as const }
    return directDramaImageWriting(asset, notes[asset.id], batchOutfits[asset.id], assets, undefined, language)
  }
  const skillPromptRows = [...savedSkillPrompts].map(([id, saved]) => {
    const draftKey = JSON.stringify(['skill', chosenSkill, id])
    const sourceKey = JSON.stringify([saved.prompt, saved.negativePrompt])
    const draft = directDrafts?.[draftKey]
    const edit = draft?.source === sourceKey ? draft.text : undefined
    const writing: DramaImageWriting = edit ? { ...saved, ...edit, negativePrompt: edit.negativePrompt, verbatimPromptFields: true,
      promptLanguage: edit.prompt === saved.prompt ? saved.promptLanguage : undefined,
      profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' },
      editedFrom: saved.profile.mode === 'asset' ? saved.editedFrom : saved.profile } : saved
    return { id, name: byId.get(id)!.name, prompt: writing.prompt, negativePrompt: writing.negativePrompt,
      source: dramaWritingSource(saved), sourceKey, draftKey, modified: !!edit,
      submission: inspectDramaSubmission(() => resolveDramaImageWriting(writing, language)) }
  })
  const reviewedSkillPrompts = new Map(skillPromptRows.map(row => [row.id, row.submission]))
  const invalidSkillPrompt = skillPromptRows.find(row => row.submission.issue || !row.submission.writing?.prompt.trim())
  const visibleSubmissions = new Map(reviewedSkillPrompts)
  const directRows = editingAssetText || canSubmitOutfit && !direction ? selectedIds.flatMap(id => {
    if (savedEdits.has(id) || (studioAsset && batchOutfits[id])) return []
    const asset = byId.get(id)!
    const record = doc.generation[id]
    if (record?.runId && (record.status === 'running' || record.status === 'recoverable')) return []
    const { raw, source, edit } = directInputs(asset, true)
    const card = editingAssetText && !statePrompt && !edit && activeDrafts[id] === undefined && !batchOutfits[id] && !batchReferences[id] &&
      !asset.dependencies.length && !includedProps(id, assets).length ? readSavedGenerationPrompt(doc, asset, savedSource, language) : undefined
    // Match the visible language tab on a single card, just as for a saved Skill.
    const submission = inspectDramaSubmission(() => card?.inferred && studioAsset?.id === id
      ? { ...raw, prompt: imagePromptBody(card), promptLanguage: language, verbatimPromptFields: true }
      : directText(asset, true))
    if (card?.bilingual) visibleSubmissions.set(id, submission)
    const prompt = edit?.prompt ?? activeDrafts[id] ?? submission.writing?.prompt ?? raw.prompt
    const negativePrompt = edit ? edit.negativePrompt : submission.writing?.negativePrompt
    return [{ id, name: asset.name, prompt, negativePrompt, source: raw.profile.source, sourceKey: source,
      submission, modified: !!edit || activeDrafts[id] !== undefined }]
  }) : []
  const invalidDirect = directRows.find(item => plannedSet.has(item.id) && (item.submission.issue || !item.submission.writing?.prompt.trim()))
  const inlinePrompts = directRows.filter(({ id }) => !editingAssetText || !visibleSubmissions.has(id))
  return { directText, directInputs, skillPromptRows, reviewedSkillPrompts, invalidSkillPrompt, visibleSubmissions,
    directRows, inlinePrompts, invalidDirect }
}
