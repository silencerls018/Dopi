import type { DesktopBridge } from '../../../../desktop/bridge'
import type { LibrarySession } from '../../../dramaAssets/librarySession'
import type { SkillBreakdownTask } from '../../../dramaAssets/skillBreakdownTask'
import { writingPreviewCards } from '../../../../../electron/shared/writingPreviewDelivery'
import { libraryProgress, noDelivery, previewProgress, submittedCards, type ScriptDelivery } from './petScriptDelivery'

export type ScriptDeliveryInput = {
  projectId: string
  canvasId: string
  enabled: boolean
  taskId?: string
  rewrite?: string
  receipt?: string
  busy?: boolean
  fresh?: boolean
}

type Context = Pick<ScriptDeliveryInput, 'projectId' | 'canvasId' | 'taskId' | 'rewrite'>
type Signals = Pick<ScriptDeliveryInput, 'receipt' | 'busy' | 'fresh'>
type Dependencies = {
  api?: Partial<Pick<NonNullable<DesktopBridge['dramaAssets']>, 'analyses' | 'analysis' | 'readWritingPreview' | 'onWritingPreviewSaved'>>
  session: Pick<LibrarySession, 'subscribe' | 'snapshot'>
  job: Pick<SkillBreakdownTask, 'subscribe' | 'snapshot'>
}

/** One monitor belongs to exactly one project, canvas and trusted assistant task.
 * It does not submit work, save previews or infer progress from message text. */
