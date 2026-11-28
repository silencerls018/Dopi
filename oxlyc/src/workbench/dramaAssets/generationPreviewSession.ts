import { includedProps } from '../../../electron/shared/drama/productionRules'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import type { DramaExecutionSelection } from './dramaExecutionSelection'
import type { DramaImageWriting, ImagePromptText, VersionPrompt } from './generationWriting'
import type { LibraryDocument } from './librarySession'
import type { DramaGenerationPlan } from './generation'
import { buildCharacterGroups } from './characterLooks'
import { dramaReferenceInputs, type DramaReferenceOverrides } from './generationReferences'

export type DramaGenerationReview = {
  projectPlan?: DramaGenerationPlan
  imagesPerAsset?: number
  referenceOverrides?: DramaReferenceOverrides
  outfitReferences?: DramaReferenceOverrides
  document: LibraryDocument
  writing: Map<string, DramaImageWriting>
  target: { modelKey: string; vendor?: string; label: string; parameters: Record<string, unknown> }
  writer: string
}

export type DramaSubmissionPreview =
  | { writing: DramaImageWriting; issue?: undefined }
  | { issue: string; writing?: undefined }

export function inspectDramaSubmission(resolve: () => DramaImageWriting): DramaSubmissionPreview {
  try {
    return { writing: resolve() }
  } catch (error) {
    return { issue: error instanceof Error ? error.message : String(error) }
  }
}

// Other batches can finish while the user is reading this preview. Only the
// reviewed assets, their records and the source images used by this plan matter.
export function canSubmitDramaGenerationReview(
  review: DramaGenerationReview, current: LibraryDocument | null, ids: Iterable<string> = review.writing.keys(),
): boolean {
  const before = review.document
  if (!current || current.library.title !== before.library.title || current.skillSource?.skillId !== before.skillSource?.skillId) return false
  if ((before.imagePromptLanguage ?? 'en') !== (current.imagePromptLanguage ?? 'en')) return false
  if (review.projectPlan && (before.library !== current.library || before.skillSource !== current.skillSource)) {
    const identities = (doc: LibraryDocument) => buildCharacterGroups(doc, [])
      .filter(group => group.looks.some(look => review.writing.has(look.asset.id)))
      .map(group => [group.key, group.name, group.looks.map(look => look.asset.id)])
    if (!sameSavedValue(identities(before), identities(current))) return false
  }
  const previousAssets = new Map(before.library.assets.map(asset => [asset.id, asset]))
  const currentAssets = new Map(current.library.assets.map(asset => [asset.id, asset]))
  const submitting = new Set(ids)
  if (review.projectPlan && submitting.size !== review.writing.size) return false
  // A changed project portrait can remove its target from the newly computed plan.
  // Do not silently submit the remainder of that reviewed batch.
  const pinnedTargets = [...Object.keys(review.referenceOverrides ?? {}), ...Object.keys(review.outfitReferences ?? {})]
  if (pinnedTargets.some(id => review.writing.has(id) && !submitting.has(id))) return false
  for (const id of submitting) {
    const asset = currentAssets.get(id)
    if (before.library !== current.library && !sameSavedValue(includedProps(id, before.library.assets), includedProps(id, current.library.assets))) return false
    if (!asset || !review.writing.has(id) || !sameSavedValue(previousAssets.get(id), asset) ||
        !sameSavedValue(before.generation[id], current.generation[id])) return false
    const record = before.generation[id]
    if (record?.status === 'running' && record.runId && record.runReferences) continue
    for (const { sourceId } of dramaReferenceInputs(asset, before.generation, review.referenceOverrides, review.outfitReferences)) {
      if (sourceId && !sameSavedValue(before.generation[sourceId]?.selected, current.generation[sourceId]?.selected)) return false
    }
  }
  return true
}

function sameSavedValue(left: unknown, right: unknown) {
  return left === right || JSON.stringify(left) === JSON.stringify(right)
}

export type DramaGenerationPreviewContext = {
  imagePromptLanguage?: DramaPromptLanguage
  projectMissing?: boolean
  overview?: boolean
  referenceOverrides?: DramaReferenceOverrides
  outfitReferences?: DramaReferenceOverrides
  outfitNotes?: Record<string, string>
  assetPromptDrafts?: Record<string, string>
  directDrafts?: Record<string, { source: string; text: ImagePromptText & Pick<DramaImageWriting, 'promptLanguage'> }>
  initialIds: string[]
  ids: string[]
  force: boolean
  retryOnly?: boolean
  pause: boolean
  writesPrompts: boolean
  selection: string
  writer?: DramaExecutionSelection
  projectDefault?: string
  imageMeta?: Record<string, unknown>
  versionPrompt?: VersionPrompt
  versionDraft?: ImagePromptText
  target: DramaGenerationReview['target']
}

