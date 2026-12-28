import { ensureCharacterBases } from '../../../electron/shared/drama/characterBases'
import { bindProjectPalette, restoreVisualProfiles } from '../../../electron/shared/drama/visualProfile'
import { activePalettePack } from './palette/paletteLibrary'
import { useCallback, useSyncExternalStore } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { DramaGenerationRecord } from './generation'
import { activeDramaGenerationAssets, watchDramaGenerationAssets } from './generationActivity'
import type { DramaLibrary } from './model'
import { loadDramaLibrary, saveDramaLibrary } from './persistence'
import { removeDramaBatchItems, type DramaImageBatch } from './generationBatchCheckpoint'

export type Point = { x: number; y: number }
export const categoryNames = { character: '角色', scene: '场景', prop: '道具' } as const
export type LibraryDocument = {
  version: 1
  generationTextDrafts?: Record<string, import('./generationTextDrafts').GenerationTextDraft>
  preparedImageWriting?: Record<string, import('./generationWriting').DramaImageWriting>
  preparedImageWritingBySkill?: Record<string, Record<string, import('./generationWriting').DramaImageWriting>>
  pendingImageWriting?: import('./generationPreviewSession').PendingImageWriting
  additionalImageWritings?: import('./generationPreviewSession').PendingImageWriting[]
  imagePromptLanguage?: import('../../../electron/shared/drama/promptLanguage').DramaPromptLanguage
  importedScript?: string
  importedBreakdown?: boolean
  skillSource?: import('../../../electron/shared/dramaSkill').DramaSkillSource
  sceneCanvases?: Record<string, string>
  completedSkillDraftRevision?: number
  appliedAnalysisTasks?: string[]
  referenceHtml?: { name: string; html: string }
  reportNodeRemoved?: boolean
  candidateReviewChoices?: import('./candidateReviewDraft').CandidateReviewChoices
  library: DramaLibrary
  layout: Record<string, Point>
  generation: Record<string, DramaGenerationRecord>
  generationBatches?: Record<string, DramaImageBatch>
}
type SessionState = { document: LibraryDocument | null; loading: boolean; error: string }

