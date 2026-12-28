import { useEffect, useRef, useState } from 'react'
import type { DramaLibraryRequest } from '../../../electron/shared/dramaAnalysisTool'
import { includedProps, isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { reviewedWritingProfile } from '../../../electron/shared/drama/assetPromptReview'
import { afterPromptAdoption } from './assetPromptSources'
import { assetText } from './assetText'
import { getDesktopBridge } from '../../desktop/bridge'
import { readCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { assetNeedsWriting, type DramaAsset, type DramaAssetCategory, type DramaLibrary } from './model'
import type { RawProject } from './originalBreakdownMerge'
import { followAnalysis, followProject } from './PromptSkillPicker'
import { applyPromptChangesToLibrary, applyPromptChangesToRaw, generateAssetPromptChanges, type WritingRules } from './promptRewrite'
import { boardPromptReview, PromptReviewCheckpoint, promptReviewBasis, restorePromptReview, type PromptReview } from './promptReviewCheckpoint'

export type WritingDraft = {
  taskId: string; raw: RawProject; library: DramaLibrary; skillId?: string; promptSkillId?: string; writing?: WritingRules
  apply: (raw: RawProject) => Promise<void>
}
export type RewriteProps = {
  session: LibrarySession; doc: LibraryDocument | null; draft?: WritingDraft; onClose: () => void
  enabled?: boolean; initialScene?: string; initialCategory?: DramaAssetCategory | 'all'
  /** Explicit overview selection. An empty selection never falls back to a saved project batch. */
  initialIds?: string[]
  refreshRequest?: DramaLibraryRequest
}

const emptyReview: PromptReview = { basis: '', category: 'all', scene: '', selection: followProject, wanted: [], accepted: [], changed: [] }

/** The board, the pre-import draft and assistant handoffs share the same durable preview. */
export function usePromptRewrite({ session, doc, draft, onClose, enabled = true, initialScene, initialCategory, initialIds, refreshRequest }: RewriteProps) {
  const api = getDesktopBridge()?.dramaAssets
  const projectId = session.projectId
  const [projectDefault, setProjectDefault] = useState('')
  const draftSkill = draft?.writing ? followAnalysis : draft?.promptSkillId
  const [ready, setReady] = useState(false)
  const [importing, setImporting] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [busy, setBusy] = useState(false)
  // An assistant handoff may arrive while the local batch is still writing.
  // Defer both the refresh and its new selection until this batch has saved.
  const [loaded, setLoaded] = useState<Pick<RewriteProps, 'refreshRequest' | 'initialIds'>>({})
  const reloadRequest = busy ? loaded.refreshRequest : refreshRequest
  const library = enabled ? draft?.library || doc?.library : undefined
  const selectionIds = enabled && !draft ? (busy ? loaded.initialIds : initialIds) : undefined
  const selectionKey = JSON.stringify(selectionIds)
  const reviewInput = useRef({ library, isDraft: !!draft, initialCategory, initialScene, selectionIds })
  reviewInput.current = { library, isDraft: !!draft, initialCategory, initialScene, selectionIds }
  const scope = draft?.taskId ?? 'library'
  const source = draft ? draft.taskId : doc?.skillSource?.script || doc?.importedScript || ''
  const [review, setReview] = useState(emptyReview)
  const current = useRef(review)
  const store = useRef<PromptReviewCheckpoint | undefined>(undefined)
  const { changed, selection } = review
  const wanted = new Set(review.wanted), accepted = new Set(review.accepted)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [closeIssue, setCloseIssue] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const publish = (next: PromptReview) => { current.current = next; setReview(next) }
  const persist = async (change: Partial<PromptReview>) => {
    const next = { ...current.current, ...change }
    if (!store.current) throw new Error('写词预览尚未加载')
    publish(next)
    return store.current.write(next)
  }
  const edit = (change: Partial<PromptReview>) => { void persist(change).catch(e => setError(e instanceof Error ? e.message : String(e))) }
  useEffect(() => {
    if (!enabled) {
      setReady(false)
      setUnavailable(false)
      setImporting(false)
      setCloseIssue(false)
      setError('')
      setStatus('')
      publish(emptyReview)
      return
    }
    let live = true
    const { library, isDraft, initialCategory, initialScene, selectionIds } = reviewInput.current
    setReady(false)
    publish(emptyReview)
    setError('')
    if (!library) return
    const pending = store.current?.flush()
    store.current = undefined
    void (async () => {
      const priorError = await pending?.then(() => '', () => '上次选择未能保存，已恢复到上次保存的进度。')
      if (!live) return
      if (!api) throw new Error('桌面端写词服务不可用')
      const [snapshot, basis, id] = await Promise.all([api.readWritingPreview(projectId, scope),
        promptReviewBasis(library.title, source), api.getWritingDefault(projectId)])
      if (!live) return
      setProjectDefault(id || '')
      const initial: PromptReview = { ...emptyReview, basis, category: initialCategory || 'all', scene: initialScene || '',
        selection: draftSkill ?? followProject, wanted: isDraft ? library.assets.filter(a => !a.archived && assetNeedsWriting(a)).map(a => a.id) : [] }
      const result = restorePromptReview(snapshot.value, initial, library)
      const next = isDraft ? result.review : boardPromptReview(result.review, library, selectionIds)
      if (!next) {
        setError(assetText('上一批还有其他资产的候选提示词。请先返回资产档案，打开「查看候选提示词」处理上一批。'))
        return
      }
      store.current = new PromptReviewCheckpoint(snapshot, (revision, value) => api.saveWritingPreview(projectId, scope, revision, value))
      setLoaded({ refreshRequest: reloadRequest, initialIds: selectionIds })
      publish(next)
      setStatus('')
      setError(result.outdated ? `${result.outdated} 项资产已更新，请按最新内容重新写词。` : priorError || '')
      setReady(true)
    })().catch(e => { if (live) setError(String(e)) })
    return () => { live = false; controller.current?.abort() }
  }, [api, projectId, enabled, scope, source, library?.title, draftSkill, reloadRequest, selectionKey])

  const selected = selectionIds && new Set(selectionIds)
  const all = library?.assets.filter(a => selected ? selected.has(a.id) && isProductionAsset(a) : !a.archived) || []
  const withChanges = new Set(changed.map(c => c.asset.id))
  const assetsById = new Map(all.map(a => [a.id, a]))
  const remaining = review.wanted.flatMap(id => {
    const asset = assetsById.get(id)
    return asset && !withChanges.has(id) ? [asset] : []
  })
  const locked = !ready || busy || !!changed.length
  const choose = (items: string[], include: boolean) => {
    if (locked) return
    const next = new Set(current.current.wanted)
    for (const id of items) {
      if (!include) next.delete(id)
      else if (assetsById.has(id)) next.add(id)
    }
    edit({ wanted: [...next], started: false, writing: undefined })
  }
  const chooseMissing = (visible: DramaAsset[]) => {
    if (locked) return
    const wanted = visible.filter(asset => assetsById.has(asset.id) && assetNeedsWriting(asset)).map(asset => asset.id)
    edit({ wanted, started: false, writing: undefined })
  }
  const reset = () => {
    setError(''); setStatus('')
    const selectable = new Set(all.filter(isProductionAsset).map(asset => asset.id))
    edit({ changed: [], accepted: [], writing: undefined, started: false,
      wanted: draft ? review.wanted : review.wanted.filter(id => selectable.has(id)) })
  }
  const closePanel = async () => {
    if (busy && !controller.current) return
    controller.current?.abort()
    try {
      if (closeIssue) await persist({})
      await store.current?.flush()
      onClose()
    } catch (e) {
      setCloseIssue(true)
      setError('写词进度尚未保存。' + (e instanceof Error ? e.message : String(e)))
    }
  }
  const write = async () => {
    if (!api || !library || !remaining.length || controller.current || !ready || busy || importing || (!changed.length && unavailable)) return
    const canvasId = useProjectCanvasStore.getState().activeCanvasId
    const preferences = readCanvasAssistantPreferences(projectId, canvasId)
    const run = new AbortController()
    controller.current = run
    setBusy(true); setError(''); setStatus('正在读取写词规则…')
    try {
      await persist({ started: true })
      run.signal.throwIfAborted()
      const promptSkillId = selection === followProject ? await api.getWritingDefault(projectId) || '' : selection
      await generateAssetPromptChanges({ projectId, canvasId, preferences, libraryAssets: library?.assets, skillId: draft?.skillId || doc?.skillSource?.skillId, promptSkillId,
        visualProfile: library?.visualProfile,
        title: library.title, assets: remaining, previouslyCompleted: changed.length, signal: run.signal, onStatus: setStatus,
        writing: current.current.writing ?? (selection === followAnalysis ? draft?.writing : undefined),
        onRules: writing => {
          if (current.current.changed.length && JSON.stringify(reviewedWritingProfile(current.current.writing)) !== JSON.stringify(reviewedWritingProfile(writing))) {
            throw new Error('项目写词规则已变更。请先采纳已有预览，或放弃预览后按新规则改写。')
          }
          return persist({ writing })
        },
        onBatch: async batch => {
          const previous = current.current
          const candidates = batch.map(change => ({ ...change, included: includedProps(change.asset.id, library.assets) }))
          await persist({ visualProfile: library.visualProfile, changed: [...previous.changed, ...candidates], accepted: [...new Set([...previous.accepted,
            ...batch.filter(c => c.asset.prompt === c.asset.sourcePrompt).map(c => c.asset.id)])] })
        } })
      setStatus('')
    } catch (e) { setError(run.signal.aborted ? '' : e instanceof Error ? e.message : String(e)); setStatus('') }
    finally { controller.current = null; setBusy(false) }
  }
  const apply = async () => {
    const picked = changed.filter(c => accepted.has(c.asset.id))
    const using = reviewedWritingProfile(current.current.writing)
    if (!picked.length || !using || !api || busy) return
    setBusy(true); setError(''); setStatus('正在保存提示词…')
    try {
      await persist({})
      const checked = (library: DramaLibrary) => {
        const rebound = restorePromptReview(current.current, current.current, library).review.changed.filter(c => accepted.has(c.asset.id))
        if (rebound.length !== picked.length) throw new Error('预览后资产已修改，请重新打开并按最新资产写词。')
        return rebound
      }
      if (draft) {
        checked(draft.library)
        await draft.apply(applyPromptChangesToRaw(draft.raw, picked, using))
      } else {
        const current = session.snapshot().document
        if (!current) throw new Error('资产库已关闭')
        checked(current.library)
        let source = current.skillSource
        if (source) {
          const raw = applyPromptChangesToRaw(source.raw, picked, using)
          const report = await api.renderSkill(projectId, raw, source.script || undefined)
          source = { ...source, raw, ...report }
        }
        await session.update(latest => {
          if (!latest || latest.skillSource !== current.skillSource) throw new Error('校核期间总表已更新，请重新预览。')
          const updated = afterPromptAdoption(latest, picked.map(c => c.asset.id), using.promptSkillId)
          return { ...updated, skillSource: source, library: applyPromptChangesToLibrary(latest.library, checked(latest.library), using) }
        })
      }
      const adopted = new Set(picked.map(c => c.asset.id))
      const next = { ...current.current, changed: current.current.changed.filter(c => !adopted.has(c.asset.id)),
        wanted: current.current.wanted.filter(id => !adopted.has(id)), accepted: [] }
      await store.current!.write(next.wanted.length ? next : null)
      publish(next)
      onClose()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false); setStatus('') }
  }

  const validateDraft = async () => {
    if (!draft || busy) return
    setBusy(true); setError('')
    try { await draft.apply(draft.raw); onClose() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const pickerProps = {
    projectId, value: selection, projectDefault, onInventoryDefault: setProjectDefault, disabled: locked,
    onChange: (id: string) => edit({ selection: id, writing: undefined, started: false }),
    draftRuleName: draft?.writing?.profile.mode === 'builtin' ? '总表内置规范' : draft?.writing?.profile.source ??
      (selection === followAnalysis ? review.writing?.profile.source : undefined),
    onImportingChange: setImporting, onSelectionUnavailable: setUnavailable,
  }
  return { review, accepted, wanted, all, remaining, pickerProps, locked, ready, busy, scoped: !!selected,
    canWrite: ready && !!remaining.length && !busy && !importing && (!!changed.length || !unavailable),
    reviewing: !!controller.current || !!changed.length, writing: !!controller.current,
    edit, choose, chooseMissing, reset, write, apply, validateDraft, stop: () => controller.current?.abort(),
    status, error, closeIssue, closePanel, discardUnsaved: onClose }
}
export type PromptRewriteState = ReturnType<typeof usePromptRewrite>
