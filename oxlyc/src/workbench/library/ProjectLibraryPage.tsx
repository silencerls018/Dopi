import React from 'react'
import { useTranslation } from 'react-i18next'
import i18n, { getAppLocale } from '../../i18n'
import {
  IconArrowLeft,
  IconArrowRight,
  IconFolderOpen,
  IconFolderShare,
  IconMovie,
  IconPencil,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { ActionCard, DesignEmptyState, DesignSearchInput, confirmDialog, promptDialog } from '../../design'
import { ProjectNameField } from '../project/ProjectNameField'
import { SceneCanvasLabel } from '../project/SceneCanvasLabel'
import { ProjectLibraryHeading } from './ProjectLibraryHeading'
import { OpenProjectArchiveCard, ProjectArchiveButton } from './ProjectArchiveActions'
import { ProjectArchiveDialog } from './ProjectArchiveDialog'
import { CanvasGenerationIndicator } from './CanvasGenerationIndicator'
import { OxlycImage } from '../../design/media'
import { WindowControls } from '../../ui/app-shell/WindowControls'
import { handleWindowTitlebarDoubleClick } from '../../ui/app-shell/windowTitlebarDoubleClick'
import { readLocalProjectAsync, type LocalProjectSummary } from './localProjectStore'
import type { ProjectTemplateId } from './projectTemplates'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { getDesktopBridge } from '../../desktop/bridge'
import { selectScenePreviewImages } from './scenePreviewSelection'

type Props = {
  onOpenProject: (projectId: string) => void
  onDeleteProject: (project: LocalProjectSummary) => void
  /** 列表页双击项目名改名（不用点进项目）；缺省则名字不可编辑。 */
  onRenameProject?: (projectId: string, name: string) => void | Promise<void>
  onNewProject: (templateId?: ProjectTemplateId) => void
  onOpenFolder?: () => void
  onOpenArchive?: (projectId: string) => void
  beforeExport?: (projectId: string) => Promise<void>
  onRevealProjectFolder?: (projectId: string) => void
  onOpenModelCatalog?: () => void
  onOpenSettings?: () => void
  /** null = 查询中（不渲染告警）；false 时显示缺少文本模型的状态条。 */
  hasTextModel?: boolean | null
  projects: LocalProjectSummary[]
  /** 嵌入生成区主面板时不重复渲染窗口标题栏。 */
  embedded?: boolean
  /** 嵌入项目库时，从项目详情页打开指定场次画布。 */
  onOpenProjectCanvas?: (projectId: string, canvasId: string) => void
  /** 当前项目的内存画布比自动保存更实时，详情页优先使用它。 */
  activeProjectId?: string | null
  activeProjectCanvases?: ProjectGenerationCanvasEntry[]
  onRenameProjectCanvas?: (projectId: string, canvasId: string, oldName: string, newName: string) => Promise<string | null>
  onDeleteProjectCanvas?: (projectId: string, canvasId: string, name: string) => Promise<boolean>
  onRevealProjectCanvasFolder?: (projectId: string, name: string) => Promise<void>
}

const EMPTY_PROJECT_CANVASES: ProjectGenerationCanvasEntry[] = []

function formatUpdatedAt(value: number): string {
  if (!Number.isFinite(value)) return ''
  const deltaMs = Math.max(0, Date.now() - value)
  const minutes = Math.floor(deltaMs / 60_000)
  if (minutes < 1) return i18n.t('library.relativeJustNow')
  if (minutes < 60) return i18n.t('library.relativeMinutesAgo', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return i18n.t('library.relativeHoursAgo', { count: hours })
  const days = Math.floor(hours / 24)
  if (days < 30) return i18n.t('library.relativeDaysAgo', { count: days })
  return new Date(value).toLocaleDateString(getAppLocale())
}

function LibrarySlate(): JSX.Element {
  return (
    <svg className="library-slate" viewBox="0 0 192 144" aria-hidden="true" focusable="false">
      <g transform="rotate(-5 96 76)">
        <path fill="currentColor" d="M20 57h152v64a5 5 0 0 1-5 5H25a5 5 0 0 1-5-5z" />
        <g fill="var(--oxlyc-media-surface)">
          <path d="M20 57h152v13H20z" />
          <path d="M29 80h134v2H29zm0 24h134v2H29zm0 11h67v2H29z" opacity=".68" />
          <path d="M79 81h2v24h-2zm44 0h2v24h-2z" opacity=".68" />
        </g>
        <path fill="currentColor" d="m37 57 15 0-9 13H28zm34 0h15l-9 13H62zm34 0h15l-9 13H96zm34 0h15l-9 13h-15z" />
        <g className="library-slate__arm" transform="rotate(-13 24 57)">
          <rect x="20" y="41" width="152" height="14" rx="2" fill="currentColor" />
          <path fill="var(--oxlyc-media-surface)" d="M37 41h16l-10 14H27zm34 0h16l-10 14H61zm34 0h16l-10 14H95zm34 0h16l-10 14h-16z" />
          <rect x="20" y="41" width="152" height="14" rx="2" fill="none" stroke="currentColor" />
        </g>
        <path fill="var(--oxlyc-media-surface)" stroke="currentColor" strokeWidth="1.5" d="M20 48q0-3 4-3h2l14 19q2 4-3 4H20z" />
        <circle cx="25" cy="51" r="2" fill="currentColor" />
        <circle cx="26" cy="63" r="2" fill="currentColor" />
      </g>
    </svg>
  )
}

function CoverPlaceholder({ coverKey = '', thumbStyle }: { coverKey?: string; thumbStyle?: string }): JSX.Element {
  const tone = [...coverKey].reduce((value, character) => value + character.charCodeAt(0), 0) % 4
  return (
    <div className="library-cover-placeholder" data-cover-tone={tone} style={thumbStyle ? { background: thumbStyle } : undefined} aria-hidden="true">
      <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" fill="none" stroke="currentColor" focusable="false">
        <path d="M0 9h320M0 171h320" strokeWidth="5" strokeDasharray="7 11" opacity=".44" />
        <path d="M0 19h320M0 161h320" opacity=".25" />
        <g strokeWidth="1.5" opacity=".65">
          <path d="M54 58V42h24m164 0h24v16m0 64v16h-24m-164 0H54v-16" />
          <circle cx="160" cy="90" r="46" strokeDasharray="1 4.16" />
          <g transform={`translate(160 90) rotate(${tone * 15})`}>
            {Array.from({ length: 6 }, (_, blade) => (
              <path key={blade} transform={`rotate(${blade * 60})`} d="M-35 -11 A37 37 0 0 1 -8 -36 L7 -12 Z"
                fill="currentColor" fillOpacity={0.28 + blade * 0.12} stroke="none" />
            ))}
          </g>
        </g>
      </svg>
    </div>
  )
}

// 视频封面：无任何可 <img> 渲染封面时（纯导入视频素材项目）用 <video> 首帧当封面。
// #t=0.1 媒体片段强制解出首帧（preload="metadata" 单独不保证 paint）；失败降级为中性占位
//（不是「加载失败」文案——那是图片语境的 OxlycImage 兜底）。调用方用 key={url} 换源清失败态。
function CoverVideo({ url, coverKey, thumbStyle }: { url: string; coverKey?: string; thumbStyle?: string }): JSX.Element {
  const [failed, setFailed] = React.useState(false)
  if (failed) return <CoverPlaceholder coverKey={coverKey} thumbStyle={thumbStyle} />
  return (
    <video
      src={`${url}#t=0.1`}
      muted
      playsInline
      preload="metadata"
      disablePictureInPicture
      tabIndex={-1}
      aria-hidden
      className="absolute inset-0 w-full h-full object-cover block pointer-events-none"
      onError={() => setFailed(true)}
    />
  )
}

// memo 化：搜索/筛选触发父组件重渲时，封面源未变的卡不重渲（图多时省下整片缩略图重建）。
// urls 每次是新数组引用，故用按值比较的 comparator。
const ThumbnailMosaic = React.memo(
  function ThumbnailMosaic({ urls, videoUrl, coverKey, thumbStyle }: { urls: string[]; videoUrl?: string; coverKey: string; thumbStyle?: string }): JSX.Element {
    if (urls.length === 0) {
      if (videoUrl) return <CoverVideo key={videoUrl} url={videoUrl} coverKey={coverKey} thumbStyle={thumbStyle} />
      return <CoverPlaceholder coverKey={coverKey} thumbStyle={thumbStyle} />
    }
    // 单封面：一个项目用一张代表图（首个产物）。早先 2–4 宫格把不同镜头并排塞进 200px 小卡，
    // 读起来像一张糊在一起的图、看不出是什么项目（用户报「糊在一起」）。改单封面更干净、可识别。
    return <OxlycImage className="absolute inset-0 w-full h-full object-cover block" src={urls[0]} alt="" />
  },
  (prev, next) => (prev.urls[0] || '') === (next.urls[0] || '') && (prev.videoUrl || '') === (next.videoUrl || '') && prev.coverKey === next.coverKey && prev.thumbStyle === next.thumbStyle,
)

export default function ProjectLibraryPage({
  onOpenProject,
  onDeleteProject,
  onRenameProject,
  onNewProject,
  onOpenFolder,
  onOpenArchive,
  beforeExport,
  onRevealProjectFolder,
  onOpenModelCatalog,
  onOpenSettings,
  hasTextModel = null,
  projects,
  embedded = false,
  onOpenProjectCanvas,
  activeProjectId = null,
  activeProjectCanvases = EMPTY_PROJECT_CANVASES,
  onRenameProjectCanvas,
  onDeleteProjectCanvas,
  onRevealProjectCanvasFolder,
}: Props): JSX.Element {
  const { t } = useTranslation()
  const [query, setQuery] = React.useState('')
  const [sourceFilter, setSourceFilter] = React.useState<'all' | 'native' | 'folder'>('all')
  const [browsedProjectId, setBrowsedProjectId] = React.useState('')
  const [archiveProject, setArchiveProject] = React.useState<LocalProjectSummary | null>(null)
  const [browsedCanvases, setBrowsedCanvases] = React.useState<ProjectGenerationCanvasEntry[]>([])
  const [loadingCanvases, setLoadingCanvases] = React.useState(false)
  const [sceneFolderImages, setSceneFolderImages] = React.useState<Record<string, Array<{ url: string; createdAt: number }>>>({})
  const [assetRevision, setAssetRevision] = React.useState(0)
  const normalizedQuery = query.trim().toLowerCase()
  const searchedProjects = normalizedQuery
    ? projects.filter((project) => project.name.toLowerCase().includes(normalizedQuery))
    : projects
  const sourceCounts = React.useMemo(
    () => ({
      all: searchedProjects.length,
      native: searchedProjects.filter((project) => project.source !== 'folder').length,
      folder: searchedProjects.filter((project) => project.source === 'folder').length,
    }),
    [searchedProjects],
  )
  const filteredProjects =
    sourceFilter === 'all'
      ? searchedProjects
      : searchedProjects.filter((project) =>
          sourceFilter === 'folder' ? project.source === 'folder' : project.source !== 'folder',
        )
  const browsedProject = projects.find((project) => project.id === browsedProjectId) || null

  React.useEffect(() => {
    if (!browsedProjectId) {
      setBrowsedCanvases((current) => current.length > 0 ? [] : current)
      setLoadingCanvases(false)
      return
    }
    if (browsedProjectId === activeProjectId && activeProjectCanvases.length) {
      setBrowsedCanvases(activeProjectCanvases)
      setLoadingCanvases(false)
      return
    }
    let cancelled = false
    setLoadingCanvases(true)
    void readLocalProjectAsync(browsedProjectId)
      .then((record) => {
        if (cancelled || !record) return
        const now = record.updatedAt || Date.now()
        const canvases = record.payload.generationCanvases?.length
          ? record.payload.generationCanvases
          : [{
              id: 'canvas-1-1',
              name: '1-1',
              createdAt: now,
              updatedAt: now,
              snapshot: record.payload.generationCanvas,
            }]
        setBrowsedCanvases(canvases)
      })
      .catch(() => {
        if (!cancelled) setBrowsedCanvases([])
      })
      .finally(() => {
        if (!cancelled) setLoadingCanvases(false)
      })
    return () => { cancelled = true }
  }, [activeProjectCanvases, activeProjectId, browsedProjectId])

  React.useEffect(() => {
    if (!browsedProjectId) return undefined
    return getDesktopBridge()?.assets.onUpdated?.((event) => {
      if (event.projectId === browsedProjectId) setAssetRevision((value) => value + 1)
    })
  }, [browsedProjectId])

  React.useEffect(() => {
    const list = getDesktopBridge()?.assets.list
    if (!browsedProjectId || !list) {
      setSceneFolderImages({})
      return
    }
    let cancelled = false
    void (async () => {
      const items: Awaited<ReturnType<typeof list>>['items'] = []
      let cursor: string | null = null
      do {
        const page = await list({ projectId: browsedProjectId, cursor, limit: 500 })
        items.push(...page.items)
        cursor = page.cursor
      } while (cursor)
      if (cancelled) return
      const grouped: Record<string, Array<{ url: string; createdAt: number }>> = {}
      for (const item of items) {
        const relativePath = typeof item.data.relativePath === 'string' ? item.data.relativePath.replace(/\\/g, '/') : ''
        const match = relativePath.match(/^([^/]+)\/images\//)
        const url = typeof item.data.url === 'string' ? item.data.url : ''
        if (!match || !url) continue
        const name = match[1]
        ;(grouped[name] ||= []).push({ url, createdAt: Date.parse(item.createdAt) || 0 })
      }
      setSceneFolderImages(grouped)
    })().catch(() => {
      if (!cancelled) setSceneFolderImages({})
    })
    return () => { cancelled = true }
  }, [assetRevision, browsedProjectId])

  const openProjectEntry = React.useCallback((projectId: string) => {
    if (embedded) {
      setBrowsedProjectId(projectId)
      return
    }
    onOpenProject(projectId)
  }, [embedded, onOpenProject])

  const scenePreviewUrls = React.useCallback((canvas: ProjectGenerationCanvasEntry): string[] => {
    const images = [...(sceneFolderImages[canvas.name] || []), ...canvas.snapshot.nodes.flatMap((node) => {
      const results = [node.result, ...(node.history || [])]
      return results.flatMap((result) => result?.type === 'image' && result.url
        ? [{ url: result.url, createdAt: Number(result.createdAt) || 0 }]
        : [])
    })]
    return selectScenePreviewImages(images)
  }, [sceneFolderImages])

  const renameScene = React.useCallback(async (canvas: ProjectGenerationCanvasEntry) => {
    if (!browsedProject || !onRenameProjectCanvas) return
    const value = await promptDialog({
      title: t('library.renameSceneCanvas'),
      message: t('library.renameSceneCanvasHint'),
      initialValue: canvas.name,
      placeholder: canvas.name,
      confirmLabel: t('common.confirm'),
    })
    const next = String(value || '').trim()
    if (!next || next === canvas.name) return
    const savedName = await onRenameProjectCanvas(browsedProject.id, canvas.id, canvas.name, next)
    if (savedName) {
      setBrowsedCanvases((items) => items.map((item) => item.id === canvas.id ? { ...item, name: savedName } : item))
      setSceneFolderImages((current) => {
        const next = { ...current }
        if (next[canvas.name]) {
          const from = `/${encodeURIComponent(canvas.name)}/`
          const to = `/${encodeURIComponent(savedName)}/`
          next[savedName] = next[canvas.name].map((image) => ({
            ...image,
            url: image.url.includes(from) ? image.url.split(from).join(to) : image.url,
          }))
          delete next[canvas.name]
        }
        return next
      })
    }
  }, [browsedProject, onRenameProjectCanvas, t])

  const deleteScene = React.useCallback(async (canvas: ProjectGenerationCanvasEntry) => {
    if (!browsedProject || !onDeleteProjectCanvas || browsedCanvases.length <= 1) return
    const confirmed = await confirmDialog({
      title: t('library.deleteSceneCanvasTitle', { name: canvas.name }),
      message: t('library.deleteSceneCanvasMessage'),
      confirmLabel: t('common.delete'),
      cancelLabel: t('common.cancel'),
      tone: 'danger',
    })
    if (!confirmed) return
    if (await onDeleteProjectCanvas(browsedProject.id, canvas.id, canvas.name)) {
      setBrowsedCanvases((items) => items.filter((item) => item.id !== canvas.id))
      setSceneFolderImages((current) => {
        const next = { ...current }
        delete next[canvas.name]
        return next
      })
    }
  }, [browsedCanvases.length, browsedProject, onDeleteProjectCanvas, t])
  const sourceOptions: Array<{ id: 'all' | 'native' | 'folder'; label: string; count: number }> = [
    { id: 'all', label: t('library.all'), count: sourceCounts.all },
    { id: 'native', label: t('library.local'), count: sourceCounts.native },
    { id: 'folder', label: t('library.folders'), count: sourceCounts.folder },
  ]
  const textModelMissing = hasTextModel === false
  // Windows：库窗也 frame:false，保留自绘标题栏用于拖动和窗口控制。mac/Linux 使用原生 chrome。
  const isWindows = window.oxlycDesktop?.platform === 'win32'

  return (
    <div className={cn('oxlyc-library-page flex flex-col overflow-hidden bg-oxlyc-bg text-oxlyc-ink font-oxlyc-sans text-body-sm leading-normal antialiased', embedded ? 'oxlyc-library-page--embedded h-full' : 'h-screen')}>
      {isWindows && !embedded ? (
        <div
          className="oxlyc-library-page__windowbar app-drag relative shrink-0 flex items-center gap-2 h-8 w-full bg-oxlyc-bg pl-3"
          onDoubleClick={handleWindowTitlebarDoubleClick}
        >
          <div
            className="app-drag relative z-[1] h-full min-w-0 flex-1"
            data-window-drag-region="true"
            aria-hidden="true"
          />
          <WindowControls className="relative z-[2]" />
        </div>
      ) : null}
      <main className="oxlyc-library-page__main studio-grid flex-1 overflow-y-auto">
        <div className="oxlyc-library-page__content">
        <section className="library-header shrink-0">
          <ProjectLibraryHeading onOpenSettings={onOpenSettings} />
        </section>

        {embedded && browsedProject ? (
          <section className="flex min-h-0 flex-1 flex-col gap-5" aria-label={t('library.sceneCanvases')}>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setBrowsedProjectId('')}
                className="grid size-9 shrink-0 place-items-center rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-60 cursor-pointer hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink"
                aria-label={t('library.backToProjects')}
                title={t('library.backToProjects')}
              >
                <IconArrowLeft size={18} stroke={1.8} />
              </button>
              <div className="min-w-0 flex-1">
                <h2 className="m-0 truncate text-title font-semibold text-oxlyc-ink">{browsedProject.name}</h2>
                <p className="m-0 mt-1 text-caption text-oxlyc-ink-60">{t('library.chooseSceneCanvas')}</p>
              </div>
              {beforeExport && <ProjectArchiveButton project={browsedProject} onChoose={setArchiveProject} />}
            </div>

            {loadingCanvases ? (
              <div className="py-12 text-center text-body-sm text-oxlyc-ink-40">{t('common.loading')}</div>
            ) : browsedCanvases.length ? (
              <div className="library-scene-grid">
                {browsedCanvases.map((canvas) => {
                  const previewUrls = scenePreviewUrls(canvas)
                  return (
                  <div
                    key={canvas.id}
                    role="button"
                    aria-description={canvas.sceneSummary}
                    tabIndex={0}
                    onClick={() => onOpenProjectCanvas?.(browsedProject.id, canvas.id)}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault()
                        onOpenProjectCanvas?.(browsedProject.id, canvas.id)
                      }
                    }}
                    className={cn(
                      'library-scene-card group overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-0 text-left font-inherit cursor-pointer',
                      'transition-[box-shadow,border-color] duration-150 hover:border-oxlyc-ink-40 hover:shadow-oxlyc-sm',
                    )}
                  >
                    <div className="aspect-video grid grid-cols-3 overflow-hidden bg-oxlyc-ink-05 text-oxlyc-ink-30">
                      {Array.from({ length: 3 }, (_, index) => previewUrls[index] ? (
                        <OxlycImage
                          key={previewUrls[index]}
                          src={previewUrls[index]}
                          alt=""
                          className="h-full min-w-0 w-full object-cover"
                        />
                      ) : (
                        <span key={index} className="grid h-full place-items-center border-l border-oxlyc-line-soft first:border-l-0">
                          <IconMovie size={22} stroke={1.4} aria-hidden />
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 px-3 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-body-sm font-semibold text-oxlyc-ink">
                          <SceneCanvasLabel scene={canvas} />
                          <CanvasGenerationIndicator projectId={browsedProject.id} canvasId={canvas.id} />
                        </div>
                        <div className="mt-1 text-micro text-oxlyc-ink-40">
                          {t('library.sceneNodeCount', { count: canvas.snapshot.nodes.length })}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={(event) => { event.stopPropagation(); void renameScene(canvas) }}
                          className="grid size-7 place-items-center rounded-oxlyc-sm border-0 bg-transparent text-oxlyc-ink-60 cursor-pointer hover:bg-oxlyc-ink-05 hover:text-oxlyc-accent"
                          title={t('library.renameSceneCanvas')}
                        ><IconPencil size={14} /></button>
                        <button
                          type="button"
                          onClick={(event) => { event.stopPropagation(); void onRevealProjectCanvasFolder?.(browsedProject.id, canvas.name) }}
                          className="grid size-7 place-items-center rounded-oxlyc-sm border-0 bg-transparent text-oxlyc-ink-60 cursor-pointer hover:bg-oxlyc-ink-05 hover:text-oxlyc-accent"
                          title={t('library.revealSceneFolder')}
                        ><IconFolderShare size={14} /></button>
                        <button
                          type="button"
                          disabled={browsedCanvases.length <= 1}
                          onClick={(event) => { event.stopPropagation(); void deleteScene(canvas) }}
                          className={cn(
                            'grid size-7 place-items-center rounded-oxlyc-sm border-0 bg-transparent',
                            browsedCanvases.length > 1 ? 'text-workbench-danger hover:bg-workbench-danger-soft' : 'cursor-not-allowed text-oxlyc-ink-20',
                          )}
                          title={browsedCanvases.length > 1 ? t('library.deleteSceneCanvas') : t('library.keepOneSceneCanvas')}
                        ><IconTrash size={14} /></button>
                      </div>
                    </div>
                  </div>
                  )
                })}
              </div>
            ) : (
              <DesignEmptyState density="inline" title={t('library.noSceneCanvases')} />
            )}
          </section>
        ) : (
        <>
        {/* 进来直接落项目库：空库与有项目走同一套布局（新建空白/打开文件夹 + 最近项目，空库显空态）。
            产品理念交给开屏动画 + 顶栏「上手」引导，不再来一整屏介绍页。 */}
          {/* ── 主入口：动作卡片（O2 拍板，尺寸/形态/位置三重区隔） ── */}
          <section className="library-start-actions" aria-label={t('library.startProject')}>
            <ActionCard
              className="library-start-card library-start-card--primary"
              variant="primary"
              icon={<IconPlus size={23} stroke={1.6} />}
              title={t('library.newBlankProject')}
              description={t('library.newBlankProjectDescription')}
              onClick={() => onNewProject()}
              actionLabel={t('library.newProjectAction')}
              decoration={<LibrarySlate />}
            />
            {onOpenFolder ? (
              <ActionCard
                className="library-start-card library-start-card--folder"
                icon={<IconFolderOpen size={23} stroke={1.5} />}
                title={t('library.openFolder')}
                description={t('library.openFolderDescription')}
                onClick={onOpenFolder}
                actionLabel={t('library.openFolderAction')}
              />
            ) : null}
            {onOpenArchive && <OpenProjectArchiveCard onOpen={onOpenArchive} />}
          </section>

          {/* ── 缺文本模型 → 状态条升权（模型接入的唯一入口形态） ── */}
          {textModelMissing && onOpenModelCatalog ? (
            <section
              className={cn(
                'shrink-0 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-3',
                'border border-oxlyc-line rounded-oxlyc bg-oxlyc-paper shadow-oxlyc-sm',
              )}
              aria-label={t('library.modelStatus')}
              data-model-banner="true"
            >
              <div>
                <div className="text-body-sm font-semibold text-oxlyc-ink">{t('library.textModelMissing')}</div>
                <div className="mt-0.5 text-caption text-oxlyc-ink-60">
                  {t('library.textModelMissingHint')}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenModelCatalog}
                className={cn(
                  'inline-flex items-center h-8 px-4 rounded-pill border-0 cursor-pointer font-inherit',
                  'bg-oxlyc-ink text-oxlyc-paper text-body-sm font-medium transition-colors hover:bg-oxlyc-accent',
                )}
              >
                {t('library.connectTextModel')}
              </button>
            </section>
          ) : null}

          {/* ── 最近项目：标题 + 来源筛选（名词，与动作动词区隔）｜搜索同行 ── */}
          <div className="library-toolbar">
            <div className="library-recent-heading">
              <h2>{t('library.recentProjects')}<span className="library-project-count">{projects.length}</span></h2>
            </div>
            <div className="library-source-filter" role="group" aria-label={t('library.sourceFilter')}>
              {sourceOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={sourceFilter === option.id}
                  onClick={() => setSourceFilter(option.id)}
                  className="border-0 bg-transparent font-medium font-inherit cursor-pointer transition-colors duration-150"
                >
                  {option.label}<span className="library-filter-count">{option.count}</span>
                </button>
              ))}
            </div>
            <DesignSearchInput
              size="md"
              className="library-search"
              placeholder={t('library.searchPlaceholder')}
              value={query}
              onChange={setQuery}
            />
          </div>

          {filteredProjects.length === 0 ? (
            // 审计 A10：库非空但「搜索 × 来源 tab」过滤后为空——给空态与出路（统一空态组件）。
            <DesignEmptyState
              className="library-empty-state"
              density="inline"
              title={
                normalizedQuery
                  ? t('library.noMatchNamed', { query: query.trim() })
                  : projects.length === 0 ? t('library.noProjects') : t('library.noProjectsInCategory')
              }
              description={projects.length === 0 && !normalizedQuery ? t('library.noProjectsDescription') : undefined}
              action={
                normalizedQuery ? (
                  <button
                    type="button"
                    className="inline-flex h-7 items-center px-3 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper text-caption text-oxlyc-ink-80 cursor-pointer hover:bg-oxlyc-ink-05"
                    onClick={() => setQuery('')}
                  >
                    {t('library.clearSearch')}
                  </button>
                ) : undefined
              }
            />
          ) : null}
          <div className="library-project-grid">
            {filteredProjects.map((project) => {
              const urls = project.thumbnailUrls || (project.thumbnail ? [project.thumbnail] : [])
              return (
                <div
                  key={project.id}
                  data-project-card="true"
                  className={cn(
                    'studio-card library-project-card group overflow-hidden text-left',
                    'transition-[box-shadow,border-color] duration-150',
                    project.missing
                      ? 'opacity-50 cursor-not-allowed'
                      : 'cursor-pointer hover:shadow-oxlyc-sm hover:border-oxlyc-ink-40 active:shadow-none',
                  )}
                  role={project.missing ? undefined : 'button'}
                  tabIndex={project.missing ? undefined : 0}
                  onClick={project.missing ? undefined : () => openProjectEntry(project.id)}
                  onKeyDown={project.missing ? undefined : (e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      openProjectEntry(project.id)
                    }
                  }}
                >
                  <div
                    className="library-project-cover aspect-video relative overflow-hidden bg-oxlyc-ink-05"
                  >
                    <ThumbnailMosaic urls={urls} videoUrl={project.coverVideoUrl} coverKey={project.id} thumbStyle={project.thumbStyle} />
                    <span className="library-project-source">{project.source === 'folder' ? <IconFolderOpen size={12} stroke={1.6} /> : <IconMovie size={12} stroke={1.6} />}{t(project.source === 'folder' ? 'library.folders' : 'library.local')}</span>
                    <div
                      className={cn(
                        'library-project-overlay absolute inset-0 bg-oxlyc-scrim opacity-0 transition-opacity duration-150',
                        'flex items-center justify-center z-[2]',
                        project.missing ? 'opacity-100' : 'group-hover:opacity-100 group-focus-within:opacity-100',
                      )}
                    >
                      <button
                        className={cn(
                          'absolute top-[9px] right-[9px] size-8 rounded-oxlyc-sm border-none',
                          'bg-workbench-danger-soft text-workbench-danger grid place-items-center cursor-pointer',
                          'transition-[background,color] duration-150',
                          'hover:bg-workbench-danger hover:text-oxlyc-paper',
                        )}
                        type="button"
                        aria-label={t('library.deleteNamedProject', { name: project.name })}
                        title={t('library.deleteProject')}
                        onClick={(e) => {
                          e.stopPropagation()
                          onDeleteProject(project)
                        }}
                      >
                        <IconTrash size={14} stroke={1.8} />
                      </button>
                      {project.missing ? (
                        <span className="library-project-unavailable h-8 px-3 rounded-oxlyc-sm text-caption font-medium flex items-center">
                          {t('library.folderUnavailable')}
                        </span>
                      ) : (
                        <button
                          className={cn(
                            'inline-flex items-center gap-1.5 h-8 px-3 rounded-oxlyc-sm border-none',
                            'bg-oxlyc-paper/90 text-oxlyc-ink font-inherit text-caption font-medium cursor-pointer',
                            'transition-colors duration-150 hover:bg-oxlyc-paper',
                          )}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            openProjectEntry(project.id)
                          }}
                        >
                          {t('library.continueCreating')}
                          <IconArrowRight size={15} stroke={1.7} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="library-project-info grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                    <div className="library-project-text">
                      <ProjectNameField library projectId={project.id} name={project.name}
                        onRename={onRenameProject && !project.missing ? name => onRenameProject(project.id, name) : undefined} />
                      <div className="text-micro text-oxlyc-ink-40">{formatUpdatedAt(project.updatedAt)}</div>
                    </div>
                    <div className="flex items-center gap-1">
                    {beforeExport && <ProjectArchiveButton project={project} onChoose={setArchiveProject} />}
                    {onRevealProjectFolder && project.rootPath ? (
                      <button
                        type="button"
                        aria-label={t('library.openProjectFolder', { name: project.name })}
                        title={t('library.revealProjectFolderTitle')}
                        onClick={(e) => {
                          e.stopPropagation()
                          onRevealProjectFolder(project.id)
                        }}
                        className={cn(
                          'shrink-0 size-8 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper',
                          'grid place-items-center text-oxlyc-ink-60 cursor-pointer',
                          // 低频动作 hover/聚焦才显，不在每张卡常驻一颗带框按钮
                          'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
                          'transition-[background,border-color,color,opacity] duration-150',
                          'hover:bg-oxlyc-ink-05 hover:border-oxlyc-ink-20 hover:text-oxlyc-accent',
                        )}
                      >
                        <IconFolderShare size={15} stroke={1.6} aria-hidden="true" />
                      </button>
                    ) : null}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </>
        )}
        </div>
      </main>
      {archiveProject && beforeExport && <ProjectArchiveDialog key={archiveProject.id}
        project={archiveProject} beforeExport={beforeExport} onClose={() => setArchiveProject(null)} />}
    </div>
  )
}
