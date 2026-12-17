import { useEffect, useMemo, useState } from 'react'
import type { AnalysisDetail, ProjectAnalysisSummary } from '../../../electron/shared/drama/projectAnalysis'
import type { DramaSkillSource } from '../../../electron/shared/dramaSkill'
import { getDesktopBridge } from '../../desktop/bridge'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { CharacterRelations } from './CharacterRelations'
import { HtmlReference } from './HtmlReference'
import { ImportIdentityChoices, type PairDecision } from './ImportIdentityChoices'
import { PromptFileDelivery } from './PromptFileDelivery'
import { ImportSummary } from './ImportSummary'
import { SceneSupplementPanel } from './SceneSupplementPanel'
import { addSceneSupplements } from '../../../electron/shared/drama/sceneSupplements'
import { changeLibraryIdentity } from './identityDocument'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { assetNeedsWriting, importDramaMasterTable, type DramaLibrary } from './model'
import { exportDramaLibrary } from './persistence'
import { PromptRewritePanel } from './PromptRewritePanel'
import { linkKnownCanvases } from '../../../electron/shared/drama/sceneCanvasLinks'
import { AnalysisTaskMenu, ContinueAnalysisButton, type ResumeAnalysis } from './AnalysisTaskMenu'
import { taskStatus, taskTitle } from './analysisTaskText'

const bridge = () => getDesktopBridge()?.dramaAssets
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

type EntriesProps = {
  projectId: string
  open: (id: string) => void
  resume: ResumeAnalysis
  emptyLibrary?: boolean
  hidden?: boolean
}

export function AnalysisTaskEntries(props: EntriesProps) {
  return <ProjectAnalysisTasks key={props.projectId} {...props} />
}

function ProjectAnalysisTasks({ projectId, hidden, ...actions }: EntriesProps) {
  const [tasks, setTasks] = useState<ProjectAnalysisSummary[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (hidden) return
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const rows = await bridge()?.analyses(projectId)
        if (live && rows) {
          setTasks(rows)
          setError('')
        }
      } catch (e) {
        if (live) setError(messageOf(e))
      } finally {
        if (live) timer = setTimeout(refresh, 4000)
      }
    }
    void refresh()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [projectId, hidden])
  return <AnalysisTaskMenu tasks={tasks} error={error} hidden={hidden} {...actions} />
}

