import { DRAMA_REVEAL_CANVAS_EVENT, type DramaLibraryRequest } from '../../../electron/shared/dramaAnalysisTool'
import React from 'react'
import { useDramaWorkspaceFocus } from './useDramaWorkspaceFocus'
import { createPortal } from 'react-dom'
import {
  IconAdjustmentsHorizontal, IconArrowLeft, IconChevronDown, IconFileText, IconLayoutGrid, IconListTree, IconMaximize,
  IconMinimize, IconMovie, IconPhotoStar, IconPlus, IconSearch, IconTable, IconWriting, IconX,
} from '@tabler/icons-react'
import { AssetBoard, AssetCategoryFilters, EmptyAssetBoard } from './AssetBoard'
import { PropProductionReview } from './PropProductionReview'
import { decideProp, isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { SceneSupplementPanel } from './SceneSupplementPanel'
import { ManualAssetPanel } from './ManualAssetPanel'
import { sceneLabel } from './manualSceneChoice'
import { addSceneSupplements } from '../../../electron/shared/drama/sceneSupplements'
import { CharacterWardrobeBoard } from './CharacterWardrobeBoard'
import { buildCharacterGroups, type CharacterGroup } from './characterLooks'
import { switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'
import { requestCanvasChatFocusAfterSwitch } from '../generationCanvas/components/useCanvasChatFocus'
import { useCanvasOpeningStore } from '../generationCanvas/loading/canvasOpeningStore'
import { ImagePreviewDialog } from '../../media/ImagePreviewDialog'
import { useDramaImageFileMenu } from './useDramaImageFileMenu'
import { useHoverMediaPreview } from '../../media/useHoverMediaPreview'
import { resolveDramaImagePreview, type DramaImagePreview } from './dramaImagePreview'
import { boardOrders, orderBoardAssets, readBoardOrder, type BoardOrder } from './assetBoardOrder'
import { matchesBoardSearch } from './assetBoardSearch'
import { buildSceneVariantGroups, type SceneVariant, type SceneVariantGroup } from './sceneVariants'
import { AssetInspector } from './AssetInspector'
import { GenerationPanel, type TurnaroundDraft } from './GenerationPanel'
import { GenerationPreviewConflict } from './GenerationPreviewConflict'
import type { StoredImagePrompt } from './generationWriting'
import { getDramaGenerationPreview } from './generationPreviewSession'
import { readCharacterTurnaroundPrompt } from '../generationCanvas/fixation/characterTurnaroundPromptPreference'
import { ImportPanel } from './ImportPanel'
import { ReportView } from './ReportView'
import { renderDramaReportHtml } from './reportExport'
import { exportPromptFile } from './promptFile'
import { exportDramaLibrary } from './persistence'
import { getLibrarySession, useLibraryState } from './librarySession'
import type { DramaAssetCategory } from './model'
import './dramaWorkspace.css'
import './dramaLibraryWindow.css'
import { useDramaLibraryWindow } from './useDramaLibraryWindow'
import { HtmlReference } from './HtmlReference'
import { LibraryIdentityPanel } from './LibraryIdentityPanel'
import { LibraryBackupMenu } from './LibraryBackupMenu'
import { OrganizeDramaImagesButton } from './OrganizeDramaImagesButton'
import { canReviewDramaImages, getStaleDramaAssets } from './generation'
import { SkillImportPanel } from './SkillImportPanel'
import { PromptRewritePanel } from './PromptRewritePanel'
import { ProjectPromptSkillPicker } from './PromptSkillPicker'
import { AnalysisTaskEntries, ChatAnalysisPanel } from './ChatAnalysisPanel'
import { analysisContinuationPrompt } from './analysisTaskText'
import { requestDramaAnalysisContinuation } from '../generationCanvas/agent/dramaAnalysisContinuation'
import { getSkillBreakdownTask } from './skillBreakdownTask'
import { BreakdownTaskNotice } from './BreakdownProgress'
import { OriginalReport } from './OriginalReport'
import { CharacterRelations } from './CharacterRelations'
import { SceneCanvasLink } from './SceneCanvasLink'
import { linkKnownCanvases } from '../../../electron/shared/drama/sceneCanvasLinks'
import { SceneProduction } from './SceneProduction'
import { CandidateReview } from './CandidateReview'
import { DramaBatchControls } from './DramaBatchControls'
import { getDesktopBridge } from '../../desktop/bridge'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'

type Panel = 'prop-review' | 'add' | 'supplement' | 'import' | 'skill' | 'generate' | 'turnaround' | 'inspect' | 'versions' | 'identity' | 'candidates' | 'writing-settings' | 'rewrite' | 'analysis' | null
type WorkspaceView = 'assets' | 'relations' | 'production'
type GenerationOptions = { redo?: boolean; text?: StoredImagePrompt; missing?: boolean; retryOnly?: boolean }
function readProductionScene(projectId: string) {
  try { return localStorage.getItem('oxlyc:drama-production-scene:' + projectId) || '' } catch { return '' }
}
const noCanvases: { id: string; name: string }[] = []
type WorkspaceProps = {
  projectId: string
  request: DramaLibraryRequest
  ownerDocument?: Document
  close: () => void
}

export default function DramaWorkspace({ projectId, request, ownerDocument, close }: WorkspaceProps) {
  const workspaceDocument = ownerDocument ?? document
  const { taskId: initialTask, openSkill } = request
  const session = React.useMemo(() => getLibrarySession(projectId), [projectId])
  const { document: doc, loading, error } = useLibraryState(session)
  const imageFile = useDramaImageFileMenu(workspaceDocument, doc)
  const dialog = React.useRef<HTMLDialogElement | null>(null)
  const content = React.useRef<HTMLDivElement | null>(null)
  const previewSession = getDramaGenerationPreview(projectId)
  const preview = React.useSyncExternalStore(previewSession.subscribe, previewSession.snapshot)
  React.useEffect(() => {
    if (!loading && !error) previewSession.attach(session)
  }, [previewSession, session, loading, error])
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
  const [panel, setPanel] = React.useState<Panel>(initialTask ? 'analysis' : openSkill ? 'skill' : request.openRewrite ? 'rewrite' : null)
  const [analysisId, setAnalysisId] = React.useState(initialTask ?? '')
  React.useEffect(() => {
    if (request.taskId) {
      setAnalysisId(request.taskId)
      setPanel('analysis')
    } else if (request.openSkill) setPanel('skill')
    else if (request.openRewrite) setPanel('rewrite')
    if (request.taskId || request.openSkill || request.openRewrite) { setShowReport(false); setOriginal(false) }
  }, [request])
  const [ids, setIds] = React.useState<string[]>([])
  const [force, setForce] = React.useState(false)
  const [projectMissing, setProjectMissing] = React.useState(false)
  const [retryOnly, setRetryOnly] = React.useState(false)
  const [versionPrompt, setVersionPrompt] = React.useState<StoredImagePrompt>()
  const [conflictingRequest, setConflictingRequest] = React.useState<GenerationOptions & { target: string[] }>()
  const [turnaround, setTurnaround] = React.useState<TurnaroundDraft>()
  const [{ message, imported }, setNotice] = React.useState({ message: '', imported: false })
  const setMessage = React.useCallback((message: string) => setNotice({ message, imported: false }), [])
  const finishImport = () => setNotice({ message: '已铺入全剧资产库。', imported: true })
  const orderKey = 'oxlyc:drama-board-order:' + projectId
  const [order, setOrder] = React.useState(() => readBoardOrder(orderKey))
  const [category, setCategory] = React.useState<DramaAssetCategory | 'all'>('all')
  const [characterView, setCharacterView] = React.useState<'wardrobe' | 'looks'>('wardrobe')
  const showWardrobe = category === 'character' && characterView === 'wardrobe'
  const [scene, setScene] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [selected, setSelected] = React.useState('')
  const [showReport, setShowReport] = React.useState(false)
  const [productionScene, setProductionScene] = React.useState(() => readProductionScene(projectId))
  const [chosenView, setView] = React.useState<WorkspaceView>()
  const view = chosenView ?? (doc?.library.scenes.some(s => s.id === productionScene) ? 'production' : 'assets')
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
  const openedAsset = React.useRef<DramaLibraryRequest | null>(null)
  React.useEffect(() => {
    if (!request.assetId || !doc || openedAsset.current === request) return
    // A jump from a shot must never discard an in-progress edit in the library.
    if (layerOpen && !inspecting) return
    openedAsset.current = request
    if (!doc.library.assets.some(asset => asset.id === request.assetId && isProductionAsset(asset))) {
      setMessage('这条引用的资产已不在当前资产库中。')
      return
    }
    setSelected(request.assetId)
    setPanel('inspect')
  }, [request, doc, inspecting, layerOpen, setMessage])
  React.useEffect(() => {
    void session.load()
  }, [session])
  React.useLayoutEffect(() => {
    const element = dialog.current
    if (!element?.ownerDocument.defaultView) return
    element.showModal()
    return () => element.close()
  }, [])
  useDramaWorkspaceFocus({ content, sceneTrigger, workspaceDocument, panel, inspecting, original,
    showReport, reportingFromInspector, restoreFocus, setRestoreFocus })
  const active = doc?.library.assets.filter(isProductionAsset) || []
  const missingAssetIds = active.filter(a => !doc?.generation[a.id]?.selected?.url).map(a => a.id)
  const canvases = useProjectCanvasStore(s => s.projectId === projectId ? s.canvases : noCanvases)
  const activeCanvas = useProjectCanvasStore(s => s.projectId === projectId ? s.activeCanvasId : '')
  const canvasLoading = useCanvasOpeningStore(s => s.reading)
  const productionId = doc?.library.scenes.some(s => s.id === productionScene) ? productionScene :
    doc && Object.entries(linkKnownCanvases(doc.library.scenes, canvases, doc.sceneCanvases)).find(([, id]) => id && id === activeCanvas)?.[0] || doc?.library.scenes[0]?.id || ''
  const scopedScene = view === 'production' ? productionId : scene
  const sceneVersionByAsset = React.useMemo(() => {
    const index = new Map<string, { group: SceneVariantGroup; version: SceneVariant }>()
    const groups = (['scene', 'prop'] as const).flatMap(kind => buildSceneVariantGroups(doc?.library.assets ?? [], doc?.library.scenes, kind))
    for (const group of groups) {
      for (const version of group.versions) index.set(version.asset.id, { group, version })
    }
    return index
  }, [doc?.library.assets, doc?.library.scenes])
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
  const assetsForScene = (id: string) => active.filter(a => a.usages.some(u => u.sceneId === id) || characterIndex.get(a.id)?.scenes.includes(id))
  const sceneAssets = scopedScene ? assetsForScene(scopedScene) : active
  React.useEffect(() => { if (showReport && doc?.skillSource) setOpenedSkillReport(true) }, [showReport, doc?.skillSource])
  const stale = doc ? getStaleDramaAssets(active, doc.generation) : []
  const selectedAsset = doc?.library.assets.find((a) => a.id === selected)
  const query = search.trim().toLocaleLowerCase()
  const matches = query
    ? sceneAssets.filter(a => matchesBoardSearch(a, doc?.generation[a.id], query) || characterIndex.get(a.id)?.group.name.toLocaleLowerCase().includes(query) ||
      sceneVersionByAsset.get(a.id)?.version.evidence.some(({ text }) => text.toLocaleLowerCase().includes(query)))
    : sceneAssets
  const visible = orderBoardAssets(category === 'all' ? matches : matches.filter(a => a.category === category), doc?.library.scenes ?? [], order)
  const isFiltered = category !== 'all' || !!scene || !!query
  const hasCandidates = sceneAssets.some(a => canReviewDramaImages(doc?.generation[a.id]) || doc?.candidateReviewChoices?.[a.id]) ||
    (!scopedScene && Object.keys(doc?.candidateReviewChoices ?? {}).length > 0)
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
  const openGeneration = (target: string[], { redo = false, text, missing = false, retryOnly = false }: GenerationOptions) => {
    setIds(target)
    setForce(redo)
    setProjectMissing(missing)
    setRetryOnly(retryOnly)
    setVersionPrompt(text)
    setConflictingRequest(undefined)
    setPanel('generate')
  }
  const openPreview = () => {
    const context = previewSession.snapshot().context
    if (context) openGeneration(context.initialIds, {
      redo: context.force, missing: context.projectMissing, retryOnly: context.retryOnly, text: context.versionPrompt,
    })
  }
  const generate = (target: string[], options: GenerationOptions = {}) => {
    const { redo = false, text, missing = false, retryOnly = false } = options
    const context = previewSession.snapshot().context
    if (context) {
      const previous = context.versionPrompt
      const sameVersion = !text || !!previous && text.assetId === previous.assetId && text.prompt === previous.prompt && text.negativePrompt === previous.negativePrompt && (
        'stateLabel' in text ? 'stateLabel' in previous && text.stateLabel === previous.stateLabel && text.promptLanguage === previous.promptLanguage
          : 'mediaKey' in previous && text.mediaKey === previous.mediaKey)
      const sameBatch = missing ? context.projectMissing : !context.projectMissing && sameVersion && redo === context.force && retryOnly === !!context.retryOnly &&
        target.length === context.initialIds.length && target.every(id => context.initialIds.includes(id))
      if (sameBatch) { openPreview(); return }
    }
    if (!target.length) {
      if (missing) setMessage('全剧素材均已定稿。')
      return
    }
    if (context) setConflictingRequest({ ...options, target })
    else openGeneration(target, options)
  }
  const openScene = (id: string) => {
    const viewWindow = workspaceDocument.defaultView
    if (!viewWindow) return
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
          root.querySelector<HTMLElement>(removed ? '.drama-management > summary' : '.drama-report-card')?.focus()
        }
      })
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    }
  }
  const rememberOrder = (next: BoardOrder) => {
    setOrder(next)
    try { localStorage.setItem(orderKey, next) } catch { /* Keep the order for this session. */ }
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
  const focusCanvasWindow = () => {
    if (ownerDocument) getDesktopBridge()?.dramaAssets?.focusWindow?.('canvas')
    else close()
  }
  const enterCanvas = () => {
    window.dispatchEvent(new CustomEvent(DRAMA_REVEAL_CANVAS_EVENT, { detail: { projectId } }))
    focusCanvasWindow()
  }
  const resumeAnalysis = async (id: string) => {
    const api = getDesktopBridge()?.dramaAssets
    if (!api) throw new Error('请在桌面端打开项目。')
    const task = (await api.analyses(projectId)).find(row => row.taskId === id)
    if (!task) throw new Error('当前项目找不到这项分析任务。')
    if (task.status !== 'collecting') {
      setAnalysisId(id)
      setPanel('analysis')
      return
    }
    requestDramaAnalysisContinuation(projectId, analysisContinuationPrompt(task))
    focusCanvasWindow()
  }
  const currentCanvas = canvasLoading ? undefined : canvases.find(canvas => canvas.id === activeCanvas)
  const imageCanvasTarget = currentCanvas && {
    id: currentCanvas.id, name: currentCanvas.name,
    reveal: (nodeId: string, canvasId = currentCanvas.id) => {
      const live = useProjectCanvasStore.getState()
      if (live.projectId !== projectId || live.activeCanvasId !== currentCanvas.id) return
      if (canvasId !== currentCanvas.id && !switchProjectCanvas(canvasId)) return
      requestCanvasChatFocusAfterSwitch({ kind: 'node', id: nodeId, projectId, canvasId })
      enterCanvas()
    },
  }
  return createPortal(
    <dialog
      className="drama-workspace"
      data-window-expanded={!!ownerDocument || libraryWindow.maximized || showReport || original || undefined}
      ref={workspaceRef}
      aria-label="全剧资产库"
      onContextMenu={event => imageFile.open(event)}
      onContextMenuCapture={event => { if (imagePreview) imageFile.open(event, imagePreview) }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        for (const menu of e.currentTarget.querySelectorAll<HTMLDetailsElement>('details[data-library-menu][open]')) {
          if (!menu.contains(e.target as Node)) menu.open = false
        }
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return
        const workspace = e.currentTarget
        if ((e.target as Element).closest('dialog') !== workspace || workspace.querySelector(':popover-open, select:open')) return
        // A native Escape can issue a non-cancelable close and hide the entire workspace.
        // requestClose() lets the current layer handle a cancelable request instead.
        e.preventDefault()
        if (!e.repeat) workspace.requestClose()
      }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget || e.defaultPrevented) return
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
        <div role="navigation" className="drama-view-switch" hidden={layerOpen} aria-label="资产库视图">
          <button aria-pressed={view === 'assets'} onClick={() => chooseView('assets')}><IconLayoutGrid size={17} aria-hidden="true" />资产列表</button>
          <button aria-pressed={view === 'production'} onClick={() => openProduction(view === 'assets' && scene || productionId)}><IconMovie size={17} aria-hidden="true" />按场制作</button>
          <button aria-pressed={view === 'relations'} onClick={() => chooseView('relations')}><IconListTree size={17} aria-hidden="true" />人物关系</button>
        </div>
        <nav aria-label="资产库操作">
          <button type="button" onClick={enterCanvas}><IconArrowLeft size={16} aria-hidden="true" />返回画布</button>
          {!loading && !error && <AnalysisTaskEntries projectId={projectId} resume={resumeAnalysis} emptyLibrary={!doc} hidden={layerOpen}
            open={id => { setAnalysisId(id); setPanel('analysis') }} />}
          {!layerOpen && <>
          {!doc && view !== 'assets' && !loading && !error && <>
            <button onClick={() => setPanel('skill')}>分析剧本</button>
            <button onClick={() => setPanel('import')}>导入已有工作稿</button>
          </>}
          {!loading && !error && (
            <details className="drama-management" ref={management} data-library-menu
              onBlur={e => {
                const viewWindow = workspaceDocument.defaultView
                if (viewWindow && e.relatedTarget instanceof viewWindow.Node && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
              }}>
              <summary>资产库管理 <IconChevronDown size={14} aria-hidden="true" /></summary>
              <div className="drama-management-actions" onClick={() => {
                if (management.current) {
                  management.current.open = false
                  management.current.querySelector('summary')?.focus()
                }
              }}>
                {doc && <button onClick={openReport}><IconTable size={16} aria-hidden="true" />查看总表</button>}
                {doc?.reportNodeRemoved && <button onClick={() => { filterScene(''); void setReportNodeRemoved(false) }}>恢复总表卡片</button>}
                {doc && view !== 'assets' && <button onClick={() => setPanel('skill')}>分析剧本</button>}
                <button onClick={() => setPanel('writing-settings')}>项目写词设置</button>
                {doc && <button onClick={() => setPanel('import')}>导入已有工作稿</button>}
                {doc && <button onClick={() => void exportPromptFile(projectId, doc.library).then(result => {
                  if (!result.canceled) setMessage('已导出资产提示词 MD。')
                }).catch(e => setMessage(e instanceof Error ? e.message : String(e)))}>导出资产提示词 MD</button>}
                {doc && <button onClick={() => setPanel('identity')}>整理资产身份</button>}
                {doc && <OrganizeDramaImagesButton doc={doc} projectId={projectId} notify={setMessage} />}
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
      {doc && !layerOpen && !error && <DramaBatchControls session={session} doc={doc}
        assetIds={scopedScene ? sceneAssets.map(asset => asset.id) : undefined}
        onRetry={target => generate(target, { redo: true, retryOnly: true })} />}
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
          <button className="drama-notice-close" onClick={() => setMessage('')} aria-label="关闭提示">
            <IconX size={15} aria-hidden="true" />
          </button>
        </div>
      )}
      {loading ? (
        <p className="drama-empty">正在读取项目资产…</p>
      ) : (!error || doc) && (
        <>
          {view === 'assets' && <div className="drama-views">
            <div className="drama-view-tools">
              {doc && <button type="button" title="添加角色、场景或道具" disabled={!!error} onClick={() => setPanel('add')}>
                <IconPlus size={16} aria-hidden="true" /><span>添加资产</span>
              </button>}
              {doc?.library.assets.some(a => !a.archived && a.propProduction) &&
                <button onClick={() => setPanel('prop-review')}>道具制作取舍</button>}
              {!scene && !!doc?.library.scenes.length && <button onClick={() => setPanel('supplement')}>补漏</button>}
              {hasCandidates &&
                <button onClick={() => reviewAsset()} title="集中挑选定稿图"><IconPhotoStar size={16} aria-hidden="true" /><span>集中挑选定稿图</span></button>}
              {doc && <button disabled={!active.length} onClick={() => setPanel('rewrite')} title="批量写提示词"><IconWriting size={16} aria-hidden="true" /><span>批量写提示词</span></button>}
            </div>
            <div className="drama-view-actions">
              <details className="drama-quick-writing" data-library-menu>
                <summary aria-label="写词 Skill" title="写词 Skill"><IconAdjustmentsHorizontal size={16} aria-hidden="true" /><span>写词 Skill</span></summary>
                <ProjectPromptSkillPicker key={projectId} projectId={projectId} />
              </details>
              {doc && <button disabled={loading || !!error} onClick={() => setPanel('skill')}>
                <IconFileText size={16} aria-hidden="true" />分析剧本
              </button>}
              {!!active.length && (missingAssetIds.length || preview.context?.projectMissing ? (
                <button className="primary" disabled={!!error} onClick={() => generate(missingAssetIds, { missing: true })}>
                  <DotMatrixIcon name="generation" size={17} />生成全剧缺失素材
                </button>
              ) : <span className="drama-all-approved">全剧素材已定稿</span>)}
            </div>
          </div>}
          {view === 'production' ? (doc ? <SceneProduction doc={doc} session={session} sceneId={productionId} assets={sceneAssets}
            onScene={openProduction} onReport={openScene} onInspect={inspect} onGenerate={generate} onReviewAsset={reviewAsset}
            onAdd={() => setPanel('add')} onSupplement={() => setPanel('supplement')} enterCanvas={enterCanvas} notify={setMessage} /> :
            <p className="drama-empty">还没有已入库的场次。</p>) : view === 'relations' ? <CharacterRelations raw={doc?.skillSource?.raw} script={doc?.skillSource?.script}
            library={doc?.library} document={doc} onAsset={inspect} onScene={openScene} /> : <>
          <div className="drama-filters" data-empty={!doc || undefined}>
            <AssetCategoryFilters category={category} onCategory={setCategory} matches={matches}
              characterGroups={characterGroups} sceneVersions={sceneVersionByAsset} />
            {doc && <label className="drama-scene-filter">
              <span className="sr-only">筛选场次</span>
              <select value={scene} onChange={(e) => setScene(e.target.value)}>
                <option value="">全部场次</option>
                {doc?.library.scenes.map((s) => (
                  <option value={s.id} key={s.id}>{sceneLabel(s)}</option>
                ))}
              </select>
            </label>}
            <label className="drama-search">
              <IconSearch size={16} aria-hidden="true" />
              <input aria-label="搜索资产" type="search" placeholder="搜名称、造型、场次或状态" title="搜索资产名称、造型、场次或制作状态" value={search} onChange={e => setSearch(e.target.value)} />
            </label>
            {category === 'character' && <div className="drama-segments" role="group" aria-label="角色展示方式">
              <button type="button" aria-pressed={showWardrobe} onClick={() => setCharacterView('wardrobe')}>按角色</button>
              <button type="button" aria-pressed={!showWardrobe} onClick={() => setCharacterView('looks')}>按造型</button>
            </div>}
            {!showWardrobe && <select aria-label="资产排序" value={order} onChange={e => rememberOrder(e.target.value as BoardOrder)}>
              {Object.entries(boardOrders).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>}
            {!scene && doc && <SceneCanvasLink doc={doc} session={session} scene={scene} onScene={filterScene} close={enterCanvas} notify={setMessage} />}
          </div>
          {scene && doc && (
            <div className="drama-scene-tools" role="group" aria-label="场次操作">
              <button onClick={() => openProduction(scene)}>制作本场</button>
              <button onClick={() => setPanel('supplement')}>补漏</button>
              <SceneCanvasLink doc={doc} session={session} scene={scene} onScene={filterScene} close={enterCanvas} notify={setMessage} />
              <button className="primary" disabled={!sceneAssets.length} onClick={() => generate(sceneAssets.map(a => a.id))}>生成本场缺失项</button>
            </div>
          )}
          {!doc ? <EmptyAssetBoard category={category} query={query} filtered={isFiltered} showActions={!layerOpen}
            onAdd={() => setPanel('add')}
            onClearFilters={() => filterScene('')} onAnalyze={() => setPanel('skill')} onImport={() => setPanel('import')} />
          : showWardrobe ? <CharacterWardrobeBoard doc={doc} groups={characterGroups} visible={visible}
            filtered={!!scene || !!query} selected={selected} onSelect={setSelected} onInspect={inspect}
            onScene={openScene} onPreview={setImagePreview} onClearFilters={() => { setSearch(''); setScene('') }} /> : <AssetBoard
            doc={doc}
            visible={visible}
            sceneVersions={sceneVersionByAsset}
            grouped={category === 'all'}
            filtered={isFiltered}
            viewKey={JSON.stringify([category, scene, query, order])}
            selected={selected}
            onSelect={setSelected}
            onPreview={setImagePreview}
            openReport={openReport}
            onRemoveReport={() => void setReportNodeRemoved(true)}
            onClearFilters={() => filterScene('')}
            onInspect={inspect}
            onScene={openScene}
          />}
          </>}
          {doc && <div hidden={!showReport || panel === 'generate'} className="drama-report-layer">
            {doc.skillSource ? (showReport || openedSkillReport) && <OriginalReport
              projectId={projectId} html={doc.skillSource.html} doc={doc} sceneId={readScene} sceneJump={sceneJump}
              onLocate={locate} onFilterScene={filterScene} onProduceScene={openProduction} onSupplement={supplementScene}
              onGenerateMissing={id => generate(assetsForScene(id).map(a => a.id))}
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
          </div>}
          {original && doc?.referenceHtml && (
            <HtmlReference source={doc.referenceHtml} close={() => setOriginal(false)} />
          )}
        </>
      )}
      {panel && (
        <div className="drama-shade" hidden={reportingFromInspector}>
          {panel === 'add' && <ManualAssetPanel key={projectId} session={session} doc={doc} loadError={error}
            initialScene={scopedScene} initialCategory={view === 'assets' && category !== 'all' ? category : 'character'}
            close={() => setPanel(null)} added={(id, kind, sceneIds) => {
              const inScene = !!scopedScene && sceneIds.includes(scopedScene)
              if (view === 'production' && !inScene) chooseView('assets')
              if (view !== 'production' || !inScene) {
                setSearch('')
                if (!inScene) setScene('')
                if (category !== 'all') setCategory(kind)
                setRestoreFocus(id)
              }
              setMessage('')
              inspect(id)
            }} />}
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
          {panel === 'analysis' && <ChatAnalysisPanel key={analysisId} id={analysisId} session={session} doc={doc} close={() => setPanel(null)} resume={resumeAnalysis}
            applied={() => { setPanel(null); setCategory('all'); setScene(''); setSearch(''); finishImport() }}/>}
          {(panel === 'writing-settings' || panel === 'rewrite') && <PromptRewritePanel key={panel}
            refreshRequest={panel === 'rewrite' && request.openRewrite ? request : undefined}
            session={session} doc={doc} settingsOnly={panel === 'writing-settings'} initialScene={scene}
            initialCategory={category} onClose={() => setPanel(null)} />}
          {panel === 'candidates' && doc && <CandidateReview doc={doc} session={session} canvasTarget={imageCanvasTarget}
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
                    importedBreakdown: true,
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
              asset={selectedAsset} initialScene={scopedScene}
              canvasTarget={imageCanvasTarget}
              characterGroup={characterIndex.get(selectedAsset.id)?.group}
              sceneGroup={sceneVersionByAsset.get(selectedAsset.id)?.group}
              session={session}
              doc={doc}
              onLook={setSelected}
              onRemoved={remaining => {
                setSelected(remaining ?? '')
                if (!remaining) { setRestoreFocus(''); setPanel(null) }
                setMessage('已删除选中的资产和对应引用。原图保留在素材库。')
              }}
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
                setShowReport(false)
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
      {conflictingRequest && doc && <GenerationPreviewConflict assets={doc.library.assets}
        existing={preview.context} requested={conflictingRequest} running={preview.status === 'running'}
        onBack={() => setConflictingRequest(undefined)} onReview={openPreview}
        onSwitch={async () => {
          if (preview.context) await previewSession.discardForSwitch(preview.context)
          if (previewSession.snapshot().context) throw new Error('已有预览已更新，请重新核对后再切换。')
          openGeneration(conflictingRequest.target, conflictingRequest)
        }} />}
      {imageFile.menu}
    </dialog>,
    workspaceDocument.body,
  )
}
