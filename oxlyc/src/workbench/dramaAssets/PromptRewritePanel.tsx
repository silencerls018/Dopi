import { useEffect, useRef, useState } from 'react'
import { wardrobeEditPrompt } from '../../../electron/shared/drama/wardrobeEdit'
import type { DramaLibraryRequest } from '../../../electron/shared/dramaAnalysisTool'
import { includedProps } from '../../../electron/shared/drama/productionRules'
import { reviewedWritingProfile } from '../../../electron/shared/drama/assetPromptReview'
import { getDesktopBridge } from '../../desktop/bridge'
import { useCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { categoryNames, type LibraryDocument, type LibrarySession } from './librarySession'
import { assetNeedsWriting, type DramaAssetCategory, type DramaLibrary } from './model'
import type { RawProject } from './originalBreakdownMerge'
import { followAnalysis, followProject, PromptSkillPicker } from './PromptSkillPicker'
import { ImagePromptLanguageField } from './ImagePromptLanguageField'
import { sceneLabel } from './manualSceneChoice'
import { applyPromptChangesToLibrary, applyPromptChangesToRaw, generateAssetPromptChanges, promptChangeForCard, type WritingRules } from './promptRewrite'
import { PromptReviewCheckpoint, promptReviewBasis, restorePromptReview, type PromptReview } from './promptReviewCheckpoint'

export type WritingDraft = {
  taskId: string; raw: RawProject; library: DramaLibrary; skillId?: string; promptSkillId?: string; writing?: WritingRules
  apply: (raw: RawProject) => Promise<void>
}
type Props = {
  session: LibrarySession; doc: LibraryDocument | null; draft?: WritingDraft; onClose: () => void
  settingsOnly?: boolean; initialScene?: string; initialCategory?: DramaAssetCategory | 'all'
  refreshRequest?: DramaLibraryRequest
}

export function PromptRewritePanel({ session, doc, draft, onClose, settingsOnly, initialScene, initialCategory, refreshRequest }: Props) {
  const api = getDesktopBridge()?.dramaAssets
  const projectId = session.projectId
  const canvasId = useProjectCanvasStore(s => s.activeCanvasId)
  const { preferences } = useCanvasAssistantPreferences(projectId, canvasId)
  const [projectDefault, setProjectDefault] = useState('')
  const [language, setLanguage] = useState<LibraryDocument['imagePromptLanguage']>()
  const draftSkill = draft?.writing ? followAnalysis : draft?.promptSkillId
  const [setting, setSetting] = useState('')
  const [ready, setReady] = useState(false)
  const selectedByUser = useRef(false)
  const [importing, setImporting] = useState(false)
  const library = draft?.library || doc?.library
  // A selection edit may update the library object. Only a new source or a refresh should restart the preview.
  const reviewInput = useRef({ library, isDraft: !!draft })
  reviewInput.current = { library, isDraft: !!draft }
  const scope = draft?.taskId ?? 'library'
  const source = draft ? draft.taskId : doc?.skillSource?.script || doc?.importedScript || ''
  const [review, setReview] = useState<PromptReview>(() => ({ basis: '', category: initialCategory || 'all', scene: initialScene || '',
    selection: draftSkill ?? followProject, wanted: draft?.library.assets.filter(a => !a.archived && assetNeedsWriting(a)).map(a => a.id) ?? [],
    accepted: [], changed: [] }))
  const current = useRef(review)
  const store = useRef<PromptReviewCheckpoint | undefined>(undefined)
  const { changed, category, scene } = review
  const selection = settingsOnly ? setting : review.selection
  const wanted = new Set(review.wanted), accepted = new Set(review.accepted)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [closeIssue, setCloseIssue] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reloadRequest, setReloadRequest] = useState(refreshRequest)
  useEffect(() => { if (!busy) setReloadRequest(refreshRequest) }, [busy, refreshRequest])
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
    let live = true
    const { library, isDraft } = reviewInput.current
    setReady(false)
    const pending = store.current?.flush()
    store.current = undefined
    void (async () => {
      await pending?.catch(cause => { if (live) setError('上次预览修改未保存。' + String(cause)) })
      if (!live) return
      if (!api) throw new Error('桌面端写词服务不可用')
      const id = await api.getWritingDefault(projectId) || ''
      if (!live) return
      setProjectDefault(id)
      if (settingsOnly) setSetting(id)
      else if (library) {
        const [snapshot, basis] = await Promise.all([api.readWritingPreview(projectId, scope), promptReviewBasis(library.title, source)])
        if (!live) return
        const initial: PromptReview = { basis, category: initialCategory || 'all', scene: initialScene || '', selection: draftSkill ?? followProject,
          wanted: isDraft ? library.assets.filter(a => !a.archived && assetNeedsWriting(a)).map(a => a.id) : [], accepted: [], changed: [] }
        const result = restorePromptReview(snapshot.value, initial, library)
        store.current = new PromptReviewCheckpoint(snapshot, (revision, value) => api.saveWritingPreview(projectId, scope, revision, value))
        publish(result.review)
        if (result.restored) setStatus(`已恢复上次选区，已保存 ${result.review.changed.length} 项候选提示词。`)
        if (result.outdated) setError(`${result.outdated} 项候选的来源已变化，请按最新资产重新写词。`)
      }
      setReady(true)
    })().catch(e => { if (live) setError(String(e)) })
    return () => { live = false; controller.current?.abort() }
  }, [api, projectId, settingsOnly, scope, source, library?.title, draftSkill, initialCategory, initialScene, reloadRequest])
  const all = library?.assets.filter(a => !a.archived) || []
  const visible = all.filter(a => (category === 'all' || a.category === category) && (!scene || a.usages.some(u => u.sceneId === scene)))
  const withChanges = new Set(changed.map(c => c.asset.id))
  const assetsById = new Map(all.map(a => [a.id, a]))
  const remaining = review.wanted.flatMap(id => {
    const asset = assetsById.get(id)
    return asset && !withChanges.has(id) ? [asset] : []
  })
  const locked = !ready || busy || !!changed.length
  const choose = (items: string[], include: boolean) => {
    const next = new Set(current.current.wanted)
    for (const id of items) { if (include) next.add(id); else next.delete(id) }
    edit({ wanted: [...next] })
  }
  const reset = () => { setError(''); setStatus(''); edit({ changed: [], accepted: [], writing: undefined, started: false }) }
  const closePanel = async () => {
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
    if (!api || !library || !remaining.length || controller.current) return
    const run = new AbortController()
    controller.current = run
    setBusy(true); setError(''); setStatus('正在读取写词规则…')
    try {
      await persist({ started: true })
      const promptSkillId = selection === followProject ? await api.getWritingDefault(projectId) || '' : selection
      await generateAssetPromptChanges({ projectId, canvasId, preferences, libraryAssets: library?.assets, skillId: draft?.skillId || doc?.skillSource?.skillId, promptSkillId,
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
          await persist({ changed: [...previous.changed, ...candidates], accepted: [...new Set([...previous.accepted,
            ...batch.filter(c => c.asset.prompt === c.asset.sourcePrompt).map(c => c.asset.id)])] })
        } })
      setStatus('写词完成，请逐项核对。')
    } catch (e) { setError(run.signal.aborted ? '已停止，已完成的改写可继续预览。' : e instanceof Error ? e.message : String(e)); setStatus('') }
    finally { controller.current = null; setBusy(false) }
  }
  const apply = async () => {
    const picked = changed.filter(c => accepted.has(c.asset.id))
    const using = reviewedWritingProfile(current.current.writing)
    if (!picked.length || !using || !api || busy) return
    setBusy(true); setError('')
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
          return { ...latest, skillSource: source, library: applyPromptChangesToLibrary(latest.library, checked(latest.library), using) }
        })
      }
      const adopted = new Set(picked.map(c => c.asset.id))
      const next = { ...current.current, changed: current.current.changed.filter(c => !adopted.has(c.asset.id)),
        wanted: current.current.wanted.filter(id => !adopted.has(id)), accepted: [] }
      await store.current!.write(next.wanted.length ? next : null)
      publish(next)
      onClose()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const saveDefault = async () => {
    if (!api || busy) return
    setBusy(true); setError('')
    try {
      if (!language || selectedByUser.current || selection !== projectDefault) await api.setWritingDefault(projectId, selection)
      if (language && language !== (doc?.imagePromptLanguage ?? 'en')) {
        await session.update(current => {
          if (!current) throw new Error('资产库已关闭，请重新打开项目写词设置。')
          return { ...current, imagePromptLanguage: language }
        })
      }
      onClose()
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const validateDraft = async () => {
    if (!draft || busy) return
    setBusy(true); setError('')
    try { await draft.apply(draft.raw); onClose() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return <section className="drama-sheet drama-writing-sheet" aria-label={settingsOnly ? '项目写词设置' : '批量写提示词'}>
    <header><h2>{settingsOnly ? '项目写词设置' : '批量写提示词'}</h2>
      <button onClick={() => void closePanel()} disabled={busy && !controller.current}>{closeIssue ? '重试保存并关闭' : '关闭'}</button></header>
    <PromptSkillPicker projectId={projectId} value={selection}
      onChange={id => { selectedByUser.current = true; if (settingsOnly) setSetting(id); else edit({ selection: id, writing: undefined }) }} projectDefault={settingsOnly ? undefined : projectDefault}
      label={settingsOnly ? '项目生图写词 Skill' : undefined} onInventoryDefault={id => {
        setProjectDefault(id)
        if (settingsOnly && !selectedByUser.current) setSetting(id)
      }}
      draftRuleName={draft?.writing?.profile.mode === 'builtin' ? '总表内置规范' : draft?.writing?.profile.source}
      disabled={!ready || locked} onImportingChange={setImporting} />
    {settingsOnly ? <>
      {doc && <ImagePromptLanguageField value={language ?? doc.imagePromptLanguage} onChange={setLanguage} disabled={busy} />}
      <p>生图、画布助手和项目 BOT 写新词时会跟随所选 Skill。把带有 SKILL.md 的文件夹、ZIP 或 .skill 文件放进写词目录，列表会自动更新。</p>
      <button className="primary" onClick={() => void saveDefault()} disabled={!ready || importing || busy}>保存项目默认</button>
    </> : <>
      {!changed.length && <><div className="drama-segments">
        <label>资产类别<select value={category} disabled={locked} onChange={e => edit({ category: e.target.value as typeof category })}>
          <option value="all">全部类别</option>{Object.entries(categoryNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>场次<select disabled={locked} value={scene} onChange={e => edit({ scene: e.target.value })}>
          <option value="">全部场次</option>{library?.scenes.map(s => <option key={s.id} value={s.id}>{sceneLabel(s)}</option>)}
        </select></label></div>
        <div className="drama-segments">
          <button disabled={locked} onClick={() => choose(visible.map(a => a.id), true)}>全选筛选结果</button>
          <button disabled={locked} onClick={() => edit({ wanted: visible.filter(assetNeedsWriting).map(a => a.id) })}>只选缺词资产</button>
          <button disabled={locked} onClick={() => edit({ wanted: [] })}>清空选择</button>
        </div>
        <div className="drama-writing-list">{visible.map(a => <label key={a.id} className="drama-check">
          <input type="checkbox" checked={wanted.has(a.id)} disabled={locked} onChange={e => choose([a.id], e.target.checked)} />
          {a.name}{a.prompt !== a.sourcePrompt && ' · 已编辑'}{assetNeedsWriting(a) && ' · 缺词'}
        </label>)}</div></>}
      {!!changed.length && <div className="drama-writing-list">{changed.map(change => <div key={change.asset.id}>
        <label className="drama-check"><input type="checkbox" checked={accepted.has(change.asset.id)} disabled={busy || !ready}
          onChange={e => { const ids = new Set(current.current.accepted); if (e.target.checked) ids.add(change.asset.id); else ids.delete(change.asset.id); edit({ accepted: [...ids] }) }} />
          采纳 {change.asset.name}{change.asset.prompt !== change.asset.sourcePrompt && ' · 曾编辑'}</label>
        <details open={changed.length === 1}><summary>对比新旧提示词</summary>
          <strong>当前</strong><p>{(wardrobeEditPrompt(change.asset) ?? change.asset.prompt) || '待补写'}</p><strong>候选</strong><p>{promptChangeForCard(change)}</p>
          {change.editPrompt && change.editPrompt !== change.prompt && <><strong>当前参考图编辑词</strong><p>{change.asset.dependencies[0]?.editPrompt}</p>
            <strong>候选参考图编辑词</strong><p>{change.editPrompt}</p></>}
          {!!change.statePrompts?.length && <section aria-label="候选分状态提示词">
            {change.statePrompts.map(state => <details key={state.label}>
              <summary>{state.label}</summary>
              <strong>正向提示词</strong><p>{state.prompt}</p>
              {state.negativePrompt && <><strong>负向提示词</strong><p>{state.negativePrompt}</p></>}
              {state.editPrompt && state.editPrompt !== state.prompt && <><strong>参考图编辑词</strong><p>{state.editPrompt}</p></>}
            </details>)}
          </section>}
        </details></div>)}</div>}
      {!!remaining.length && <button className="primary" disabled={busy || importing || !ready} onClick={() => void write()}>
        {review.started ? '继续写剩余' : '为所选资产写词'}（{remaining.length}）</button>}
      {draft && !changed.length && !all.some(assetNeedsWriting) && <button disabled={busy}
        onClick={() => void validateDraft()}>沿用现有提示词并校核</button>}
      {busy && controller.current && <button onClick={() => controller.current?.abort()}>停止写词</button>}
      {!!changed.length && <><button className="primary" disabled={busy || !ready || !accepted.size} onClick={() => void apply()}>采纳选中项（{accepted.size}）</button>
        <button disabled={busy || !ready} onClick={reset}>放弃预览并重新选择</button></>}
      {closeIssue && <button disabled={busy} onClick={onClose}>关闭并放弃未保存的更改</button>}
    </>}
    {status && <small role="status">{status}</small>}{error && <p role="alert">{error}</p>}
  </section>
}