type Preview = { source: DramaSkillSource; library: DramaLibrary; previous?: DramaLibrary }
type Props = {
  id: string
  session: LibrarySession
  doc: LibraryDocument | null
  close: () => void
  applied: () => void
  resume: ResumeAnalysis
}
export function ChatAnalysisPanel({ id, session, doc, close, applied, resume }: Props) {
  const [task, setTask] = useState<AnalysisDetail>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<'summary' | 'graph' | 'html' | 'write'>('summary')
  const [preview, setPreview] = useState<Preview>()
  const [supplementing, setSupplementing] = useState(false)
  const [decisions, setDecisions] = useState<PairDecision[]>([])
  const projectId = session.projectId
  const [language, setLanguage] = useState<LibraryDocument['imagePromptLanguage']>()
  const [cardsSaved, setCardsSaved] = useState(false)
  const published = cardsSaved || doc?.appliedAnalysisTasks?.includes(id)
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const api = bridge()
        if (!api) throw new Error('请在桌面端打开项目')
        const t = await api.analysis(projectId, id)
        if (!live) return
        setTask(t)
        if (t.status === 'collecting') timer = setTimeout(refresh, 3000)
      } catch (e) {
        if (live) setError(messageOf(e))
      }
    }
    void refresh()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [projectId, id])
  const library = useMemo(
    () => (task?.raw ? importDramaMasterTable(task.raw, undefined, true) : undefined),
    [task?.raw],
  )
  const draft = !published && task?.status === 'analysis' && task.completed === task.total && task.total > 0
    ? library : undefined
  const missingPrompts = draft?.assets.filter(assetNeedsWriting).length ?? 0
  const canAddCards = !!draft?.scenes.length && missingPrompts > 0 && task?.mode === 'analysis' && !task.error
  const hasPendingProps = draft?.assets.some(a => a.propProduction?.status === 'review' && !a.propProduction.decision)
  // A published draft retains its own cast and scenes. Replay the project's
  // saved merge/split decisions when locating those costumes in today's library.
  const graphLibrary = useMemo(() => view === 'graph' && published && task?.raw && doc?.library
    ? importDramaMasterTable(task.raw, doc.library, true) : library, [view, published, task?.raw, doc?.library, library])
  async function perform(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  async function prepare() {
    const api = bridge()
    if (!api) throw new Error('请重新启动桌面端')
    await session.load()
    const state = session.snapshot()
    if (state.error) throw new Error(state.error)
    const previous = state.document?.library
    const result = await api.prepareAnalysis(projectId, id)
    const bytes = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(previous ?? null))),
    )
    if (Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('') !== result.base)
      throw new Error('资产库已变化，请刷新入库预览')
    setPreview({ source: result.source, library: importDramaMasterTable(result.source.raw, previous), previous })
    setDecisions([])
  }
  async function publishCards() {
    if (!task || !canAddCards) return
    if (useProjectCanvasStore.getState().projectId !== projectId) throw new Error('请返回分析所属项目')
    const api = bridge()
    if (!api?.publishAnalysisCards) throw new Error('请重新启动桌面端后再入库')
    await api.publishAnalysisCards(projectId, id, task.revision)
    setCardsSaved(true)
    await session.load()
    const state = session.snapshot()
    if (state.error || !state.document?.appliedAnalysisTasks?.includes(id))
      throw new Error('资产卡已保存，请重新载入资产库。' + state.error)
    applied()
  }
  async function commit() {
    if (!preview || !task) return
    const active = useProjectCanvasStore.getState()
    if (active.projectId !== projectId) throw new Error('请返回分析所属项目')
    await session.update(
      (current) => {
        if (current?.library !== preview.previous) throw new Error('资产库已变化，请刷新入库预览')
        const next: LibraryDocument = {
          ...current,
          version: 1,
          layout: current?.layout || {},
          generation: current?.generation || {},
          skillSource: preview.source,
          library: preview.library,
          ...(language && { imagePromptLanguage: language }),
          appliedAnalysisTasks: [...new Set([...(current?.appliedAnalysisTasks || []), id])],
          sceneCanvases: linkKnownCanvases(preview.library.scenes, active.canvases, current?.sceneCanvases),
        }
        return decisions.reduce(changeLibraryIdentity, next)
      },
      undefined,
      { taskId: id, revision: task.revision },
    )
    applied()
  }
  if (supplementing && preview) return <SceneSupplementPanel projectId={projectId} library={preview.library}
    script={preview.source.script} raw={preview.source.raw} close={() => setSupplementing(false)}
    apply={async (id, items) => {
      const library = addSceneSupplements(preview.library, id, items)
      setPreview({ ...preview, library, source: { ...preview.source, raw: { ...preview.source.raw, dopi_asset_supplements: library.supplements } } })
    }} />
  if (view === 'write' && task?.raw && library)
    return (
      <PromptRewritePanel
        session={session}
        doc={doc}
        draft={{
          taskId: id,
          raw: task.raw,
          library,
          writing: task.writing,
          apply: async (raw) => {
            const api = bridge()
            if (!api) throw new Error('请重新启动桌面端')
            const updated = await api.analysisPrompts(projectId, id, task.revision, raw)
            setTask(updated)
            setView('summary')
          },
        }}
        onClose={() => setView('summary')}
      />
    )
  if (view === 'html' && task?.source)
    return <HtmlReference source={{ name: '全场次总表', html: task.source.html }} close={() => setView('summary')} />
  return (
    <section aria-label="对话分析结果" className="drama-sheet drama-analysis-sheet">
      <header>
        <h2>{task ? taskTitle(task) : '项目分析'}</h2>
        <button disabled={busy} onClick={close}>返回资产库</button>
      </header>
      <div className="drama-analysis-content" role="region" aria-label="分析与入库核对" tabIndex={0}>
        {task && (
          <>
            <p>
              {published ? '已入库' : taskStatus(task)} · 已收 {task.completed} / {task.total} 段
              {task.status !== 'analysis' && ' · ' + task.promptSource}
            </p>
            {library && (
              <p>
                {library.scenes.length} 场 · {library.assets.length} 项资产
                {missingPrompts > 0 && ' · ' + missingPrompts + ' 项待写词'}
              </p>
            )}
            {library && task.status === 'analysis' && (
              <details>
                <summary>{published ? '查看入库时的清单' : '查看资产草稿'}</summary>
                {library.assets.map((asset) => (
                  <p key={asset.id}>
                    {asset.name} · {asset.scope || '制作参考'} · {assetNeedsWriting(asset) ? '待写词' : '已写词'}
                  </p>
                ))}
              </details>
            )}
            {task.status !== 'collecting' && library && <PromptFileDelivery projectId={projectId} library={library} file={task.promptFile} />}
            {task.raw && (
              <div className="drama-segments">
                <button aria-pressed={view === 'graph'} onClick={() => setView(view === 'graph' ? 'summary' : 'graph')}>
                  人物关系图
                </button>
                {task.source && (
                  <>
                    <button onClick={() => setView('html')}>打开全屏总表</button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          await exportDramaLibrary(
                            projectId,
                            (library?.title || '全剧') + ' · 全场次总表.html',
                            task.source!.html,
                          )
                        })
                      }
                    >
                      导出离线 HTML
                    </button>
                  </>
                )}
                {draft && !canAddCards && <button onClick={() => setView('write')}>
                  {missingPrompts ? '补写缺失提示词' : '校核已有提示词'}
                </button>}
              </div>
            )}
            {view === 'graph' && task.raw && <CharacterRelations raw={task.raw} library={graphLibrary} document={doc} script={task.script} />}
            {task.status === 'collecting' && !published && <>
              {task.finalReviewError ? <>
                <p>末段工作稿已保存，总表校验需要修正。</p>
                <p role="alert">{task.finalReviewError}</p>
              </> : task.nextUnitLabel && <p>下一段 · {task.nextUnitLabel}</p>}
              {task.error && !(task.finalReviewError && task.error.startsWith(task.finalReviewError)) &&
                <p role="alert">上次提交遇到的问题：{task.error}</p>}
              <ContinueAnalysisButton id={id} resume={resume} />
            </>}
            {task.status !== 'collecting' && task.error && <p role="alert">{task.error}</p>}
            {task.source && !published && (
              <button disabled={busy} onClick={() => void perform(prepare)}>
                {preview ? '刷新入库预览' : '预览入库'}
              </button>
            )}
          </>
        )}
        {preview && !published && (
          <>
            <button onClick={() => setSupplementing(true)}>补漏</button>
            <ImportSummary
              language={language ?? doc?.imagePromptLanguage} onLanguageChange={setLanguage}
              previous={preview.previous}
              preview={preview.library}
              todos={preview.library.todos || []}
              setPreview={(library) => setPreview({ ...preview, library })}
            />
            <ImportIdentityChoices assets={preview.library.assets} rules={decisions} change={setDecisions} />
          </>
        )}
      </div>
      {(error || canAddCards || (preview && !published)) && (
        <footer className="drama-analysis-actions">
          {error && <p role="alert">{error}</p>}
          {canAddCards && <>
            <p className="drama-analysis-card-note" id="drama-analysis-card-note">
              保留已有内容，新增资产会放到画布的角色、场景和道具分类。入库时不写词、不生成图片。
              {hasPendingProps && <span>新道具单独建卡，可在「道具制作取舍」中调整。</span>}
            </p>
            <div className="drama-analysis-card-actions">
              <button disabled={busy} onClick={() => setView('write')}>补写缺失提示词</button>
              <button className="primary" disabled={busy} aria-describedby="drama-analysis-card-note" onClick={() => void perform(publishCards)}>
                {busy ? '正在入库…' : '铺入资产库'}
              </button>
            </div>
          </>}
          {preview && !published && (
            <button className="primary" disabled={busy} onClick={() => void perform(commit)}>
              铺入资产库
            </button>
          )}
        </footer>
      )}
    </section>
  )
}
