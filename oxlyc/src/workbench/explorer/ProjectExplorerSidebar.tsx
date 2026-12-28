import React from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  IconChevronDown,
  IconChevronRight,
  IconFolder,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconCheck,
} from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { OxlycLoadingMark, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../design'
import { type ProjectCategory } from '../project/projectCategories'
import { useWorkbenchStore } from '../workbenchStore'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'
import { readLocalProjectAsync, type LocalProjectSummary } from '../library/localProjectStore'
import { CanvasGenerationIndicator } from '../library/CanvasGenerationIndicator'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { SceneCanvasLabel } from '../project/SceneCanvasLabel'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { collapsedAfterRailSelection, shouldDeferSidebarAutoHide, shouldMountAssetBrowser } from './projectExplorerSidebarState'
import { mediaDropHandlers } from '../assets/mediaDropHandlers'
import { useAssetLibraryDragPreview } from './useAssetLibraryDragPreview'
import { DotMatrixIcon, type DotMatrixIconName } from '../../ui/app-shell/DotMatrixIcon'
import { NAVIGATION_RAIL_LABEL_CLASS } from '../../ui/app-shell/navigationRailStyles'

const PromptLibraryContent = lazyWithChunkBoundary('i18n:sidebar.promptLibrary', () =>
  import('../promptLibrary/PromptLibraryPanel').then((module) => ({
    default: module.PromptLibraryContent,
  })),
)
const AssetBrowserPanel = lazyWithChunkBoundary('i18n:sidebar.assetLibrary', () => import('../assets/AssetBrowserPanel'))
// 尚未就绪的面板不能显示为可投放目标，也不能让文件触发浏览器的默认打开行为。
const loadingDropHandlers = mediaDropHandlers(() => {}, { disabled: true })

type Props = {
  projectsOnly?: boolean
  railOnly?: boolean
  categories?: ProjectCategory[]
  projectId?: string | null
  projects?: LocalProjectSummary[]
  libraryActive?: boolean
  onLibraryViewChange?: (active: boolean) => void
  onOpenProjectCanvas?: (projectId: string, canvasId: string) => void
  onOpenProject?: (projectId: string) => void
  bottomNavigation?: React.ReactNode
}

type ProjectSidebarTab = 'project-library' | 'prompt-library' | 'asset-library'

const PROJECT_SIDEBAR_COLLAPSED_WIDTH = 60
const PROJECT_SIDEBAR_EXPANDED_WIDTH = 300

function isEditableElement(element: Element | null): boolean {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || (element instanceof HTMLElement && element.isContentEditable)
}
const PROJECT_LIBRARY_SIDEBAR_EXPANDED_WIDTH = 500
const PROJECT_SIDEBAR_RAIL_WIDTH = 60

const RAIL_BUTTON_CLASS = cn(
  'studio-rail__button grid size-8 place-items-center rounded-oxlyc-sm border-0 bg-transparent',
  'cursor-pointer text-oxlyc-ink-40 transition-[background,color] duration-[var(--oxlyc-transition-fast)]',
  'hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
  'disabled:cursor-not-allowed disabled:opacity-50',
)

// 方案A（2026-07-12 拍板）：rail 图标下带微字，治「一列孤图标认不出」；tooltip 保留全名。
const RAIL_ITEM_BUTTON_CLASS = cn(
  'studio-rail__button flex w-11 flex-col items-center gap-0.5 rounded-oxlyc-sm border-0 bg-transparent py-1.5',
  'cursor-pointer text-oxlyc-ink-40 transition-[background,color] duration-[var(--oxlyc-transition-fast)]',
  'hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
  'disabled:cursor-not-allowed disabled:opacity-50',
)

const RAIL_BUTTON_ACTIVE_CLASS = 'bg-oxlyc-accent-soft text-oxlyc-accent'

const PANEL_ICON_BUTTON_CLASS = cn(
  'grid size-8 place-items-center rounded-oxlyc-sm border-0 bg-transparent',
  'cursor-pointer text-oxlyc-ink-40 transition-[background,border-color,color] duration-[var(--oxlyc-transition-fast)]',
  'hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
)

function sidebarPanelTitle(tab: ProjectSidebarTab, t: TFunction): string {
  if (tab === 'project-library') return t('appBar.projectLibrary')
  if (tab === 'prompt-library') return t('sidebar.promptLibrary')
  return t('assetLibrary.picker.browserTitle')
}

function isLibraryTab(tab: ProjectSidebarTab): boolean {
  return tab === 'prompt-library' || tab === 'asset-library'
}

function ProjectQuickTree({
  projects,
  projectId,
  activeCanvasId,
  activeCanvases,
  projectCanvases,
  projectsExpanded,
  setProjectsExpanded,
  expandedProjectIds,
  setExpandedProjectIds,
  onOpenProjectCanvas,
  onLibraryViewChange,
  t,
}: {
  projects: LocalProjectSummary[]
  projectId: string | null
  activeCanvasId: string
  activeCanvases: ProjectGenerationCanvasEntry[]
  projectCanvases: Record<string, ProjectGenerationCanvasEntry[]>
  projectsExpanded: boolean
  setProjectsExpanded: React.Dispatch<React.SetStateAction<boolean>>
  expandedProjectIds: Set<string>
  setExpandedProjectIds: React.Dispatch<React.SetStateAction<Set<string>>>
  onOpenProjectCanvas?: (projectId: string, canvasId: string) => void
  onLibraryViewChange?: (active: boolean) => void
  t: TFunction
}): React.JSX.Element {
  return (
    <div className="studio-grid min-h-0 flex-1 overflow-y-auto px-2 py-2">
      <button type="button" className="flex h-9 w-full items-center gap-2 rounded-oxlyc-sm border-0 bg-transparent px-2 text-left text-body-sm font-semibold text-oxlyc-ink-60 hover:bg-oxlyc-ink-05" onClick={() => setProjectsExpanded((value) => !value)}>
        {projectsExpanded ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
        <span>{t('sidebar.projects')}</span>
      </button>
      {projectsExpanded ? projects.map((project) => {
        const expanded = expandedProjectIds.has(project.id)
        const canvases = project.id === projectId && activeCanvases.length ? activeCanvases : (projectCanvases[project.id] || [])
        return (
          <div key={project.id} className="mt-0.5 ml-4">
            <button type="button" className="flex h-9 w-full items-center gap-2 rounded-oxlyc-sm border-0 bg-transparent px-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05" onClick={() => setExpandedProjectIds((current) => {
              const next = new Set(current)
              if (next.has(project.id)) next.delete(project.id)
              else next.add(project.id)
              return next
            })}>
              {expanded ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
              <IconFolder size={16} stroke={1.7} />
              <span className="min-w-0 flex-1 truncate">{project.name}</span>
            </button>
            {expanded ? (
              <div className="ml-7 border-l border-oxlyc-line-soft pl-3">
                {canvases.map((canvas) => (
                  <button key={canvas.id} type="button" aria-description={canvas.sceneSummary} className={cn(
                    'flex h-8 w-full items-center gap-2 rounded-oxlyc-sm border-0 bg-transparent px-2 text-left text-caption hover:bg-oxlyc-ink-05',
                    project.id === projectId && canvas.id === activeCanvasId ? 'font-semibold text-oxlyc-accent' : 'text-oxlyc-ink-60',
                  )} onClick={() => {
                    onLibraryViewChange?.(false)
                    onOpenProjectCanvas?.(project.id, canvas.id)
                  }}>
                    <SceneCanvasLabel scene={canvas} />
                    <CanvasGenerationIndicator projectId={project.id} canvasId={canvas.id} />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )
      }) : null}
    </div>
  )
}

export default function ProjectExplorerSidebar({
  projectsOnly = false,
  railOnly = false,
  projectId = null,
  projects = [],
  libraryActive = false,
  onLibraryViewChange,
  onOpenProjectCanvas,
  onOpenProject,
  bottomNavigation,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [selectedTab, setTab] = React.useState<ProjectSidebarTab>('asset-library')
  const assetDrag = useAssetLibraryDragPreview(projectsOnly || railOnly || libraryActive ? null : projectId)
  const tab = projectsOnly ? 'project-library' : assetDrag.active ? 'asset-library' : selectedTab
  const [projectsExpanded, setProjectsExpanded] = React.useState(true)
  const [expandedProjectIds, setExpandedProjectIds] = React.useState<Set<string>>(() => new Set(projectId ? [projectId] : []))
  const [projectCanvases, setProjectCanvases] = React.useState<Record<string, ProjectGenerationCanvasEntry[]>>({})
  const activeCanvases = useProjectCanvasStore((state) => state.canvases)
  const activeCanvasId = useProjectCanvasStore((state) => state.activeCanvasId)
  const collapsed = useWorkbenchStore((s) => s.sidebarCollapsed)
  const toggle = useWorkbenchStore((s) => s.toggleSidebarCollapsed)
  const setSidebarCollapsed = useWorkbenchStore((s) => s.setSidebarCollapsed)
  const [hoverExpanded, setHoverExpanded] = React.useState(false)
  const sidebarRef = React.useRef<HTMLElement | null>(null)
  const pointerInsideRef = React.useRef(false)
  const composingRef = React.useRef(false)
  const hoverCloseTimerRef = React.useRef<number | null>(null)
  const panelVisible = !railOnly && (!collapsed || hoverExpanded || assetDrag.active)
  const [openedAssetProjectId, setOpenedAssetProjectId] = React.useState<string | null>(null)
  const mountAssetBrowser = !projectsOnly && shouldMountAssetBrowser({
    panelVisible, assetTabActive: tab === 'asset-library', projectId, openedProjectId: openedAssetProjectId,
  })
  React.useEffect(() => {
    setOpenedAssetProjectId(mountAssetBrowser ? projectId : null)
  }, [mountAssetBrowser, projectId])

  const cancelHoverClose = React.useCallback(() => {
    if (hoverCloseTimerRef.current !== null) window.clearTimeout(hoverCloseTimerRef.current)
    hoverCloseTimerRef.current = null
  }, [])

  const keepOpen = React.useCallback(() => {
    cancelHoverClose()
    setHoverExpanded(true)
  }, [cancelHoverClose])

  const openOnHover = React.useCallback(() => {
    pointerInsideRef.current = true
    keepOpen()
  }, [keepOpen])

  const closeAfterHover = React.useCallback(() => {
    if (!collapsed) return
    cancelHoverClose()
    hoverCloseTimerRef.current = window.setTimeout(() => {
      const activeElement = typeof document === 'undefined' ? null : document.activeElement
      const editableFocused = Boolean(
        activeElement && sidebarRef.current?.contains(activeElement) && isEditableElement(activeElement),
      )
      if (shouldDeferSidebarAutoHide({
        pointerInside: pointerInsideRef.current,
        composing: composingRef.current,
        editableFocused,
      })) {
        hoverCloseTimerRef.current = null
        return
      }
      setHoverExpanded(false)
      hoverCloseTimerRef.current = null
    }, 180)
  }, [cancelHoverClose, collapsed])

  React.useEffect(() => () => {
    if (hoverCloseTimerRef.current !== null) window.clearTimeout(hoverCloseTimerRef.current)
  }, [])

  React.useEffect(() => {
    // 项目树没有显示时不读取所有项目的完整 payload。此前默认素材栏打开时也会 Promise.all
    // 扫全库，项目里的大画布/媒体元数据解析会与当前画布争抢主线程和磁盘。
    if (projectsOnly || (tab !== 'project-library' && !libraryActive)) return undefined
    let cancelled = false
    void Promise.all(projects.map(async (project) => {
      if (project.id === projectId && activeCanvases.length) return [project.id, activeCanvases] as const
      const record = await readLocalProjectAsync(project.id).catch(() => null)
      const now = project.updatedAt || Date.now()
      const entries: ProjectGenerationCanvasEntry[] = record?.payload.generationCanvases?.length
        ? record.payload.generationCanvases
        : [{
            id: 'canvas-1-1',
            name: '1-1',
            createdAt: now,
            updatedAt: now,
            snapshot: record?.payload.generationCanvas || { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
          }]
      return [project.id, entries] as const
    })).then((pairs) => {
      if (!cancelled) setProjectCanvases(Object.fromEntries(pairs))
    })
    return () => { cancelled = true }
  }, [activeCanvases, libraryActive, projectId, projects, projectsOnly, tab])

  React.useEffect(() => {
    if (!projectId) return
    setExpandedProjectIds((current) => new Set(current).add(projectId))
  }, [projectId])

  const handleTogglePinned = React.useCallback(() => {
    if (!collapsed) setHoverExpanded(false)
    toggle()
  }, [collapsed, toggle])

  const selectTab = React.useCallback((nextTab: ProjectSidebarTab) => {
    // 项目库入口始终打开主页，包括仅显示项目的模式和已选中的栏目。
    onLibraryViewChange?.(nextTab === 'project-library')
    const selectingActiveTab = tab === nextTab
    const nextCollapsed = collapsedAfterRailSelection(collapsed, selectingActiveTab)
    if (nextCollapsed !== collapsed) setSidebarCollapsed(nextCollapsed)
    if (!collapsed && selectingActiveTab) {
      return
    }
    setTab(nextTab)
    // 栏目切换不改变自动隐藏状态。尤其项目库还会切换主内容页，过去在这里强制展开，
    // 导致 pointer leave 永远无法收起；固定/自动隐藏只由底部按钮控制。
  }, [collapsed, onLibraryViewChange, setSidebarCollapsed, tab])

  React.useEffect(() => {
    if (libraryActive) setTab('project-library')
  }, [libraryActive])

  const railItems = React.useMemo(
    () => [
      {
        id: 'project-library' as const,
        label: t('appBar.projectLibrary'),
        icon: 'project-library' as DotMatrixIconName,
      },
      {
        id: 'asset-library' as const,
        label: t('sidebar.assetLibrary'),
        icon: 'assets' as DotMatrixIconName,
      },
    ],
    [t],
  )

  const libraryRailItems = React.useMemo(
    () => [
      {
        id: 'prompt-library' as const,
        label: t('sidebar.promptLibrary'),
        railLabel: t('sidebar.prompts'),
        icon: 'prompts' as DotMatrixIconName,
      },
    ],
    [t],
  )

  const panelTitle = sidebarPanelTitle(tab, t)
  const sidebarWidthOverride = useWorkbenchStore((s) => s.projectSidebarWidths[tab])
  const setSidebarWidth = useWorkbenchStore((s) => s.setProjectSidebarWidth)
  const defaultExpandedWidth = isLibraryTab(tab) ? PROJECT_LIBRARY_SIDEBAR_EXPANDED_WIDTH : PROJECT_SIDEBAR_EXPANDED_WIDTH
  const expandedWidth = sidebarWidthOverride ?? defaultExpandedWidth

  // 右缘拖拽调宽：每个栏目按 tab 独立记忆，拖素材不会改变项目/分组/提示词/技能的宽度。
  // 交互照右侧 AI 栏的
  // pointer-capture separator 模式（GenerationWorkspace），不造第二套。拖拽中关掉 width
  // transition，否则跟手被动画拖住。
  const dragRef = React.useRef<{ startX: number; startW: number } | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const onHandlePointerDown = React.useCallback(
    (e: React.PointerEvent) => {
      dragRef.current = { startX: e.clientX, startW: expandedWidth }
      e.currentTarget.setPointerCapture(e.pointerId)
      setDragging(true)
    },
    [expandedWidth],
  )
  const onHandlePointerMove = React.useCallback(
    (e: React.PointerEvent) => {
      const st = dragRef.current
      if (!st) return
      // 左侧停靠：往右拖（clientX 变大）= 加宽。
      setSidebarWidth(tab, st.startW + (e.clientX - st.startX))
    },
    [setSidebarWidth, tab],
  )
  const onHandlePointerEnd = React.useCallback((e: React.PointerEvent) => {
    dragRef.current = null
    setDragging(false)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* noop */
    }
  }, [])

  return (
    <aside
      ref={sidebarRef}
      {...assetDrag.sidebar}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-hover-expanded={hoverExpanded || assetDrag.active ? 'true' : undefined}
      className={cn(
        'relative z-[30] flex h-full min-h-0 shrink-0 overflow-visible border-r border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink',
      )}
      style={{ width: libraryActive && panelVisible ? expandedWidth : PROJECT_SIDEBAR_COLLAPSED_WIDTH }}
      aria-label={t('sidebar.explorer')}
      onPointerEnter={openOnHover}
      onPointerLeave={() => {
        pointerInsideRef.current = false
        closeAfterHover()
      }}
      onFocusCapture={keepOpen}
      onBlurCapture={() => {
        window.setTimeout(() => {
          const activeElement = document.activeElement
          if (!pointerInsideRef.current && !sidebarRef.current?.contains(activeElement)) closeAfterHover()
        }, 0)
      }}
      onCompositionStartCapture={() => {
        composingRef.current = true
        keepOpen()
      }}
      onCompositionEndCapture={() => {
        composingRef.current = false
        if (!pointerInsideRef.current) closeAfterHover()
      }}
    >
      <TooltipProvider delayDuration={180} skipDelayDuration={80}>
        <div
          className="studio-rail oxlyc-ui-chrome flex shrink-0 flex-col items-center border-r border-oxlyc-line-soft bg-oxlyc-paper px-2 py-3"
          style={{ width: PROJECT_SIDEBAR_RAIL_WIDTH }}
        >
          <nav className="flex flex-1 flex-col items-center gap-2.5 pt-1" aria-label={t('sidebar.navigation')}>
            {railItems.filter((item) => !projectsOnly || item.id === 'project-library').map((item) => {
              const active = tab === item.id
              return (
                <Tooltip key={item.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className={cn(RAIL_ITEM_BUTTON_CLASS, active && RAIL_BUTTON_ACTIVE_CLASS)}
                      aria-label={item.label}
                      aria-pressed={active}
                      {...(item.id === 'asset-library' && assetDrag.button)}
                      onClick={() => selectTab(item.id)}
                    >
                      <DotMatrixIcon name={item.icon} size={18} />
                    <span className={NAVIGATION_RAIL_LABEL_CLASS}>{item.label}</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">{item.label}</TooltipContent>
                </Tooltip>
              )
            })}
            {!projectsOnly ? <div className="my-1 h-px w-6 shrink-0 bg-oxlyc-line-soft" aria-hidden="true" /> : null}
            {!projectsOnly && libraryRailItems.map((item) => {
              const active = tab === item.id
              return (
                <Tooltip key={item.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className={cn(RAIL_ITEM_BUTTON_CLASS, active && RAIL_BUTTON_ACTIVE_CLASS)}
                      aria-label={item.label}
                      aria-pressed={active}
                      onClick={() => selectTab(item.id)}
                    >
                      <DotMatrixIcon name={item.icon} size={18} />
                      <span className={NAVIGATION_RAIL_LABEL_CLASS}>{item.railLabel ?? item.label}</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">{item.label}</TooltipContent>
                </Tooltip>
              )
            })}
          </nav>
          {bottomNavigation ? <div className="flex w-full flex-col items-center pb-1">{bottomNavigation}</div> : null}
          {!bottomNavigation ? <div className="flex flex-col items-center gap-2 pb-1">
            <Tooltip>
              <TooltipTrigger asChild>
              <button
                type="button"
                onClick={handleTogglePinned}
                className={RAIL_BUTTON_CLASS}
                aria-label={collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
              >
                {collapsed ? (
                  <IconLayoutSidebarLeftExpand size={18} stroke={1.8} aria-hidden="true" />
                ) : (
                  <IconLayoutSidebarLeftCollapse size={18} stroke={1.8} aria-hidden="true" />
                )}
              </button>
              </TooltipTrigger>
              <TooltipContent side="right">{collapsed ? t('sidebar.expand') : t('sidebar.collapse')}</TooltipContent>
            </Tooltip>
          </div> : null}
        </div>

        <section
            hidden={!panelVisible}
            aria-hidden={!panelVisible}
            data-sidebar-panel-keep-alive="true"
            className={cn(
              'absolute bottom-0 left-[60px] top-0 flex min-w-0 flex-col overflow-hidden',
              'border-r border-oxlyc-line bg-oxlyc-paper shadow-workbench-pop',
              panelVisible && 'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-1 motion-safe:duration-150',
              !panelVisible && '!hidden',
            )}
            style={{ width: Math.max(180, expandedWidth - PROJECT_SIDEBAR_RAIL_WIDTH) }}
            aria-label={panelTitle}
          >
            <>
              <header className="oxlyc-ui-chrome studio-panel-header flex shrink-0 items-center">
                  <h2 className="m-0 min-w-0 flex-1 truncate text-body-sm font-semibold leading-none text-oxlyc-ink">
                    {panelTitle}
                  </h2>
                  {/* 「网页捕捞」入口已删（方案一 2026-07-12）：顶栏「浏览器」是唯一上网门。 */}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={handleTogglePinned}
                        className={PANEL_ICON_BUTTON_CLASS}
                        aria-label={t('sidebar.collapse')}
                      >
                        <IconLayoutSidebarLeftCollapse size={18} stroke={1.8} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{t('sidebar.collapse')}</TooltipContent>
                  </Tooltip>
              </header>
              {projectsOnly ? (
                <nav className="studio-grid min-h-0 flex-1 overflow-y-auto p-2" aria-label={t('sidebar.projects')}>
                  {projects.map((project) => (
                    <button key={project.id} type="button" aria-current={project.id === projectId ? 'true' : undefined}
                      className={cn('flex min-h-10 w-full items-center gap-2 rounded-oxlyc-sm border-0 px-3 text-left text-body-sm',
                        project.id === projectId ? 'bg-oxlyc-ink-05 font-semibold text-oxlyc-ink' : 'bg-transparent text-oxlyc-ink-60 hover:bg-oxlyc-ink-05')}
                      onClick={() => { onLibraryViewChange?.(false); onOpenProject?.(project.id) }}>
                      <IconFolder size={16} stroke={1.7} />
                      <span className="min-w-0 flex-1 truncate">{project.name}</span>
                      {project.id === projectId ? <IconCheck size={15} className="text-oxlyc-accent" /> : null}
                    </button>
                  ))}
                </nav>
              ) : tab === 'project-library' ? (
                  <ProjectQuickTree
                    projects={projects}
                    projectId={projectId}
                    activeCanvasId={activeCanvasId}
                    activeCanvases={activeCanvases}
                    projectCanvases={projectCanvases}
                    projectsExpanded={projectsExpanded}
                    setProjectsExpanded={setProjectsExpanded}
                    expandedProjectIds={expandedProjectIds}
                    setExpandedProjectIds={setExpandedProjectIds}
                    onOpenProjectCanvas={onOpenProjectCanvas}
                    onLibraryViewChange={onLibraryViewChange}
                    t={t}
                  />
                ) : selectedTab === 'prompt-library' ? (
                  <React.Suspense fallback={null}>
                    {/* A temporary file drag must not discard an unsaved prompt draft. */}
                    <PromptLibraryContent active projectId={projectId} compact showHeader={false}
                      className={assetDrag.active ? '!hidden' : undefined} />
                  </React.Suspense>
                ) : null}
              {/*
                素材库是工作现场，不是一次性弹层：首次挂载后只隐藏，不卸载。
                这样滚动 DOM、已解码缩略图和视频封面订阅都原地保留；重新打开不会重查、重建整表。
              */}
              {mountAssetBrowser ? <div
                key={projectId}
                hidden={tab !== 'asset-library'}
                aria-hidden={tab !== 'asset-library'}
                className={cn('flex min-h-0 flex-1 flex-col', tab !== 'asset-library' && '!hidden')}
                data-asset-browser-keep-alive="true"
              >
                <React.Suspense fallback={
                  <div {...loadingDropHandlers} className="grid flex-1 place-items-center">
                    <OxlycLoadingMark size={28} label={t('assetLibrary.picker.loading')} />
                  </div>
                }>
                  <AssetBrowserPanel projectId={projectId} active={panelVisible && tab === 'asset-library'} />
                </React.Suspense>
              </div> : null}
            </>
          </section>
      </TooltipProvider>
      {/* 右缘拖拽调宽手柄：仅展开态显示。视觉条常驻淡显、hover/拖拽中加深。 */}
      {panelVisible ? (
        <div
          role="separator"
          aria-label={t('libraries.sidebar.resize')}
          aria-orientation="vertical"
          className={cn(
            'group absolute top-0 bottom-0 z-10 w-2.5',
            'flex cursor-col-resize items-center justify-center touch-none',
          )}
          style={{ left: expandedWidth - 5 }}
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={onHandlePointerEnd}
          onPointerCancel={onHandlePointerEnd}
        >
          <span
            className={cn(
              'h-8 w-[3px] rounded-full bg-oxlyc-ink-30 transition-colors',
              dragging ? 'bg-oxlyc-accent' : 'group-hover:bg-oxlyc-accent',
            )}
          />
        </div>
      ) : null}
    </aside>
  )
}
