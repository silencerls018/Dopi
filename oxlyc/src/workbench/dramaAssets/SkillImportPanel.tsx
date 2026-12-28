import { useTranslation } from 'react-i18next'
import { flowLabel, flowLocale, flowSource, flowStatus } from './assetFlowLabels'
import { useEffect, useRef, useState } from 'react'
import { IconAlertCircle, IconCircleCheck, IconFolderOpen, IconLoader2 } from '@tabler/icons-react'
import { bundledDramaSkillId, type DramaSkillInfo } from '../../../electron/shared/dramaSkill'
import { SCRIPT_FILE_ACCEPT, SCRIPT_FILE_EXTENSIONS } from '../../../electron/shared/scriptFiles'
import { readScriptFile } from './readScriptFile'
import { getDesktopBridge } from '../../desktop/bridge'
import { extractWorkbenchDocumentText } from '../creation/creationAiModes'
import { useCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { listNativeCanvasSkills } from '../generationCanvas/agent/nativeCanvasClient'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { PromptFileDelivery } from './PromptFileDelivery'
import { ImportSummary } from './ImportSummary'
import { ScriptEvidenceReview } from './ScriptEvidenceReview'
import { SceneSupplementPanel } from './SceneSupplementPanel'
import { withLocationHeadings } from './originalBreakdownUnits'
import { addSceneSupplements } from '../../../electron/shared/drama/sceneSupplements'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { importDramaMasterTable, type DramaLibrary } from './model'
import { acceptBreakdownReply, activeProfile, breakdownNeedsModel, parseBreakdownReply, replaceBreakdownRaw, retryLastBreakdownUnit } from './originalBreakdown'
import { MissingSceneQuote } from './originalBreakdownMerge'
import { SceneQuoteCorrection } from './SceneQuoteCorrection'
import { BreakdownDelivery } from './BreakdownDelivery'
import { BreakdownProgress } from './BreakdownProgress'
import { nextAssetLabel, savedBreakdownProgress } from './breakdownStatus'
import { getSkillBreakdownTask, useSkillBreakdownTask, type SavedRun, type SkillPreview } from './skillBreakdownTask'
import { linkKnownCanvases } from '../../../electron/shared/drama/sceneCanvasLinks'
import { changeLibraryIdentity } from './identityDocument'
import { ImportIdentityChoices } from './ImportIdentityChoices'
import { followProject, PromptSkillPicker } from './PromptSkillPicker'
import './skillImportPanel.css'
import { DramaExecutionPicker } from './DramaExecutionPicker'
import { canvasExecutionChoice, type DramaExecutionSelection } from './dramaExecutionSelection'

type Props = {
  session: LibrarySession
  doc: LibraryDocument | null
  close: () => void
  background: () => void
  applied: () => void
}

function dramaBridge() {
  const bridge = getDesktopBridge()?.dramaAssets
  if (!bridge?.renderSkill) throw new Error(flowLabel('请重新启动包含全场次总表 Skill 的桌面端。'))
  return bridge
}

export function SkillImportPanel({ session, doc, close, background, applied }: Props) {
  useTranslation()
  const projectId = session.projectId
  const [language, setLanguage] = useState<LibraryDocument['imagePromptLanguage']>()
  const task = getSkillBreakdownTask(projectId)
  const job = useSkillBreakdownTask(task)
  const running = job.status === 'running' || job.status === 'pausing'
  const canvasId = useProjectCanvasStore((s) => s.activeCanvasId)
  const [picked, setPicked] = useState<DramaExecutionSelection | null>()
  const [sourceAvailable, setSourceAvailable] = useState(false)
  const [mode, setMode] = useState<'script' | 'json'>('script')
  const [skillId, setSkillId] = useState(doc?.skillSource?.skillId || bundledDramaSkillId)
  const [promptSkillId, setPromptSkillId] = useState(job.input?.promptSkillId ?? followProject)
  const [projectDefault, setProjectDefault] = useState('')
  const [promptImporting, setPromptImporting] = useState(false)
  const [installed, setInstalled] = useState<{ id: string; name: string }[]>([])
  const projectScript = () => useProjectCanvasStore.getState().projectId === projectId
    ? extractWorkbenchDocumentText(useWorkbenchStore.getState().workbenchDocument)
    : ''
  const [script, setScript] = useState(() => doc?.skillSource ? '' : projectScript())
  const [checkScript, setCheckScript] = useState('')
  const [json, setJson] = useState('')
  const [rules, setRules] = useState('')
  const [supplement, setSupplement] = useState(!!doc?.skillSource)
  const [confirmRestart, setConfirmRestart] = useState(false)
  const [supplementing, setSupplementing] = useState(false)
  const [localSaved, setSaved] = useState<SavedRun | null>(null)
  const saved = job.status === 'idle' ? localSaved : job.saved
  const { preferences } = useCanvasAssistantPreferences(projectId, saved?.canvasId ?? canvasId)
  const execution = picked === undefined ? canvasExecutionChoice(preferences) : picked
  const needsGeneration = !saved || breakdownNeedsModel(saved.draft)
  const writing = saved?.draft.assetWriting
  const pendingAsset = writing && writing.completed < writing.total ? writing : undefined
  const [localPreview, setLocalPreview] = useState<SkillPreview>()
  const preview = job.preview ?? localPreview
  const updatePreview = (next: SkillPreview) => {
    if (job.preview) task.review(next)
    else setLocalPreview(next)
  }
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [correction, setCorrection] = useState<string | null>(null)
  const [deliveryEdit, setDeliveryEdit] = useState<string | null>(null)
  const checkAttempts = useRef(0)
  const [check, setCheck] = useState<{ attempt: number; state: 'checking' | 'invalid' | 'failed' | 'saved'; issue?: MissingSceneQuote; segment: number }>()
  const quoteCorrection = useRef<HTMLDetailsElement>(null)
  const deliveryText = deliveryEdit ?? saved?.draft.rejectedReply?.text
  const awaitingSegment = !!saved && saved.draft.completed < saved.draft.units.length
  const hasDelivery = awaitingSegment && deliveryText !== undefined
  const revision = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const locked = useRef(false)
  const scriptFile = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (job.status === 'idle') return
    revision.current = job.revision
    setSaved(job.saved)
    const input = job.input
    if (input) {
      setScript(input.script)
      setRules(input.rules)
      setSkillId(input.skillId)
      setPromptSkillId(input.promptSkillId || '')
      setSupplement(input.supplement)
      setPicked(job.saved?.execution ?? input.execution)
    }
  }, [job.input, job.saved, job.revision, job.status])

  useEffect(() => {
    let live = true
    const beforeRead = task.snapshot()
    void Promise.resolve().then(listNativeCanvasSkills)
      .then((items) => {
        if (live) setInstalled(items.filter((item) => item.name === 'drama-master-table'))
      })
      .catch(() => {})
    void Promise.resolve()
      .then(() => Promise.allSettled([dramaBridge().readDraft(projectId), dramaBridge().getWritingDefault(projectId)]))
      .then(async ([savedDraft, writingDefault]) => {
        if (!live) return
        if (savedDraft.status === 'rejected') throw savedDraft.reason
        const snapshot = savedDraft.value
        if (writingDefault.status === 'fulfilled') setProjectDefault(writingDefault.value || '')
        else if (!snapshot.value) throw writingDefault.reason
        const latest = task.snapshot()
        const ownsDraft = latest.status === 'running' || latest.status === 'pausing'
        const sameDraft = latest.revision === snapshot.revision && !!latest.saved === !!snapshot.value
        if (latest !== beforeRead || ownsDraft || (latest.status !== 'idle' && sameDraft)) {
          setReady(true)
          return
        }
        const restored = snapshot.value as SavedRun | null
        if (restored && (restored.draft?.version !== 1 || !Array.isArray(restored.draft.units))) {
          throw new Error(flowLabel('无法识别暂存工作稿'))
        }
        if (latest.status !== 'idle') {
          task.clear()
          setError(flowLabel('另一窗口已更新拆解进度，已载入项目当前的工作稿。'))
        }
        revision.current = snapshot.revision
        setSaved(restored)
        if (restored) {
          if (restored.execution) setPicked(restored.execution)
          else if (restored.engine && restored.engine !== 'assistant') {
            const choices = (await dramaBridge().listExecutionApis(projectId)).filter(api => api.source === 'catalog' && api.modelKey === restored.engine)
            if (!live) return
            const choice = choices.length === 1 ? choices[0] : undefined
            setPicked(choice ? { kind: 'api', id: choice.id, label: choice.label } : null)
          }
          setScript(restored.draft.script)
          setRules(restored.rules)
          setSupplement(restored.supplement)
          setSkillId(restored.skillId)
          setPromptSkillId(restored.promptSkillId || '')
        }
        setReady(true)
      })
      .catch((e) => {
        if (live) setError(String(e))
      })
    return () => {
      live = false
      controller.current?.abort()
    }
  }, [projectId, task])

  const persist = async (next: SavedRun | null) => {
    revision.current = await dramaBridge().saveDraft(projectId, revision.current, next)
    task.clear()
    setSaved(next)
  }
  const perform = async (work: (signal: AbortSignal) => Promise<void>) => {
    if (locked.current) return
    locked.current = true
    const run = new AbortController()
    controller.current = run
    setBusy(true)
    setCheck(undefined)
    setError('')
    setProgress('')
    try {
      await work(run.signal)
    } catch (e) {
      setCheck(old => old?.state === 'checking' ? { ...old, state: 'failed' } : old)
      setError(run.signal.aborted ? flowLabel('已暂停，完成的分段已暂存。') : e instanceof Error ? e.message : String(e))
    } finally {
      controller.current = null
      locked.current = false
      setBusy(false)
      setProgress('')
    }
  }
  const validate = async (
    workDraft: Record<string, unknown>,
    fullScript: string,
    info: DramaSkillInfo,
    signal: AbortSignal,
    promptSource: string,
    base?: DramaLibrary,
  ) => {
    setProgress(flowLabel('正在用原版脚本校核工作稿和网页…'))
    const raw = withLocationHeadings(workDraft, fullScript)
    const library = importDramaMasterTable(raw, base)
    const result = await dramaBridge().renderSkill(projectId, raw, fullScript || undefined)
    signal.throwIfAborted()
    setLocalPreview({
      library,
      base,
      source: {
        skillId,
        version: info.version,
        sha256: info.sha256,
        promptSource,
        raw,
        script: fullScript,
        html: result.html,
        sourceChecked: result.sourceChecked,
      },
    })
  }
  const checkDelivery = async (text: string) => {
    if (!saved) return
    const receipt = { attempt: ++checkAttempts.current, segment: saved.draft.completed + 1 }
    setCheck({ ...receipt, state: 'checking' })
    let profile = saved.draft.rejectedReply?.profile
    if (!profile) {
      const snapshot = saved.writingSnapshot
      const info = await dramaBridge().skillInfo(projectId, saved.skillId, !snapshot && !saved.rules.trim() && !saved.promptSkillId)
      profile = await activeProfile({ ...info, ...(snapshot?.fromPackage
        ? { packagePrompt: saved.draft.promptRules, packageFingerprint: snapshot.fingerprint }
        : snapshot ? { selectedPromptSkill: { name: snapshot.source, fingerprint: snapshot.fingerprint, promptSkillId: saved.promptSkillId || undefined } } : {}) }, saved.draft.promptRules)
    }
    let checked
    try { checked = acceptBreakdownReply(saved.draft, text, profile) }
    catch (cause) {
      const lastError = cause instanceof Error ? cause.message : String(cause)
      if (saved.draft.lastError !== lastError || saved.draft.rejectedReply?.text !== text || !saved.draft.rejectedReply.profile) {
        await persist({ ...saved, draft: { ...saved.draft, lastError,
          rejectedReply: { ...saved.draft.rejectedReply, text, profile } } })
      }
      setCheck({ ...receipt, state: 'invalid', issue: cause instanceof MissingSceneQuote ? cause : undefined })
      throw cause
    }
    await persist({ ...saved, draft: checked, segmentChat: undefined })
    setDeliveryEdit(null)
    setCheck({ ...receipt, state: 'saved' })
  }
  const runImport = (regenerateRejected = false) => {
    if (locked.current || (mode === 'script' && promptImporting)) return
    setLocalPreview(undefined)
    setCheck(undefined)
    setError('')
    if (mode === 'json') {
      void perform(async (signal) => {
        const base = session.snapshot().document?.library
        const info = await dramaBridge().skillInfo(projectId, skillId, false)
        const raw = JSON.parse(json.replace(/^\uFEFF/, ''))
        await validate(
          raw,
          checkScript,
          info,
          signal,
          typeof raw?.meta?.prompt_profile?.source === 'string'
            ? raw.meta.prompt_profile.source
            : '沿用工作稿中的提示词',
          base,
        )
      })
      return
    }
    if (needsGeneration && (!execution || !sourceAvailable)) return
    void task
      .start({
        session,
        canvasId,
        preferences,
        engine: execution?.kind === 'api' ? execution.id : 'assistant',
        execution: execution ?? undefined,
        skillId,
        promptSkillId: promptSkillId === followProject ? projectDefault : promptSkillId,
        script,
        rules,
        supplement,
        saved: regenerateRejected && saved && deliveryEdit !== null ? { ...saved, draft: { ...saved.draft,
          rejectedReply: { text: deliveryEdit } } } : saved,
        regenerateRejected,
        revision: job.status === 'idle' ? revision.current : job.revision,
      })
      .catch((e) => setError(String(e)))
  }

  const refreshPreview = async () => {
    if (!preview) return
    const current = session.snapshot().document
    if (saved?.supplement) {
      const { baseDigest } = await import('./skillBreakdownRunner')
      if ((await baseDigest(current)) !== saved.base)
        throw new Error(flowLabel('后台拆解期间已导入另一份工作稿。请返回工作稿，按最新总表另起补集拆解。'))
    }
    updatePreview({
      ...preview,
      base: current?.library,
      library: importDramaMasterTable(preview.source.raw, current?.library),
      decisions: undefined,
    })
  }
  const commit = async () => {
    if (!preview) return
    const draftRevision = job.status === 'idle' ? revision.current : job.revision
    const finishDraftRevision = saved ? draftRevision : undefined
    const canvasProject = useProjectCanvasStore.getState()
    if (canvasProject.projectId !== projectId) throw new Error(flowLabel('请返回拆解所属项目，确认入库。'))
    const canvases = canvasProject.canvases
    await session.update((current) => {
      if (current?.library !== preview.base) throw new Error(flowLabel('资产库内容已变化，请重新校核并预览。'))
      const next: LibraryDocument = {
        ...current,
        version: 1,
        library: preview.library,
        ...(language && { imagePromptLanguage: language }),
        layout: current?.layout || {},
        generation: current?.generation || {},
        skillSource: preview.source,
        ...(finishDraftRevision !== undefined && { completedSkillDraftRevision: finishDraftRevision }),
        sceneCanvases: linkKnownCanvases(
          preview.library.scenes,
          canvases,
          current?.sceneCanvases,
        ),
      }
      return (preview.decisions || []).reduce(changeLibraryIdentity, next)
    }, finishDraftRevision)
    task.clear()
    applied()
  }
  const displayedError = check?.state === 'checking' ? '' : (error || job.error || saved?.draft.lastError || '')
    .replace(/^(?:Error: )?Error invoking remote method 'oxlyc:drama-assets:render-skill': (?:Error: )?/u, '')
    .replace('原版总表校验失败。[ERROR] ', flowLabel('全剧校核未通过。'))
  const finalCheckFailed = saved && !needsGeneration && !!saved.draft.lastError
  const setSource = mode === 'json' ? setCheckScript : setScript
  const readProjectScript = () => {
    const text = projectScript()
    if (!text) { setError(flowLabel('当前项目剧本为空。')); return }
    setSource(text)
    setError('')
  }
  const switchMode = () => {
    task.clear()
    setMode(mode === 'script' ? 'json' : 'script')
    setError('')
  }
  const restart = () => void perform(async () => {
    await persist(null)
    setDeliveryEdit(null)
    setCorrection(null)
    setConfirmRestart(false)
  })
  if (supplementing && preview) return <SceneSupplementPanel projectId={projectId} library={preview.library}
    raw={preview.source.raw} script={preview.source.script} execution={execution} close={() => setSupplementing(false)}
    apply={async (id, items) => {
      const library = addSceneSupplements(preview.library, id, items)
      const raw = { ...preview.source.raw, dopi_asset_supplements: library.supplements }
      const next = { ...preview, library, source: { ...preview.source, raw } }
      if (job.preview && saved) {
        const pending = { ...saved, draft: { ...saved.draft, raw } }
        const revision = await dramaBridge().saveDraft(projectId, job.revision, pending)
        task.review(next, preview.source, { saved: pending, revision })
      } else setLocalPreview(next)
    }} />
  const stage = running ? 'running' : preview ? 'review' : saved ? 'resume' : mode
  const draft = job.saved?.draft
  const fileButton = (
    <button type="button" className="drama-script-file-button" disabled={busy || !ready}
      title={SCRIPT_FILE_EXTENSIONS.join(flowLabel('、'))} onClick={() => scriptFile.current?.click()}>
      <IconFolderOpen size={15} stroke={1.8} aria-hidden="true" />{flowLabel('选择剧本文件')}
    </button>
  )
  return (
    <section className="drama-sheet drama-script-form" data-stage={stage} aria-label={flowLabel('用全场次总表拆剧本')}>
      <header>
        <h2>{running ? flowLabel('正在拆解剧本') : preview ? flowLabel('核对分析结果') : finalCheckFailed ? flowLabel('分段已保存，全剧校核未通过') : saved?.draft.rejectedReply && saved.draft.lastError ? flowLabel('工作稿校核未通过') : saved ? flowLabel('继续上次分析') : mode === 'json' ? flowLabel('导入已有工作稿') : flowLabel('分析剧本')}</h2>
        <button onClick={close} disabled={!running && busy}>{running ? flowLabel('返回资产库') : flowLabel('关闭')}</button>
      </header>
      <div className="drama-script-body" key={stage}>
        {running ? (
          <>
            <BreakdownProgress job={job} />
            {draft?.raw && <BreakdownDelivery raw={draft.raw} />}
            <small>{flowLabel('后台运行后，可从画布或全剧资产库查看进度。')}</small>
          </>
        ) : preview ? (
          <>
            <p>
              {flowLabel('原版 Skill ')}{preview.source.version} ·{' '}
              {preview.source.sourceChecked ? flowLabel('已对照剧本原文') : flowLabel('已校核工作稿，未对照全剧原文')}
            </p>
            <p>{flowLabel('写词来源 · ')}{flowSource(preview.source.promptSource)}</p>
            <PromptFileDelivery projectId={projectId} library={preview.library} file={preview.promptFile} />
            <button disabled={!preview.library.scenes.length} onClick={() => setSupplementing(true)}>{flowLabel('补漏')}</button>
            <ImportSummary
              language={language ?? doc?.imagePromptLanguage} onLanguageChange={setLanguage}
              previous={preview.base}
              preview={preview.library}
              todos={preview.library.todos || []}
              setPreview={(library) => updatePreview({ ...preview, library })}
            />
            <ImportIdentityChoices
              assets={preview.library.assets}
              rules={preview.decisions || []}
              change={(decisions) => updatePreview({ ...preview, decisions })}
            />
            <ScriptEvidenceReview library={preview.library} sourceChecked={preview.source.sourceChecked} />
            {preview.base !== doc?.library && (
              <p role="status">
                {flowLabel('资产库已更新。刷新预览可保留最新的卡片修改，无需重新拆解。')}{' '}
                <button disabled={busy} onClick={() => void perform(refreshPreview)}>
                  {flowLabel('刷新入库预览')}
                </button>
              </p>
            )}
          </>
        ) : (
          <div className="drama-script-columns">
            <div className="drama-script-inputs">
              {saved ? (
                <div className="drama-script-checkpoint">
                  <strong>{writing ? savedBreakdownProgress(saved.draft) : saved.draft.completed
                    ? flowLabel('已暂存 {0} / {1} 段', saved.draft.completed, saved.draft.units.length)
                    : hasDelivery ? flowLabel('已收到第 1 段工作稿') : flowLabel('剧本已保存，第 1 段尚未完成')}</strong>
                  <p>{saved.draft.script.trim().split(/\r?\n/, 1)[0]}</p>
                  <p>{pendingAsset ? flowLabel('待写提示词：{0}', nextAssetLabel(pendingAsset))
                    : hasDelivery ? flowLabel('第 {0} 段可直接查看、修订并在本地校核。', saved.draft.completed + 1)
                    : awaitingSegment ? flowLabel('继续时从第 {0} 段接着处理。', saved.draft.completed + 1)
                    : flowLabel('工作稿已保存，可以继续校核。')}</p>
                  {saved.draft.raw && <BreakdownDelivery raw={saved.draft.raw} />}
                  {hasDelivery && <>{saved.draft.rejectedReply && <small>{flowLabel('已保留模型回复 · ')}{saved.draft.rejectedReply.text.length.toLocaleString(flowLocale())}{flowLabel(' 字符')}</small>}<BreakdownDelivery text={deliveryText} /></>}
                  {hasDelivery && check?.issue && <SceneQuoteCorrection key={check.attempt} issue={check.issue} detailsRef={quoteCorrection}
                    source={saved.draft.units[saved.draft.completed].text} busy={busy} apply={quote => void perform(async () => {
                      const raw = parseBreakdownReply(deliveryText)
                      const issue = check.issue!
                      const rows = (raw.source_check as Record<string, { quote: string }[]>)[issue.scene]
                      if (rows?.[issue.entry]?.quote !== issue.quote) throw new Error(flowLabel('工作稿已变更，请重新校核后选择摘句。'))
                      rows[issue.entry].quote = quote
                      const text = JSON.stringify(raw, null, 2)
                      setDeliveryEdit(text)
                      await checkDelivery(text)
                    })} />}
                  {awaitingSegment && <details open={hasDelivery || undefined}>
                    <summary>{flowLabel('本段交付文件与原始回复')}</summary>
                    <label>{flowLabel('读取本段 JSON 文件')}<input aria-label={flowLabel('读取本段 JSON 文件')} type="file" accept=".json,application/json" disabled={busy}
                      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void perform(async () => {
                        if (file.size > 8 * 1024 * 1024) throw new Error(flowLabel('工作稿文件最多 8 MB。'))
                        setDeliveryEdit(await file.text())
                      }) }} /></label>
                    {hasDelivery && <label>{flowLabel('本段工作稿正文')}<textarea aria-label={flowLabel('本段工作稿正文')} rows={7} value={deliveryText}
                      disabled={busy} onChange={event => { setCheck(undefined); setDeliveryEdit(event.target.value) }} /></label>}
                  </details>}
                </div>
              ) : mode === 'script' ? (
                <div className="drama-script-source">
                  <div className="drama-script-row">
                    <label htmlFor="drama-script-text">{supplement ? flowLabel('新增场次原文') : flowLabel('剧本原文')}</label>
                    {fileButton}
                  </div>
                  <textarea id="drama-script-text" rows={6} aria-label={flowLabel('剧本原文')}
                    placeholder={supplement ? flowLabel('粘贴要补入的场次，或选择剧本文件…') : flowLabel('粘贴剧本，或选择 Word、PDF、Final Draft 等文件…')}
                    value={script} disabled={busy || !ready} onChange={e => setScript(e.target.value)} />
                </div>
              ) : (
                <>
                  <label>{flowLabel('原版工作稿 JSON')}
                    <input aria-label={flowLabel('原版工作稿 JSON')} type="file" accept=".json" disabled={busy}
                      onChange={e => {
                        const file = e.target.files?.[0]
                        if (file) void perform(async () => setJson(await file.text()))
                      }} />
                  </label>
                  <details><summary>{flowLabel('粘贴或修订工作稿')}</summary>
                    <textarea aria-label={flowLabel('工作稿 JSON 正文')} rows={5} value={json} disabled={busy}
                      onChange={e => setJson(e.target.value)} />
                  </details>
                  <details><summary>{flowLabel('对照剧本原文（选填）')}</summary>
                    <textarea aria-label={flowLabel('校核用剧本原文')} rows={4} value={checkScript} disabled={busy}
                      onChange={e => setCheckScript(e.target.value)} />
                    <div className="drama-script-row">
                      <button className="drama-script-link" disabled={busy} onClick={readProjectScript}>{flowLabel('读取当前项目剧本')}</button>
                      {fileButton}
                    </div>
                  </details>
                </>
              )}
              {!saved && <input type="file" hidden ref={scriptFile} aria-label={flowLabel('选择剧本文件')}
                accept={SCRIPT_FILE_ACCEPT} disabled={busy || !ready} onChange={e => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void perform(async signal => {
                    setProgress(flowLabel('正在提取剧本正文…'))
                    const text = await readScriptFile(file)
                    signal.throwIfAborted()
                    setSource(text)
                  })
                }} />}
              <details className="drama-script-settings" key={mode + (saved ? '-resume' : '-new')}>
                <summary><span>{flowLabel('分析设置')}</span>
                  {mode === 'script' && <small>{flowLabel('全场次总表')}</small>}
                </summary>
                <div className="drama-script-fields">
                  {mode === 'script' && <>
                    {!saved && <button className="drama-script-link" disabled={busy}
                      onClick={readProjectScript}>{flowLabel('读取当前项目剧本')}</button>}
                    {doc?.skillSource && <label className="drama-check">
                      <input type="checkbox" checked={supplement} disabled={busy || !!saved}
                        onChange={e => setSupplement(e.target.checked)} />
                      {flowLabel('补入新场次，沿用已有资产与提示词')}
                    </label>}
                    <PromptSkillPicker projectId={projectId} value={promptSkillId} projectDefault={projectDefault} onInventoryDefault={setProjectDefault} onChange={setPromptSkillId}
                      onImportingChange={setPromptImporting} disabled={busy || !!saved} />
                    <details><summary>{flowLabel('手填本次写词规则')}</summary>
                      <textarea aria-label={flowLabel('本次写词规则')} rows={4} placeholder={flowLabel('填写后优先使用这里的规则')}
                        value={rules} disabled={busy || !!saved} onChange={e => setRules(e.target.value)} />
                    </details>
                  </>}
                  <label>{flowLabel('拆剧本 Skill')}
                    <select disabled={busy || !!saved} value={skillId} onChange={e => setSkillId(e.target.value)}>
                      <option value={bundledDramaSkillId}>{flowLabel('全场次总表 1.7.1 · 随应用提供')}</option>
                      {installed.map((item, i) => <option key={item.id} value={item.id}>{flowLabel('技能库 · ')}{item.name}{flowLabel('（')}{i + 1}{flowLabel('）')}</option>)}
                      {skillId !== bundledDramaSkillId && !installed.some(s => s.id === skillId) &&
                        <option value={skillId}>{flowLabel('项目绑定的技能库条目')}</option>}
                    </select>
                  </label>
                  {saved && <details>
                    <summary>{flowLabel('查看暂存剧本')}</summary><pre>{saved.draft.script}</pre>
                  </details>}
                  {saved?.draft.raw && !pendingAsset && (
                    <details>
                      <summary>{flowLabel('修订暂存工作稿')}</summary>
                      <textarea aria-label={flowLabel('修订暂存工作稿')} rows={8}
                        value={correction ?? JSON.stringify(saved.draft.raw, null, 2)}
                        disabled={busy} onChange={e => setCorrection(e.target.value)} />
                      <button disabled={busy || correction === null} onClick={() => void perform(async () => {
                        await persist({ ...saved, draft: replaceBreakdownRaw(saved.draft, JSON.parse(correction!)) })
                        setCorrection(null)
                      })}>{flowLabel('保存修订')}</button>
                      {saved.draft.completed > 0 && <button disabled={busy} onClick={() => void perform(async () => {
                        await persist({ ...saved, draft: retryLastBreakdownUnit(saved.draft) })
                        setCorrection(null)
                      })}>{flowLabel('退回末段重新拆解')}</button>}
                    </details>
                  )}
                  {saved && !confirmRestart && <button className="drama-script-link" disabled={busy}
                    onClick={() => setConfirmRestart(true)}>{flowLabel('另起拆解')}</button>}
                </div>
              </details>
            </div>
            {mode === 'script' && needsGeneration && <DramaExecutionPicker compactWhenReady
              projectId={projectId} preferences={preferences} value={execution}
              onChange={setPicked} disabled={busy || !ready} onAvailabilityChange={setSourceAvailable} />}
          </div>
        )}
      </div>
      <footer className="drama-script-footer">
        {!running && (check || progress || displayedError) && <div className="drama-script-feedback" data-check={check?.state}>
          {check && <strong className="drama-check-receipt" role="status" key={check.attempt}>
            {check.state === 'checking' ? <IconLoader2 size={16} /> : check.state === 'saved' ? <IconCircleCheck size={16} /> : <IconAlertCircle size={16} />}
            {check.state === 'checking' ? flowLabel('正在本地校核…')
              : check.state === 'saved' ? flowLabel('第 {0} 段已通过校核并保存', check.segment)
              : check.state === 'invalid' ? flowLabel('第 {0} 次本地校核未通过', check.attempt)
                : flowLabel('第 {0} 次本地校核未完成', check.attempt)}
          </strong>}
          {check?.issue && <button className="drama-quote-locate" onClick={() => {
            if (quoteCorrection.current) {
              quoteCorrection.current.open = true
              quoteCorrection.current.scrollIntoView({ block: 'nearest' })
            }
          }}>{flowLabel('定位第 {0} 场摘句', check.issue.scene)}</button>}
          {progress && <p role="status">{progress}</p>}
          {displayedError && <p role="alert">{flowStatus(displayedError)}</p>}
        </div>}
        {running ? (
          <div className="drama-script-actions">
            <button disabled={job.status === 'pausing'} onClick={() => task.pause()}>{flowLabel('暂停拆解')}</button>
            <button className="primary" onClick={background}>{flowLabel('后台运行')}</button>
          </div>
        ) : preview ? (
          <div className="drama-script-actions">
            <button disabled={busy} onClick={() => { task.clear(); setLocalPreview(undefined) }}>{flowLabel('返回工作稿')}</button>
            <button className="primary" disabled={!ready || busy || preview.base !== doc?.library}
              onClick={() => void perform(commit)}>{flowLabel('铺入资产库')}</button>
          </div>
        ) : confirmRestart && saved ? (
          <div className="drama-script-restart" role="group" aria-label={flowLabel('确认另起分析')}>
            <p>{flowLabel('清除上次暂存进度，重新准备剧本？')}</p>
            <div className="drama-script-row">
              <button disabled={busy} onClick={() => setConfirmRestart(false)}>{flowLabel('保留进度')}</button>
              <button disabled={busy} onClick={restart}>{flowLabel('清除暂存并另起分析')}</button>
            </div>
          </div>
        ) : (
          <div className="drama-script-actions">
            {!saved && <button className="drama-script-link" disabled={busy || !ready} onClick={switchMode}>
              {mode === 'script' ? flowLabel('已有工作稿') : flowLabel('返回剧本分析')}
            </button>}
            {hasDelivery && <button disabled={!ready || busy || !sourceAvailable || !execution}
              onClick={() => { runImport(true); setDeliveryEdit(null) }}>{flowLabel('请模型重新生成本段')}</button>}
            {hasDelivery ? <button className="primary" disabled={!ready || busy || !deliveryText?.trim()}
              onClick={() => void perform(() => checkDelivery(deliveryText!))}>{check?.state === 'checking' ? flowLabel('正在本地校核…') : flowLabel('本地校核并保存本段')}</button> : <button className="primary" disabled={!ready || busy ||
              (mode === 'json' ? !json.trim() : promptImporting || !script.trim() || (needsGeneration && (!execution || !sourceAvailable)))}
              onClick={() => runImport()}>
              {mode === 'json' || (saved && !needsGeneration) ? flowLabel('校核并预览')
                : pendingAsset ? flowLabel('继续写第 {0} 项提示词', pendingAsset.completed + 1)
                : saved ? flowLabel('继续第 {0} 段', saved.draft.completed + 1) : flowLabel('开始分析')}
            </button>}
          </div>
        )}
      </footer>
    </section>
  )
}
