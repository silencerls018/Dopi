import { DRAMA_REVEAL_CANVAS_EVENT } from '../../../electron/shared/dramaAnalysisTool'
import React from 'react'
import { createPortal } from 'react-dom'
import {
  IconAdjustmentsHorizontal, IconBox, IconBuildingSkyscraper, IconCheck, IconChevronDown, IconLayoutGrid, IconListTree, IconMaximize,
  IconMinimize, IconMovie, IconPhotoStar, IconSearch, IconSortAscending2, IconTable, IconUser, IconWriting, IconX,
} from '@tabler/icons-react'
import { AssetBoard } from './AssetBoard'
import { PropProductionReview } from './PropProductionReview'
import { decideProp, isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { SceneSupplementPanel } from './SceneSupplementPanel'
import { addSceneSupplements } from '../../../electron/shared/drama/sceneSupplements'
import { CharacterWardrobeBoard } from './CharacterWardrobeBoard'
import { buildCharacterGroups, type CharacterGroup } from './characterLooks'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { ImagePreviewDialog } from '../../media/ImagePreviewDialog'
import { useHoverMediaPreview } from '../../media/useHoverMediaPreview'
import { resolveDramaImagePreview, type DramaImagePreview } from './dramaImagePreview'
import { reportNodeId } from './assetBoardLayout'
import { boardOrders, orderBoardAssets, readBoardOrder, type BoardOrder } from './assetBoardOrder'
import { matchesBoardSearch } from './assetBoardSearch'
import { buildSceneVariantGroups, type SceneVariant, type SceneVariantGroup } from './sceneVariants'
import { AssetInspector } from './AssetInspector'
import { GenerationPanel, type TurnaroundDraft } from './GenerationPanel'
import type { VersionPrompt } from './generationWriting'
import { getDramaGenerationPreview } from './generationPreviewSession'
import { readCharacterTurnaroundPrompt } from '../generationCanvas/fixation/characterTurnaroundPromptPreference'
import { ImportPanel } from './ImportPanel'
import { ReportView } from './ReportView'
import { renderDramaReportHtml } from './reportExport'
import { exportPromptFile } from './promptFile'
import { exportDramaLibrary } from './persistence'
import { categoryNames, getLibrarySession, useLibraryState, type Point } from './librarySession'
import type { DramaAssetCategory } from './model'
import './dramaWorkspace.css'
import './dramaLibraryWindow.css'
import { useDramaLibraryWindow } from './useDramaLibraryWindow'
import { HtmlReference } from './HtmlReference'
import { LibraryIdentityPanel } from './LibraryIdentityPanel'
import { LibraryBackupMenu } from './LibraryBackupMenu'
import { canReviewDramaImages, getStaleDramaAssets } from './generation'
import { SkillImportPanel } from './SkillImportPanel'
import { PromptRewritePanel } from './PromptRewritePanel'
import { ProjectPromptSkillPicker } from './PromptSkillPicker'
import { AnalysisTaskEntries, ChatAnalysisPanel } from './ChatAnalysisPanel'
import { getSkillBreakdownTask } from './skillBreakdownTask'
import { BreakdownTaskNotice } from './BreakdownProgress'
import { OriginalReport } from './OriginalReport'
import { CharacterRelations } from './CharacterRelations'
import { linkKnownCanvases, SceneCanvasLink } from './SceneCanvasLink'
import { SceneProduction } from './SceneProduction'
import { CandidateReview } from './CandidateReview'
import { DramaBatchControls } from './DramaBatchControls'
import { getDesktopBridge } from '../../desktop/bridge'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'

type Panel = 'prop-review' | 'supplement' | 'import' | 'skill' | 'generate' | 'turnaround' | 'inspect' | 'versions' | 'identity' | 'candidates' | 'writing-settings' | 'rewrite' | 'analysis' | null
type WorkspaceView = 'assets' | 'relations' | 'production'
function readProductionScene(projectId: string) {
  try { return localStorage.getItem('oxlyc:drama-production-scene:' + projectId) || '' } catch { return '' }
}
const noCanvases: { id: string; name: string }[] = []
const categoryIcons = { all: IconLayoutGrid, character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
type WorkspaceProps = {
  projectId: string
  request: { openSkill?: boolean; taskId?: string }
  ownerDocument?: Document
  close: () => void
}

export default function DramaWorkspace({ projectId, request, ownerDocument, close }: WorkspaceProps) {
  const workspaceDocument = ownerDocument ?? document
  const viewWindow = workspaceDocument.defaultView!
  const { taskId: initialTask, openSkill } = request
  const session = React.useMemo(() => getLibrarySession(projectId), [projectId])
  const { document: doc, loading, error } = useLibraryState(session)
  const dialog = React.useRef<HTMLDialogElement | null>(null)
  const content = React.useRef<HTMLDivElement | null>(null)
  const previewSession = getDramaGenerationPreview(projectId)
  const preview = React.useSyncExternalStore(previewSession.subscribe, previewSession.snapshot)
  const imagePromptLanguage = doc ? doc.imagePromptLanguage ?? 'en' : undefined
  React.useEffect(() => {
    if (imagePromptLanguage) previewSession.invalidateLanguage(imagePromptLanguage)
  }, [previewSession, imagePromptLanguage])
  const libraryWindow = useDramaLibraryWindow(dialog, !!ownerDocument)
  const [imagePreview, setImagePreview] = React.useState<DramaImagePreview | null>(null)
  const closePreview = React.useCallback(() => setImagePreview(null), [])
  const registerPreview = useHoverMediaPreview<HTMLDialogElement>(
    imagePreview ? null : target => resolveDramaImagePreview(target, setImagePreview),
  )
  const workspaceRef = React.useCallback((element: HTMLDialogElement | null) => {
    dialog.current = element
    registerPreview(element)
  }, [registerPreview])
  const management = React.useRef<HTMLDetailsElement>(null)
  const [panel, setPanel] = React.useState<Panel>(initialTask ? 'analysis' : openSkill ? 'skill' : null)
  const [analysisId, setAnalysisId] = React.useState(initialTask ?? '')
  React.useEffect(() => {
    if (request.taskId) {
      setAnalysisId(request.taskId)
      setPanel('analysis')
    } else if (request.openSkill) setPanel('skill')
    if (request.taskId || request.openSkill) { setShowReport(false); setOriginal(false) }
  }, [request])
  const [ids, setIds] = React.useState<string[]>([])
  const [force, setForce] = React.useState(false)
  const [projectMissing, setProjectMissing] = React.useState(false)
  const [retryOnly, setRetryOnly] = React.useState(false)
  const [versionPrompt, setVersionPrompt] = React.useState<VersionPrompt>()
  const [turnaround, setTurnaround] = React.useState<TurnaroundDraft>()
  const [{ message, imported }, setNotice] = React.useState({ message: '', imported: false })
  const setMessage = React.useCallback((message: string) => setNotice({ message, imported: false }), [])
  const finishImport = () => setNotice({ message: '已铺入全剧资产库。', imported: true })
  const orderKey = 'oxlyc:drama-board-order:' + projectId
  const [order, setOrder] = React.useState(() => readBoardOrder(orderKey))
  const [arrangementRevision, setArrangementRevision] = React.useState(0)
  const arranging = React.useRef(false)
  const [layoutUndo, setLayoutUndo] = React.useState<{ projectId: string; order: BoardOrder; points: Record<string, Point> } | null>(null)
  const [category, setCategory] = React.useState<DramaAssetCategory | 'all'>('all')
  const [characterView, setCharacterView] = React.useState<'wardrobe' | 'canvas'>('wardrobe')
  const showWardrobe = category === 'character' && characterView === 'wardrobe'
  const [scene, setScene] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [selected, setSelected] = React.useState('')
  const [showReport, setShowReport] = React.useState(false)
  const [productionScene, setProductionScene] = React.useState(() => readProductionScene(projectId))
  const [view, setView] = React.useState<WorkspaceView>(() => readProductionScene(projectId) ? 'production' : 'assets')
  const [candidateAssetId, setCandidateAssetId] = React.useState<string>()
  const [openedSkillReport, setOpenedSkillReport] = React.useState(false)
  const [readScene, setReadScene] = React.useState('')
  const [sceneJump, setSceneJump] = React.useState(0)
  const [original, setOriginal] = React.useState(false)
  const [restoreFocus, setRestoreFocus] = React.useState('')
  const sceneTrigger = React.useRef<HTMLElement | null>(null)
  const inspecting = panel === 'inspect' || panel === 'versions'
  const reportingFromInspector = showReport && inspecting
  const layerOpen = !!panel || original || showReport
  React.useEffect(() => {
    void session.load()
  }, [session])
  React.useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    return () => element.close()
  }, [])
  React.useLayoutEffect(() => {
    const root = content.current
    if (!root) return
    const current = root.querySelector<HTMLElement>(
      panel && !reportingFromInspector ? '.drama-shade' : original ? '.drama-original' : showReport ? '.drama-report-layer' : '.drama-top',
    )
    if (!(panel || original || showReport) || !current) return
    const previous = workspaceDocument.activeElement instanceof viewWindow.HTMLElement ? workspaceDocument.activeElement : null
    const siblings = [...root.children].filter(
      (child): child is HTMLElement => child instanceof viewWindow.HTMLElement && child !== current,
    )
    siblings.forEach((child) => {
      child.inert = true
    })
    const returning = inspecting && !showReport && sceneTrigger.current
    const versions = panel === 'versions' && !showReport && current.querySelector<HTMLElement>('.inspector-history')
    if (returning && current.contains(returning)) returning.focus({ preventScroll: true })
    else if (versions) {
      versions.focus({ preventScroll: true })
      versions.scrollIntoView({ block: 'start', inline: 'nearest' })
    }
    else current.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')?.focus({ preventScroll: true })
    if (!showReport) sceneTrigger.current = null
    return () => {
      siblings.forEach((child) => {
        child.inert = false
      })
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [panel, inspecting, original, showReport, reportingFromInspector, workspaceDocument, viewWindow])
  React.useLayoutEffect(() => {
    if (!restoreFocus || showReport) return
    const card = workspaceDocument.getElementById('drama-card-' + restoreFocus)
    card?.scrollIntoView({ block: 'center', inline: 'center' })
    card?.querySelector<HTMLButtonElement>('.drama-name')?.focus({ preventScroll: true })
    setRestoreFocus('')
  }, [restoreFocus, showReport, workspaceDocument])
  const active = doc?.library.assets.filter(isProductionAsset) || []
  const canvases = useProjectCanvasStore(s => s.projectId === projectId ? s.canvases : noCanvases)
  const activeCanvas = useProjectCanvasStore(s => s.projectId === projectId ? s.activeCanvasId : '')
  const productionId = doc?.library.scenes.some(s => s.id === productionScene) ? productionScene :
    doc && Object.entries(linkKnownCanvases(doc.library.scenes, canvases, doc.sceneCanvases)).find(([, id]) => id && id === activeCanvas)?.[0] || doc?.library.scenes[0]?.id || ''
  const scopedScene = view === 'production' ? productionId : scene
  const sceneVariantGroups = React.useMemo(() => buildSceneVariantGroups(doc?.library.assets ?? [], doc?.library.scenes),
    [doc?.library.assets, doc?.library.scenes])
  const sceneVersionByAsset = React.useMemo(() => {
    const index = new Map<string, { group: SceneVariantGroup; version: SceneVariant }>()
    for (const group of sceneVariantGroups) {
      for (const version of group.versions) index.set(version.asset.id, { group, version })
    }
    return index
  }, [sceneVariantGroups])
  const characterGroups = React.useMemo(() => doc ? buildCharacterGroups(doc, canvases) : [], [doc, canvases])
  const characterIndex = React.useMemo(() => {
    const index = new Map<string, { group: CharacterGroup; scenes: string[] }>()
    for (const group of characterGroups) {
      for (const look of group.looks) index.set(look.asset.id, {
        group, scenes: look.episodes.flatMap(episode => episode.scenes.map(s => s.id)),
      })
    }
    return index
  }, [characterGroups])
  const sceneAssets = scopedScene ? active.filter(a => a.usages.some(u => u.sceneId === scopedScene) || characterIndex.get(a.id)?.scenes.includes(scopedScene)) : active
  React.useEffect(() => { if (showReport && doc?.skillSource) setOpenedSkillReport(true) }, [showReport, doc?.skillSource])
  const stale = doc ? getStaleDramaAssets(active, doc.generation) : []
  const selectedAsset = doc?.library.assets.find((a) => a.id === selected)
  const query = search.trim().toLocaleLowerCase()
  const matches = query
    ? sceneAssets.filter(a => matchesBoardSearch(a, doc?.generation[a.id], query) || characterIndex.get(a.id)?.group.name.toLocaleLowerCase().includes(query) ||
      sceneVersionByAsset.get(a.id)?.version.evidence.some(({ text }) => text.toLocaleLowerCase().includes(query)))
    : sceneAssets
  const matchingIds = new Set(matches.map(asset => asset.id))
  const characterCount = characterGroups.filter(group => group.looks.some(look => matchingIds.has(look.asset.id))).length
  const outfitCount = matches.filter(asset => asset.category === 'character').length
  const matchingScenes = matches.filter(asset => asset.category === 'scene')
  const locationCount = new Set(matchingScenes.map(a => sceneVersionByAsset.get(a.id)?.group.id ?? a.id)).size
  const visible = orderBoardAssets(category === 'all' ? matches : matches.filter(a => a.category === category), doc?.library.scenes ?? [], order)
  const isFiltered = category !== 'all' || !!scene || !!query
  const positionedIds = visible.map(a => a.id)
  if (doc && !isFiltered && !doc.reportNodeRemoved) positionedIds.push(reportNodeId)
  const hasManualPositions = positionedIds.some(id => doc?.layout[id])
  const hasCandidates = sceneAssets.some(a => canReviewDramaImages(doc?.generation[a.id]))
  const closeTop = () => {
    const openMenu = dialog.current?.querySelector<HTMLDetailsElement>('details[data-library-menu][open]')
    if (openMenu) {
      openMenu.open = false
      openMenu.querySelector('summary')?.focus()
      return
    }
    const status = panel === 'skill' && getSkillBreakdownTask(projectId).snapshot().status
    if (status === 'running' || status === 'pausing') close()
    else if (reportingFromInspector) setShowReport(false)
    else if (panel === 'turnaround') setPanel('inspect')
    else if (panel) setPanel(null)
    else if (original) setOriginal(false)
    else if (showReport) setShowReport(false)
    else close()
  }
  const inspect = (id: string, section?: 'versions') => {
    setSelected(id)
    setPanel(section ?? 'inspect')
  }
  const chooseView = (next: WorkspaceView, sceneId = '') => {
    setView(next)
    const id = sceneId || productionId
    if (next === 'production' && id) setProductionScene(id)
    try {
      const key = 'oxlyc:drama-production-scene:' + projectId
      if (next === 'production' && id) localStorage.setItem(key, id)
      else localStorage.removeItem(key)
    } catch { /* The current navigation still works without local storage. */ }
  }
  const openProduction = (id: string) => {
    chooseView('production', id)
    setPanel(null)
    setShowReport(false)
    if (imported) setMessage('')
  }
  const reviewAsset = (id?: string) => {
    if (id && !canReviewDramaImages(doc?.generation[id])) { inspect(id); return }
    setCandidateAssetId(id)
    setPanel('candidates')
  }
  const openPreview = () => {
    const context = previewSession.snapshot().context
    if (!context) return
    setIds(context.initialIds)
    setForce(context.force)
    setProjectMissing(!!context.projectMissing)
    setRetryOnly(!!context.retryOnly)
    setVersionPrompt(context.versionPrompt)
    setPanel('generate')
  }
  const generate = (target: string[], { redo = false, text, missing = false, retryOnly = false }: { redo?: boolean; text?: VersionPrompt; missing?: boolean; retryOnly?: boolean } = {}) => {
    const context = previewSession.snapshot().context
    if (context) {
      const sameVersion = !text || (text.mediaKey === context.versionPrompt?.mediaKey && text.prompt === context.versionPrompt.prompt && text.negativePrompt === context.versionPrompt.negativePrompt)
      const sameBatch = missing ? context.projectMissing : !context.projectMissing && sameVersion && redo === context.force && retryOnly === !!context.retryOnly &&
        target.length === context.initialIds.length && target.every(id => context.initialIds.includes(id))
      if (sameBatch) {
        openPreview()
      } else {
        setPanel(null)
        setShowReport(false)
        setMessage('项目已有一批写词预览。请先查看并处理，再开始另一批。')
      }
      return
    }
    if (!target.length) {
      if (missing) setMessage('全剧素材均已定稿。')
      return
    }
    setIds(target)
    setForce(redo)
    setProjectMissing(missing)
    setRetryOnly(retryOnly)
    setVersionPrompt(text)
    setPanel('generate')
  }
  const openScene = (id: string) => {
    if (inspecting) sceneTrigger.current = workspaceDocument.activeElement instanceof viewWindow.HTMLElement ? workspaceDocument.activeElement : null
    else setPanel(null)
    setReadScene(id)
    setSceneJump((n) => n + 1)
    setShowReport(true)
  }
  const supplementScene = (id: string) => {
    filterScene(id)
    setPanel('supplement')
  }
  const filterScene = (id: string) => {
    setPanel(null)
    chooseView('assets')
    setScene(id)
    setCategory('all')
    setSearch('')
    setShowReport(false)
  }
  const locate = (id: string) => {
    const asset = active.find((a) => a.id === id)
    if (!asset) return
    setPanel(null)
    chooseView('assets')
    setCategory(asset.category)
    setSearch('')
    setScene('')
    setSelected(id)
    setRestoreFocus(id)
    setShowReport(false)
  }
  const openReport = () => {
    if (!active.length && doc?.referenceHtml) setOriginal(true)
    else setShowReport(true)
  }
  const setReportNodeRemoved = async (removed: boolean) => {
    try {
      await session.update((current) => {
        if (!current) throw new Error('资产库已关闭')
        return { ...current, reportNodeRemoved: removed }
      })
      requestAnimationFrame(() => {
        const root = dialog.current
        if (root && (workspaceDocument.activeElement === workspaceDocument.body || workspaceDocument.activeElement === root)) {
          root.querySelector<HTMLElement>(removed ? '.drama-restore-report' : '.drama-report-card')?.focus()
        }
      })
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    }
  }
  const rememberOrder = (next: BoardOrder) => {
    setOrder(next)
    setArrangementRevision(revision => revision + 1)
    try { localStorage.setItem(orderKey, next) } catch { /* Keep the order for this session. */ }
  }
  const resetPositions = async (next: BoardOrder = order) => {
    if (arranging.current || (!hasManualPositions && next === order)) return
    arranging.current = true
    const points: Record<string, Point> = {}
    try {
      if (hasManualPositions) await session.update(current => {
        if (!current) throw new Error('资产库已关闭')
        const layout = { ...current.layout }
        for (const id of positionedIds) {
          if (!layout[id]) continue
          points[id] = layout[id]
          delete layout[id]
        }
        return { ...current, layout }
      })
      setLayoutUndo({ projectId, order, points })
      rememberOrder(next)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      arranging.current = false
    }
  }
  const undoPositions = async () => {
    if (layoutUndo?.projectId !== projectId || arranging.current) return
    arranging.current = true
    try {
      if (Object.keys(layoutUndo.points).length) await session.update(current => {
        if (!current) throw new Error('资产库已关闭')
        return { ...current, layout: { ...layoutUndo.points, ...current.layout } }
      })
      rememberOrder(layoutUndo.order)
      setLayoutUndo(null)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      arranging.current = false
    }
  }
  const exportHtml = async () => {
    if (!doc) return
    try {
      const result = await exportDramaLibrary(
        projectId,
        doc.library.title + ' · 全剧总表.html',
        renderDramaReportHtml(doc),
      )
      if (!result.canceled) setMessage('已导出离线总表。')
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    }
  }
  const enterCanvas = () => {
    window.dispatchEvent(new CustomEvent(DRAMA_REVEAL_CANVAS_EVENT, { detail: { projectId } }))
    if (ownerDocument) getDesktopBridge()?.dramaAssets?.focusWindow?.('canvas')
    else close()
  }
  return createPortal(
    <dialog
      className="drama-workspace"
      data-window-expanded={!!ownerDocument || libraryWindow.maximized || showReport || original || undefined}
      ref={workspaceRef}
      aria-label="全剧资产库"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        for (const menu of e.currentTarget.querySelectorAll<HTMLDetailsElement>('details[data-library-menu][open]')) {
          if (!menu.contains(e.target as Node)) menu.open = false
        }
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        closeTop()
      }}
    >
      <header className="drama-top" {...(ownerDocument ? {} : libraryWindow.titleProps)}>
        <div className="drama-title-block">
          <span className="drama-library-symbol" aria-hidden="true"><DotMatrixIcon name="assets" size={25} /></span>
          <div className="drama-title-copy">
            <h1>全剧资产库</h1>
            {doc && <span title={doc.library.title}>{doc.library.title}</span>}
          </div>
        </div>
        <nav>
          {!layerOpen && <>
          <details className="drama-quick-writing" data-library-menu>
            <summary aria-label="写词 Skill" title="写词 Skill"><IconAdjustmentsHorizontal size={16} aria-hidden="true" /><span>写词 Skill</span></summary>
            <ProjectPromptSkillPicker key={projectId} projectId={projectId} />
          </details>
          {doc && <button disabled={loading || !!error} onClick={() => setPanel('skill')}>分析剧本</button>}
          {doc && view !== 'production' && (
            <button
              className="primary"
              disabled={!!error || !active.length}
              onClick={() => generate(active.filter(a => !doc.generation[a.id]?.selected?.url).map(a => a.id), { missing: true })}
            >
              生成全剧缺失素材
            </button>
          )}
          {!loading && !error && (
            <details className="drama-management" ref={management} data-library-menu
              onBlur={e => {
                if (e.relatedTarget instanceof viewWindow.Node && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
              }}>
              <summary>资产库管理 <IconChevronDown size={14} aria-hidden="true" /></summary>
              <div className="drama-management-actions" onClick={() => {
                if (management.current) {
                  management.current.open = false
                  management.current.querySelector('summary')?.focus()
                }
              }}>
                <button onClick={() => setPanel('writing-settings')}>项目写词设置</button>
                {doc && <button onClick={() => setPanel('import')}>导入已有工作稿</button>}
                {doc && <button onClick={() => void exportPromptFile(projectId, doc.library).then(result => {
                  if (!result.canceled) setMessage('已导出资产提示词 MD。')
                }).catch(e => setMessage(e instanceof Error ? e.message : String(e)))}>导出资产提示词 MD</button>}
                {doc && <button onClick={() => setPanel('identity')}>整理资产身份</button>}
                {doc?.reportNodeRemoved && (isFiltered || view !== 'assets') && (
                  <button onClick={() => { filterScene(''); void setReportNodeRemoved(false) }}>恢复总表节点</button>
                )}
                {doc?.referenceHtml && <button onClick={() => setOriginal(true)}>查看导入网页</button>}
                {!!stale.length && <button onClick={() => generate(stale, { redo: true })}>底图已更新 · 重做候选（{stale.length}）</button>}
                <LibraryBackupMenu session={session} doc={doc} notify={setMessage} />
              </div>
            </details>
          )}
          </>}
          {!ownerDocument && !showReport && !original && <button className="drama-window-maximize" onClick={libraryWindow.toggle}
            aria-label={libraryWindow.maximized ? '还原资产库窗口' : '最大化资产库'}
            title={libraryWindow.maximized ? '还原资产库窗口' : '最大化资产库'}>
            {libraryWindow.maximized ? <IconMinimize size={17} /> : <IconMaximize size={17} />}
          </button>}
          {!ownerDocument && <button className="drama-workspace-close" onClick={close} aria-label="关闭全剧资产库" title="关闭全剧资产库">
            <IconX size={18} aria-hidden="true" />
          </button>}
        </nav>
      </header>
      <div className="drama-window-content" ref={content}>
      {!layerOpen && <BreakdownTaskNotice projectId={projectId} open={() => setPanel('skill')} />}
      {preview.context && !layerOpen && <div className="drama-analysis-tasks">
        <span role="status">{preview.status === 'running' ? preview.progress : preview.context?.overview
          ? preview.status === 'ready' ? '生成清单待确认。' : '生成清单未完成。'
          : preview.status === 'ready' ? '写词预览已就绪，等待确认生成。' : '写词预览未完成。'}</span>
        <button onClick={openPreview}>{preview.context?.overview ? '查看生成清单' : '查看写词预览'}</button>
      </div>}
      {doc && !layerOpen && !error && <DramaBatchControls projectId={projectId} doc={doc}
        assetIds={scopedScene ? sceneAssets.map(asset => asset.id) : undefined}
        onRetry={target => generate(target, { redo: true, retryOnly: true })} />}
      {!loading && !error && <AnalysisTaskEntries projectId={projectId} open={id => { setAnalysisId(id); setPanel('analysis') }}/>}
      {error && (
        <div role="alert" className="drama-notice">
          {error} <button onClick={() => void session.load()}>重新载入</button>
        </div>
      )}
      {message && (
        <div role="status" className="drama-notice">
          {message}{' '}
          {imported && !!doc?.library.scenes.length && <>{doc.library.scenes.length} 场 · {active.length} 项制作素材{' '}
            <button onClick={() => openProduction(doc.library.scenes[0].id)}>开始按场制作</button></>}
          <button onClick={() => setMessage('')} aria-label="关闭提示">
            ×
          </button>
        </div>
      )}
      {layoutUndo?.projectId === projectId && (
        <div role="status" className="drama-notice">
          已整理当前布局。 <button onClick={() => void undoPositions()}>撤销排列</button>{' '}
          <button aria-label="关闭排列提示" onClick={() => setLayoutUndo(null)}>×</button>
        </div>
      )}
      {loading ? (
        <p className="drama-empty">正在读取项目资产…</p>
      ) : !doc ? (
        <div className="drama-empty">
          <span className="drama-empty-mark" aria-hidden="true"><DotMatrixIcon name="assets" size={35} /></span>
          <h2>从剧本建立资产库</h2>
          <p>从剧本提取人物、场景和道具，查看人物关系与全场次总表。</p>
          <div className="drama-empty-actions">
            <button className="primary" disabled={!!error} onClick={() => setPanel('skill')}>分析剧本</button>
            <button disabled={!!error} onClick={() => setPanel('import')}>导入已有工作稿</button>
          </div>
        </div>
      ) : (
        <>
          <div className="drama-views">
            <nav className="drama-view-switch" aria-label="资产库视图">
              <button aria-pressed={view === 'assets'} onClick={() => chooseView('assets')}><IconLayoutGrid size={17} aria-hidden="true" />资产节点</button>
              <button aria-pressed={view === 'production'} onClick={() => openProduction(view === 'assets' && scene || productionId)}><IconMovie size={17} aria-hidden="true" />按场制作</button>
              <button aria-pressed={view === 'relations'} onClick={() => chooseView('relations')}><IconListTree size={17} aria-hidden="true" />人物关系</button>
              <button onClick={openReport}><IconTable size={17} aria-hidden="true" />查看总表</button>
            </nav>
            <div className="drama-view-tools">
              {view === 'assets' && doc.library.assets.some(a => !a.archived && a.propProduction) &&
                <button onClick={() => setPanel('prop-review')}>道具制作取舍</button>}
              {view === 'assets' && !scene && doc.library.scenes.length > 0 && <button onClick={() => setPanel('supplement')}>补漏</button>}
              {view === 'assets' && hasCandidates &&
                <button onClick={() => reviewAsset()} title="集中挑选定稿图"><IconPhotoStar size={16} aria-hidden="true" /><span>集中挑选定稿图</span></button>}
              {view !== 'production' && <button disabled={!active.length} onClick={() => setPanel('rewrite')} title="批量写提示词"><IconWriting size={16} aria-hidden="true" /><span>批量写提示词</span></button>}
            </div>
          </div>
          {view === 'production' ? <SceneProduction doc={doc} session={session} sceneId={productionId} assets={sceneAssets}
            onScene={openProduction} onReport={openScene} onInspect={inspect} onGenerate={generate} onReviewAsset={reviewAsset}
            onSupplement={() => setPanel('supplement')} enterCanvas={enterCanvas} notify={setMessage} /> : view === 'relations' ? <CharacterRelations raw={doc.skillSource?.raw} script={doc.skillSource?.script}
            library={doc.library} onAsset={inspect} onScene={openScene} /> : <>
          <div className="drama-filters">
            <div className="drama-category-filters" role="group" aria-label="资产分类">
              {(['all', 'character', 'scene', 'prop'] as const).map(key => {
                const Icon = categoryIcons[key]
                const count = key === 'character' ? `${characterCount} 组 · ${outfitCount} 套`
                  : key === 'scene' ? `${locationCount} 处 · ${matchingScenes.length} 版`
                  : (key === 'all' ? matches.length : matches.filter(asset => asset.category === key).length) + ' 项'
                return <button type="button" key={key} data-category={key} aria-pressed={category === key} onClick={() => setCategory(key)}
                  title={key === 'character' ? characterCount + ' 个角色 · ' + outfitCount + ' 套造型'
                    : key === 'scene' ? locationCount + ' 处地点 · ' + matchingScenes.length + ' 个场景版本' : undefined}>
                  <Icon size={22} stroke={1.7} aria-hidden="true" />
                  <span>{key === 'all' ? '全部' : categoryNames[key]}</span>
                  <small>{count}</small>
                </button>
              })}
            </div>
            <label className="drama-scene-filter">
              <span className="sr-only">筛选场次</span>
              <select value={scene} onChange={(e) => setScene(e.target.value)}>
                <option value="">全部场次</option>
                {doc.library.scenes.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.id} · {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="drama-search">
              <IconSearch size={16} aria-hidden="true" />
              <input aria-label="搜索资产" type="search" placeholder="搜名称、造型、场次或状态" title="搜索资产名称、造型、场次或制作状态" value={search} onChange={e => setSearch(e.target.value)} />
            </label>
            {category === 'character' && <div className="drama-segments" role="group" aria-label="角色展示方式">
              <button type="button" aria-pressed={showWardrobe} onClick={() => setCharacterView('wardrobe')}>按角色</button>
              <button type="button" aria-pressed={!showWardrobe} onClick={() => setCharacterView('canvas')}>自由画布</button>
            </div>}
            {!showWardrobe && <details className="drama-arrangement" data-library-menu>
              <summary title="整理布局"><IconSortAscending2 size={16} aria-hidden="true" /><span>整理布局</span><IconChevronDown size={13} aria-hidden="true" /></summary>
              <div className="drama-arrangement-menu" onClick={e => {
                if ((e.target as Element).closest('button')) {
                  const menu = e.currentTarget.closest('details')!
                  menu.open = false
                  menu.querySelector('summary')?.focus()
                }
              }}>
                {(Object.entries(boardOrders) as [BoardOrder, string][]).map(([id, label]) =>
                  <button key={id} aria-pressed={order === id} onClick={() => void resetPositions(id)}>{label}
                    {order === id && <IconCheck size={15} aria-hidden="true" />}</button>)}
                <button className="drama-arrange-reset" disabled={!hasManualPositions} onClick={() => void resetPositions()}>
                  恢复当前节点自动排列
                </button>
              </div>
            </details>}
            {!scene && doc.skillSource && <SceneCanvasLink doc={doc} session={session} scene={scene} onScene={filterScene} close={enterCanvas} notify={setMessage} />}
            {doc.reportNodeRemoved && !isFiltered && (
              <button className="drama-restore-report" onClick={() => void setReportNodeRemoved(false)}>恢复总表节点</button>
            )}
          </div>
          {scene && (
            <div className="drama-scene-tools" role="group" aria-label="场次操作">
              <button onClick={() => openProduction(scene)}>制作本场</button>
              <button onClick={() => setPanel('supplement')}>补漏</button>
              {doc.skillSource && <SceneCanvasLink doc={doc} session={session} scene={scene} onScene={filterScene} close={enterCanvas} notify={setMessage} />}
              <button className="primary" disabled={!sceneAssets.length} onClick={() => generate(sceneAssets.map(a => a.id))}>生成本场缺失项</button>
            </div>
          )}
          {showWardrobe ? <CharacterWardrobeBoard doc={doc} groups={characterGroups} visible={visible}
            filtered={!!scene || !!query} selected={selected} onSelect={setSelected} onInspect={inspect}
            onScene={openScene} onPreview={setImagePreview} onClearFilters={() => { setSearch(''); setScene('') }} /> : <AssetBoard
            doc={doc}
            visible={visible}
            sceneVersions={sceneVersionByAsset}
            grouped={category === 'all'}
            filtered={isFiltered}
            viewKey={JSON.stringify([category, scene, query, arrangementRevision])}
            selected={selected}
            onSelect={setSelected}
            onPreview={setImagePreview}
            openReport={openReport}
            onRemoveReport={() => void setReportNodeRemoved(true)}
            onClearFilters={() => filterScene('')}
            onInspect={inspect}
            onScene={openScene}
            onMove={async (id, point) => {
              try {
                await session.update((current) => {
                  if (!current) throw new Error('资产库已关闭')
                  return { ...current, layout: { ...current.layout, [id]: point } }
                })
              } catch (e) {
                setMessage(e instanceof Error ? e.message : String(e))
              }
            }}
          />}
          </>}
          <div hidden={!showReport} className="drama-report-layer">
            {doc.skillSource ? (showReport || openedSkillReport) && <OriginalReport
              projectId={projectId} html={doc.skillSource.html} doc={doc} sceneId={readScene} sceneJump={sceneJump}
              onLocate={locate} onFilterScene={filterScene} onProduceScene={openProduction} onSupplement={supplementScene}
              onGenerateMissing={id => generate(active.filter(a => a.usages.some(u => u.sceneId === id)).map(a => a.id))}
              close={() => setShowReport(false)} notify={setMessage}
            /> : <ReportView
              doc={doc}
              sceneId={readScene}
              sceneJump={sceneJump}
              onScene={setReadScene}
              onFilterScene={filterScene} onProduceScene={openProduction} onSupplement={supplementScene}
              onLocate={locate}
              close={() => setShowReport(false)}
              onExport={() => void exportHtml()}
            />}
          </div>
          {original && doc.referenceHtml && (
            <HtmlReference source={doc.referenceHtml} close={() => setOriginal(false)} />
          )}
        </>
      )}
      {panel && (
        <div className="drama-shade" hidden={reportingFromInspector}>
          {panel === 'prop-review' && doc && <section className="drama-sheet drama-supplement">
            <header><h2>道具制作取舍</h2><button onClick={() => setPanel(null)}>关闭</button></header>
            <PropProductionReview library={doc.library} onChoose={async (id, decision, host) => {
              await session.update(current => {
                if (!current || current.library !== doc.library) throw new Error('资产库已更新，请重新核对。')
                return { ...current, library: decideProp(current.library, id, decision, host) }
              })
            }} />
          </section>}
          {panel === 'supplement' && doc && <SceneSupplementPanel projectId={projectId} library={doc.library}
            initialScene={scopedScene} script={doc.skillSource ? doc.skillSource.script : doc.importedScript} raw={doc.skillSource?.raw} close={() => setPanel(null)}
            apply={async (id, items) => {
              await session.update(current => {
                if (!current || current.library !== doc.library) throw new Error('资产库已变化，请重新核对本场。')
                const library = addSceneSupplements(current.library, id, items)
                const source = current.skillSource
                return { ...current, library, ...(source && { skillSource: { ...source, raw: { ...source.raw, dopi_asset_supplements: library.supplements } } }) }
              })
              if (view === 'production') openProduction(id)
              else filterScene(id)
              setMessage('已补入场次 ' + id + '。')
            }} />}
          {panel === 'analysis' && <ChatAnalysisPanel key={analysisId} id={analysisId} session={session} doc={doc} close={() => setPanel(null)}
            applied={() => { setPanel(null); setCategory('all'); setScene(''); setSearch(''); finishImport() }}/>}
          {(panel === 'writing-settings' || panel === 'rewrite') && <PromptRewritePanel key={panel}
            session={session} doc={doc} settingsOnly={panel === 'writing-settings'} initialScene={scene}
            initialCategory={category} onClose={() => setPanel(null)} />}
          {panel === 'candidates' && doc && <CandidateReview doc={doc} session={session}
            assets={candidateAssetId && !sceneAssets.some(a => a.id === candidateAssetId) ? active.filter(a => a.id === candidateAssetId) : sceneAssets}
            initialAssetId={candidateAssetId} scoped={!!scopedScene}
            close={() => setPanel(null)} next={() => generate(sceneAssets.map(a => a.id))} />}
          {panel === 'skill' && <SkillImportPanel session={session} doc={doc} close={() => setPanel(null)} background={close} applied={() => {
            setCategory('all'); setSearch(''); setScene(''); setSelected(''); setPanel(null)
            finishImport()
          }} />}
          {panel === 'identity' && doc && (
            <LibraryIdentityPanel session={session} doc={doc} close={() => setPanel(null)} />
          )}
          {panel === 'import' && (
            <ImportPanel
              previous={doc?.library}
              imagePromptLanguage={doc?.imagePromptLanguage}
              projectId={projectId}
              close={() => setPanel(null)}
              attach={async (name, html) => {
                await session.update((current) => ({
                  ...current,
                  version: 1,
                  library: current?.library || { version: 1, title: name, assets: [], scenes: [] },
                  layout: current?.layout || {},
                  generation: current?.generation || {},
                  referenceHtml: { name, html },
                }))
                setOriginal(true)
              }}
              apply={async (library, raw, { script: sourceScript, language }) => {
                let skillSource = doc?.skillSource
                if (skillSource && JSON.stringify(skillSource.raw) !== JSON.stringify(raw)) {
                  const api = getDesktopBridge()?.dramaAssets
                  if (!api) throw new Error('请重新打开桌面端后导入')
                  const refreshed = await api.renderSkill(projectId, raw, sourceScript)
                  skillSource = { ...skillSource, ...refreshed, raw, script: sourceScript || '', promptSource: '沿用导入工作稿中的提示词' }
                }
                await session.update((current) => {
                  if (current?.library !== doc?.library) throw new Error('资产内容已变更，请重新预览导入。')
                  return {
                    ...current,
                    version: 1,
                    library,
                    ...(language && { imagePromptLanguage: language }),
                    importedScript: skillSource ? undefined : sourceScript,
                    skillSource,
                    layout: current?.layout || {},
                    generation: current?.generation || {},
                  }
                })
                setCategory('all')
                setSearch('')
                setScene('')
                setSelected('')
                finishImport()
              }}
            />
          )}
          {inspecting && doc && selectedAsset && (
            <AssetInspector
              asset={selectedAsset}
              characterGroup={characterIndex.get(selectedAsset.id)?.group}
              sceneGroup={sceneVersionByAsset.get(selectedAsset.id)?.group}
              session={session}
              doc={doc}
              onLook={setSelected}
              onScene={openScene}
              onGenerate={(id, text) => generate([id], { redo: !!text || !!doc.generation[id]?.history?.length, text })}
              onTurnaround={(assetId, source, text) => {
                setIds([assetId])
                setForce(true)
                setTurnaround({ assetId, source, prompt: text?.prompt ?? readCharacterTurnaroundPrompt(), negativePrompt: text?.negativePrompt, fromVersion: !!text })
                setPanel('turnaround')
              }}
              close={() => setPanel(null)}
            />
          )}
          {(panel === 'generate' || panel === 'turnaround') && doc && (
            <GenerationPanel
              key={projectId + ':' + imagePromptLanguage}
              doc={doc}
              session={session}
              initialIds={ids}
              force={force}
              retryOnly={panel === 'generate' && retryOnly}
              projectMissing={panel === 'generate' && projectMissing}
              characterGroups={characterGroups}
              turnaround={panel === 'turnaround' ? turnaround : undefined}
              onTurnaroundChange={setTurnaround}
              versionPrompt={panel === 'generate' ? versionPrompt : undefined}
              close={() => setPanel(panel === 'turnaround' ? 'inspect' : null)}
              started={assetNames => {
                setPanel(panel === 'turnaround' ? 'inspect' : null)
                setMessage(panel === 'turnaround' ? '正在用定稿底图生成' + assetNames + '的角色三视图。' : '正在生成' + assetNames + '。')
              }}
              notify={setMessage}
            />
          )}
        </div>
      )}
      </div>
      {!ownerDocument && !libraryWindow.maximized && !layerOpen && <button
        className="drama-window-grip" aria-label="调整资产库窗口大小"
        title="拖动调整窗口大小，方向键微调，双击或回车恢复默认大小" {...libraryWindow.gripProps} />}
      {imagePreview && <ImagePreviewDialog nativeModal url={imagePreview.url} title={imagePreview.label}
        ariaLabel={'查看大图 · ' + imagePreview.label} onOpenStateElement={dialog.current} onClose={closePreview} />}
    </dialog>,
    workspaceDocument.body,
  )
}