export function watchScriptDelivery(
  { projectId, canvasId, taskId, rewrite }: Context,
  { api, session, job }: Dependencies,
  notify: (value: ScriptDelivery) => void,
) {
  const source = taskId ? 'chat' : 'rewrite'
  const runId = JSON.stringify([projectId, canvasId, source, taskId || rewrite])
  let current = noDelivery
  let library = noDelivery
  let preview = noDelivery
  let foreground: 'library' | 'preview' | undefined
  let priorCandidates: Set<string> | undefined
  let result = noDelivery
  let signals: Signals | undefined
  let detailRevision: number | undefined
  let baseline = true
  let disposed = false
  let loading = false
  let queued = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const applied = () => !!taskId && session.snapshot().document?.appliedAnalysisTasks?.includes(taskId)
  function emit() {
    // Clearing a panel must not bring back and replay a previous chat tray.
    let next = current.source === 'none' ? library : current
    if (!signals?.busy) {
      if (library.active || foreground === 'library') next = library
      else if (foreground === 'preview') next = preview
    }
    if (!disposed && result !== next) {
      result = next
      notify(next)
    }
  }

  const projectProgress = libraryProgress(projectId, canvasId)
  const previewUpdate = previewProgress(projectId, canvasId)
  const stopPreview = api?.onWritingPreviewSaved?.(projectId, event => {
    if (disposed) return
    const delivery = previewUpdate(event)
    if (delivery) {
      preview = delivery
      if (preview.runId) foreground = 'preview'
      emit()
    }
  })
  let saved = job.snapshot().saved
  let status = job.snapshot().status
  function syncLibrary() {
    const snapshot = job.snapshot()
    if (snapshot.saved === saved && snapshot.status === status && library.source !== 'none') return
    saved = snapshot.saved
    status = snapshot.status
    if (status === 'idle' && library.phase === 'published') return
    try {
      library = projectProgress(snapshot, session.snapshot().document?.completedSkillDraftRevision)
      if (library.active) foreground = 'library'
    } catch {
      // An invalid saved draft is reported by the original importer.
      library = noDelivery
    }
    emit()
  }
  const stopJob = job.subscribe(syncLibrary)
  const stopSession = session.subscribe(() => {
    if (disposed) return
    if (applied() && current.source === 'chat' && current.phase !== 'published') {
      clearTimeout(timer)
      current = { ...current, phase: 'published', active: false }
    }
    if (library.phase === 'review' && session.snapshot().document?.completedSkillDraftRevision === job.snapshot().revision) {
      library = { ...library, phase: 'published', active: false }
    }
    emit()
  })
  syncLibrary()

  async function readTask(id: string, fresh: boolean) {
    if (!api?.analyses || !api.analysis) return
    const row = (await api.analyses(projectId)).find(item => item.taskId === id)
    if (disposed) return
    if (!row || row.supersededByTaskId) {
      // A replaced draft cannot keep feeding an active ribbon. Never follow a
      // replacement task without the assistant's own receipt for that task.
      current = { ...noDelivery, source, runId, taskId: id }
      detailRevision = undefined
      baseline = true
      return
    }
    let cards = row.completed ? current.cards : noDelivery.cards
    let task = row
    // A summary is sufficient between accepted segments. The detail also
    // contains the entire screenplay, so never request it on stream updates.
    if (row.completed && (row.completed !== current.completed ||
        (row.revision !== detailRevision && !row.error && !row.finalReviewError))) {
      const detail = await api.analysis(projectId, id)
      if (disposed || detail.taskId !== id || detail.completed < row.completed) return
      if (detail.raw) cards = submittedCards(detail.raw, cards)
      detailRevision = detail.revision
      task = detail
    }
    const published = row.status === 'published' || task.status === 'published' || applied()
    const phase = published ? 'published' : task.error || task.finalReviewError ? 'error'
      : task.status !== 'collecting' ? 'review' : signals?.busy ? 'reading' : 'idle'
    if (current.source === source && current.completed === task.completed &&
        current.total === task.total && current.phase === phase && current.cards === cards) return
    current = {
      source, runId, taskId: id, completed: task.completed, total: task.total, mode: task.mode,
      phase, active: phase === 'reading', unit: 'segment', cards,
      initialIds: baseline && (!fresh || published) ? cards.map(item => item.id) : current.initialIds,
    }
    baseline = false
  }

  async function readCandidates(firstReceipt: boolean) {
    if (!api?.readWritingPreview) return
    const preview = await api.readWritingPreview(projectId, 'library')
    if (disposed) return
    const { cards, wantedCount: total } = writingPreviewCards(preview.value)
    const prior = priorCandidates ??= new Set(firstReceipt ? [] : cards.map(item => item.id))
    const added = cards.filter(item => !prior.has(item.id))
    const active = !!signals?.busy && (cards.length < total || !added.length)
    current = {
      source, runId, completed: added.length, total: Math.max(added.length, total - prior.size),
      phase: active ? 'writing' : added.length ? 'review' : 'idle', active,
      unit: 'asset', cards: added, initialIds: [],
    }
    baseline = false
  }

  // Coalesce overlapping receipts and always perform the final read after a
  // turn settles, even if an older request is still crossing the IPC bridge.
  async function refresh() {
    if (disposed || !signals || (!taskId && !rewrite)) return
    clearTimeout(timer)
    if (loading) { queued = true; return }
    loading = true
    try {
      if (taskId) await readTask(taskId, !!signals.fresh)
      else await readCandidates(!!signals.fresh && !!signals.receipt)
    } catch {
      if (!disposed) current = { ...current, source, runId, taskId, phase: 'error', active: false }
    } finally {
      loading = false
      if (!disposed) {
        emit()
        if (queued) { queued = false; void refresh() }
        else if (taskId && signals.busy && current.phase === 'reading') timer = setTimeout(refresh, 3000)
      }
    }
  }
  return {
    update(next: Signals) {
      if (disposed) return
      const changed = !signals || next.busy !== signals.busy || next.receipt !== signals.receipt
      signals = next
      if (changed) {
        if (next.busy) foreground = undefined
        if (!next.busy && current.active) current = { ...current, active: false, phase: 'idle' }
        emit()
        void refresh()
      }
    },
    dispose() {
      disposed = true
      clearTimeout(timer)
      stopSession()
      stopJob()
      stopPreview?.()
    },
  }
}