type PreviewState =
  | { status: 'idle'; context?: undefined; progress: ''; review?: undefined; error?: undefined }
  | { status: 'running'; context: DramaGenerationPreviewContext; progress: string; review?: undefined; error?: undefined }
  | { status: 'ready'; context: DramaGenerationPreviewContext; progress: ''; review: DramaGenerationReview; originals: ReadonlyMap<string, DramaImageWriting>; error?: undefined }
  | { status: 'failed'; context: DramaGenerationPreviewContext; progress: ''; review?: undefined; error: string }

type WritePreview = (signal: AbortSignal, onStatus: (progress: string) => void) => Promise<DramaGenerationReview>
const idle: PreviewState = { status: 'idle', progress: '' }

class DramaGenerationPreviewSession {
  private state: PreviewState = idle
  private listeners = new Set<() => void>()
  private active?: AbortController

  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private publish(next: PreviewState) {
    this.state = next
    for (const listener of this.listeners) listener()
  }

  start = (context: DramaGenerationPreviewContext, write: WritePreview): boolean => {
    if (this.state.status === 'running' || this.state.status === 'ready') return false
    const run = new AbortController()
    this.active = run
    const onStatus = (progress: string) => {
      if (this.active === run) this.publish({ status: 'running', context, progress })
    }
    onStatus(context.writesPrompts ? '正在读取写词 Skill…' : '正在整理提示词…')
    void this.finish(run, context, write, onStatus)
    return true
  }

  private async finish(run: AbortController, context: DramaGenerationPreviewContext, write: WritePreview, onStatus: (progress: string) => void) {
    let next: PreviewState
    try {
      run.signal.throwIfAborted()
      const review = await write(run.signal, onStatus)
      next = { status: 'ready', context, progress: '', review, originals: review.writing }
    } catch (error) {
      next = { status: 'failed', context, progress: '', error: error instanceof Error ? error.message : String(error) }
    }
    // A cancelled provider can still deliver a result after a replacement request has started.
    if (this.active !== run) return
    this.active = undefined
    this.publish(next)
  }

  editWriting = (id: string, change?: Partial<ImagePromptText>) => {
    const state = this.state
    if (state.status !== 'ready') return
    const original = state.originals.get(id)
    const current = state.review.writing.get(id)
    const record = state.review.document.generation[id]
    if (!original || !current || (record?.status === 'running' && record.runId)) return
    const text = change ? { prompt: current.prompt, negativePrompt: current.negativePrompt, ...change } : original
    const restored = text.prompt === original.prompt && (text.negativePrompt ?? '') === (original.negativePrompt ?? '')
    // Keep the actual submitted text on the image receipt. A batch-only edit must
    // never qualify as a cached result of running the original Skill.
    const updated: DramaImageWriting = restored ? original : {
      prompt: text.prompt, negativePrompt: text.negativePrompt,
      ...(text.prompt === original.prompt && original.promptLanguage && { promptLanguage: original.promptLanguage }),
      profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' },
      ...(original.profile.mode !== 'asset' && { editedFrom: original.profile, promptSkillId: original.promptSkillId }),
    }
    const writing = new Map(state.review.writing).set(id, updated)
    this.publish({ ...state, review: { ...state.review, writing } })
  }

  cancel = () => {
    const run = this.active
    if (!run) return
    this.active = undefined
    this.publish(idle)
    run.abort()
  }

  clear = () => {
    if (this.state.status === 'ready' || this.state.status === 'failed') this.publish(idle)
  }

  invalidateLanguage = (language: DramaPromptLanguage) => {
    if (!this.state.context || (this.state.context.imagePromptLanguage ?? 'en') === language) return
    if (this.state.status === 'running') this.cancel()
    else this.clear()
  }
}

// The workspace dialog can unmount while its project is still writing a preview.
const sessions = new Map<string, DramaGenerationPreviewSession>()
export function getDramaGenerationPreview(projectId: string) {
  let session = sessions.get(projectId)
  if (!session) {
    session = new DramaGenerationPreviewSession()
    sessions.set(projectId, session)
  }
  return session
}