export class LibrarySession {
  private revision = 0
  private state: SessionState = { document: null, loading: true, error: '' }
  private listeners = new Set<() => void>()
  private stopPublications?: () => void
  private pending: Promise<void> = Promise.resolve()
  constructor(readonly projectId: string) {}
  snapshot = () => this.state
  currentRevision = () => this.revision
  subscribe = (listener: () => void) => {
    if (!this.listeners.size) {
      this.stopPublications = getDesktopBridge()?.dramaAssets?.onAnalysisCardsPublished?.(id => {
        if (id === this.projectId) void this.load('publication')
      })
    }
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) {
        this.stopPublications?.()
        this.stopPublications = undefined
      }
    }
  }
  private publish(change: Partial<SessionState>) {
    this.state = { ...this.state, ...change }
    this.listeners.forEach((listener) => listener())
  }
  private enqueue(task: () => Promise<void>) {
    const next = this.pending.then(task)
    this.pending = next.catch(() => {})
    return next
  }
  load = (reason?: 'publication') =>
    this.enqueue(async () => {
      // An automatic refresh queued behind a failed save must not dismiss the conflict.
      if (reason === 'publication' && this.state.error) return
      try {
        const data = await loadDramaLibrary<LibraryDocument>(this.projectId)
        if (
          data.document &&
          (data.document.version !== 1 ||
            !Array.isArray(data.document.library?.assets) ||
            !Array.isArray(data.document.library.scenes) ||
            !data.document.layout ||
            !data.document.generation)
        ) {
          throw new Error('资产库文件格式无法识别。请从项目备份恢复。')
        }
        // Reopening the workspace may reattach to a preview captured before it was closed.
        const document = !this.state.loading && data.revision === this.revision ? this.state.document
          : data.document && { ...data.document, library: ensureCharacterBases(restoreVisualProfiles(data.document.library, activePalettePack())) }
        this.revision = data.revision
        this.publish({ document, loading: false, error: '' })
      } catch (e) {
        this.publish({ loading: false, error: String(e instanceof Error ? e.message : e) })
      }
    })
  update = (change: (doc: LibraryDocument | null) => LibraryDocument, finishDraftRevision?: number, analysis?: import('../../../electron/shared/drama/projectAnalysis').AnalysisImportGuard) =>
    this.enqueue(async () => {
      if (this.state.loading || this.state.error) throw new Error('请先重新载入资产库，再保存更改。')
      const next = change(this.state.document)
      if (next === this.state.document && finishDraftRevision === undefined && !analysis) return
      try {
        const library = next && next.library !== this.state.document?.library
          ? bindProjectPalette(next.library, activePalettePack()) : next?.library
        const prepared = next && library && library !== next.library ? { ...next, library } : next
        const saved = await saveDramaLibrary(this.projectId, this.revision, prepared, finishDraftRevision, analysis)
        this.revision = saved.revision
        this.publish({ document: saved.document })
      } catch (e) {
        this.publish({ error: e instanceof Error ? e.message : String(e) })
        throw e
      }
    })
  records = () => this.state.document?.generation ?? {}
  record = (id: string, value: DramaGenerationRecord, batchId?: string) => {
    const queued = this.records()[id]
    return this.update((doc) => {
      if (!doc || !doc.library.assets.some((a) => a.id === id)) throw new Error('资产已移除。')
      // A queued generation receipt can be older than an edit saved on an image card.
      const editedPrompts = doc.generation[id]?.editedPrompts ?? value.editedPrompts
      // Recovery from an individual asset card also completes its original batch item.
      const previous = doc.generation[id]
      // A final may have changed while this write waited for a user edit. Keep the delivery as a candidate.
      const oldKey = value.selected?.mediaKey
      const newKey = previous?.selected?.mediaKey
      const approvedSheet = oldKey && newKey && value.status === 'ready' && previous.runTurnaroundSource === newKey &&
        value.turnaroundSources?.[oldKey] === newKey
      const changedDuringSave = queued?.selected?.mediaKey !== newKey || queued?.provisional?.mediaKey !== previous?.provisional?.mediaKey ||
        queued?.finalDemoted !== previous?.finalDemoted
      const staleFinal = !approvedSheet && oldKey !== newKey && (previous?.finalDemoted || value.finalDemoted ||
        (newKey && previous.history?.some(image => image.mediaKey === oldKey)))
      if (previous && (changedDuringSave || staleFinal || previous.finalDemoted && !value.finalDemoted)) {
        const history = [...(previous.history ?? [])]
        const seen = new Set([...history, ...(queued?.history ?? [])].map(image => image.mediaKey))
        for (const image of [...(value.history ?? [])].reverse()) {
          if (!seen.has(image.mediaKey)) { history.unshift(image); seen.add(image.mediaKey) }
        }
        const finished = value.status === 'ready' || value.status === 'review'
        value = { ...value, history, selected: previous.selected, provisional: previous.provisional, finalDemoted: previous.finalDemoted,
          status: finished ? previous.selected ? 'ready' : history.length ? 'review' : 'idle' : value.status }
      }
      const owner = batchId ?? ((previous?.status === 'running' || previous?.status === 'recoverable') ? previous.batchId : undefined)
      const complete = (value.status === 'ready' || value.status === 'review') && (!value.variantRuns ||
        value.variantRuns.length === value.variantTotal && value.variantRuns.every(item => item.status === 'ready' || item.status === 'review'))
      const next = owner && complete ? removeDramaBatchItems(doc, owner, new Set([id])) : doc
      return { ...next, generation: { ...doc.generation, [id]: { ...value, editedPrompts, batchId: complete ? undefined : owner } } }
    })
  }
}

// A running job owns its original project session even after the workspace dialog closes.
const sessions = new Map<string, LibrarySession>()
export function getLibrarySession(projectId: string) {
  let session = sessions.get(projectId)
  if (!session) {
    session = new LibrarySession(projectId)
    sessions.set(projectId, session)
  }
  return session
}
export function useLibraryState(session: LibrarySession) {
  return useSyncExternalStore(session.subscribe, session.snapshot)
}

export function useActiveDramaGenerationAssets(projectId: string) {
  const subscribe = useCallback((listener: () => void) => watchDramaGenerationAssets(projectId, listener), [projectId])
  return useSyncExternalStore(subscribe, () => activeDramaGenerationAssets(projectId))
}
