import { flowLabel } from './assetFlowLabels'
import type { LibraryDocument, LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import type { ImagePromptText, VersionPrompt } from './generationWriting'
import type { SavedGenerationPromptDrafts } from './savedGenerationPromptDraft'

/** User edits belong to the project, not to the card, a Skill result or a delivered image. */
export type GenerationTextDraft = {
  subjectId: string
  direction?: string
  directionNeedsBase?: boolean
  assetPrompt?: { text: string; source: string }
  savedPrompts?: SavedGenerationPromptDrafts
  versions?: Record<string, ImagePromptText & { source: string }>
  retouch?: Record<string, string>
  outfitPhotoNotes?: Record<string, string>
  selection?: string
}

export function cardTextSource(asset: DramaAsset, doc: LibraryDocument) {
  return JSON.stringify([doc.imagePromptLanguage ?? 'en', asset.prompt, asset.sourcePrompt, asset.dependencies, asset.statePrompts])
}

export function versionTextSource(version: VersionPrompt) {
  return JSON.stringify([version.prompt, version.negativePrompt])
}

function editable(asset: DramaAsset) {
  return !asset.archived && !asset.userDeleted && !asset.identityReview
}

type Change = { subjectId: string; draft?: GenerationTextDraft }

/** The panel can reopen before an async save finishes. Keep only those pending edits
 * in memory, and serialize all file writes with the project's other library changes. */
class ProjectTextDrafts {
  private pending = new Map<string, Change>()
  private timer?: ReturnType<typeof setTimeout>
  private saving?: Promise<void>

  constructor(private session: LibrarySession) {}

  read(doc: LibraryDocument, asset: DramaAsset) {
    if (!editable(asset)) return
    const queued = this.pending.get(asset.id)
    const draft = queued ? queued.draft : doc.generationTextDrafts?.[asset.id]
    if (draft && draft.subjectId === asset.subjectId) return draft
  }

  stage(doc: LibraryDocument, asset: DramaAsset, patch: Partial<GenerationTextDraft>) {
    if (!editable(asset)) return
    const next = { ...this.read(doc, asset), ...patch, subjectId: asset.subjectId }
    const hasText = next.direction !== undefined || next.assetPrompt || next.savedPrompts || next.versions || next.retouch || next.outfitPhotoNotes
    this.pending.set(asset.id, { subjectId: asset.subjectId, draft: hasText ? next : undefined })
    clearTimeout(this.timer)
    this.timer = setTimeout(this.flush, 700)
  }

  flush = () => {
    clearTimeout(this.timer)
    if (!this.pending.size || this.saving) return
    const changes = new Map(this.pending)
    this.saving = this.session.update(doc => {
      if (!doc) throw new Error(flowLabel('资产库已关闭，无法保存提示词草稿。'))
      const drafts = { ...doc.generationTextDrafts }
      let changed = false
      for (const asset of doc.library.assets) {
        const entry = changes.get(asset.id)
        if (!entry || entry.subjectId !== asset.subjectId || !editable(asset)) continue
        if (entry.draft) drafts[asset.id] = entry.draft
        else if (Object.hasOwn(drafts, asset.id)) delete drafts[asset.id]
        else continue
        changed = true
      }
      return changed ? { ...doc, generationTextDrafts: Object.keys(drafts).length ? drafts : undefined } : doc
    }).then(() => {
      this.saving = undefined
      for (const [id, change] of changes) if (this.pending.get(id) === change) this.pending.delete(id)
      if (this.pending.size) this.flush()
    }, () => {
      // LibrarySession exposes the actual save error. Retain the text for a retry after reload.
      this.saving = undefined
    })
  }
}

const buffers = new WeakMap<LibrarySession, ProjectTextDrafts>()
export function projectTextDrafts(session: LibrarySession) {
  let buffer = buffers.get(session)
  if (!buffer) {
    buffer = new ProjectTextDrafts(session)
    buffers.set(session, buffer)
  }
  return buffer
}

export function initialGenerationText(session: LibrarySession, doc: LibraryDocument, ids: readonly string[], version?: VersionPrompt) {
  const buffer = projectTextDrafts(session)
  const included = new Set(ids)
  const outfitNotes: Record<string, string> = {}
  const outfitPhotoNotes: Record<string, Record<string, string>> = {}
  const assetPromptDrafts: Record<string, string> = {}
  const savedPromptDrafts: SavedGenerationPromptDrafts = {}
  let selection: string | undefined
  let editBaseId: string | undefined
  let versionDraft: ImagePromptText | undefined
  for (const asset of doc.library.assets) {
    if (!included.has(asset.id)) continue
    const record = doc.generation[asset.id]
    if (record?.runId && (record.status === 'running' || record.status === 'recoverable')) continue
    const draft = buffer.read(doc, asset)
    if (!draft) continue
    if (typeof draft.direction === 'string') outfitNotes[asset.id] = draft.direction
    if (draft.outfitPhotoNotes) outfitPhotoNotes[asset.id] = draft.outfitPhotoNotes
    if (ids.length === 1 && draft.directionNeedsBase && draft.direction?.trim()) editBaseId = asset.id
    const direct = draft.assetPrompt
    const matches = direct && direct.source === cardTextSource(asset, doc)
    if (matches && typeof direct.text === 'string') assetPromptDrafts[asset.id] = direct.text
    for (const [key, value] of Object.entries(draft.savedPrompts ?? {})) {
      if (key.startsWith('[' + JSON.stringify(asset.id) + ',') && typeof value?.signature === 'string') savedPromptDrafts[key] = value
    }
    if (version?.assetId === asset.id) {
      const edit = draft.versions?.[version.mediaKey]
      if (edit && edit.source === versionTextSource(version) && typeof edit.prompt === 'string') {
        versionDraft = { prompt: edit.prompt, negativePrompt: edit.negativePrompt }
      }
    }
    // A specific image always opens its own prompt. Only resume a standalone
    // direction from the card when we know whether it needs a base image.
    const canResume = asset.dependencies.length > 0 || draft.directionNeedsBase !== undefined || !draft.direction
    if (ids.length === 1 && (!version || version.fromAssetCard && canResume) &&
      (draft.direction !== undefined || matches || Object.keys(savedPromptDrafts).length)) selection = draft.selection
  }
  return { outfitNotes, outfitPhotoNotes, assetPromptDrafts, savedPromptDrafts, versionDraft, selection, editBaseId }
}
