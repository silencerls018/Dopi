import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconFolderOpen, IconPlus } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { ActionCard, DesignEmptyState, DesignSearchInput } from '../../design'
import { lazyWithChunkBoundary } from '../../ui/chunkBoundary'
import { ProjectLibraryHeading } from './ProjectLibraryHeading'
import { OpenProjectArchiveCard } from './ProjectArchiveActions'
import { ProjectLibraryCard, type ProjectCardActions } from './ProjectLibraryCard'
import type { ProjectSceneActions } from './ProjectScenes'
import { WindowControls } from '../../ui/app-shell/WindowControls'
import { handleWindowTitlebarDoubleClick } from '../../ui/app-shell/windowTitlebarDoubleClick'
import type { LocalProjectSummary } from './localProjectStore'
import type { ProjectTemplateId } from './projectTemplates'

const ProjectArchiveDialog = lazyWithChunkBoundary('打包项目', () =>
  import('./ProjectArchiveDialog').then(m => ({ default: m.ProjectArchiveDialog })))
const ProjectScenes = lazyWithChunkBoundary('场次画布', () =>
  import('./ProjectScenes').then(m => ({ default: m.ProjectScenes })))

type Props = ProjectSceneActions & ProjectCardActions & {
  onOpenProject: (projectId: string) => void
  onNewProject: (templateId?: ProjectTemplateId) => void
  onOpenFolder?: () => void
  onOpenArchive?: (projectId: string) => void
  beforeExport?: (projectId: string) => Promise<void>
  onOpenModelCatalog?: () => void
  onOpenSettings?: () => void
  /** null = 查询中（不渲染告警）；false 时显示缺少文本模型的状态条。 */
  hasTextModel?: boolean | null
  projects: LocalProjectSummary[]
  /** 嵌入生成区主面板时不重复渲染窗口标题栏。 */
  embedded?: boolean
  activeProjectId?: string | null
}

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
  activeProjectCanvases,
  onRenameProjectCanvas,
  onDeleteProjectCanvas,
  onRevealProjectCanvasFolder,
}: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [query, setQuery] = React.useState('')
  const [sourceFilter, setSourceFilter] = React.useState<'all' | 'native' | 'folder'>('all')
  const [browsedProjectId, setBrowsedProjectId] = React.useState('')
  const [archiveProject, setArchiveProject] = React.useState<LocalProjectSummary | null>(null)
  const normalizedQuery = query.trim().toLowerCase()
  const { filteredProjects, sourceCounts } = React.useMemo(() => {
    const filteredProjects: LocalProjectSummary[] = []
    const sourceCounts = { all: 0, folder: 0, native: 0 }
    for (const project of projects) {
      if (normalizedQuery && !project.name.toLowerCase().includes(normalizedQuery)) continue
      const source = project.source === 'folder' ? 'folder' : 'native'
      sourceCounts.all++
      sourceCounts[source]++
      if (sourceFilter === 'all' || source === sourceFilter) filteredProjects.push(project)
    }
    return { filteredProjects, sourceCounts }
  }, [projects, normalizedQuery, sourceFilter])
  const browsedProject = browsedProjectId ? projects.find(project => project.id === browsedProjectId) : null

  const openProjectEntry = React.useCallback((projectId: string) => {
    if (embedded) {
      setBrowsedProjectId(projectId)
      return
    }
    onOpenProject(projectId)
  }, [embedded, onOpenProject])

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
          <React.Suspense fallback={<div role="status">{t('common.loading')}</div>}>
            <ProjectScenes key={browsedProject.id} project={browsedProject}
              onBack={() => setBrowsedProjectId('')}
              onArchive={beforeExport ? setArchiveProject : undefined}
              activeProjectCanvases={browsedProject.id === activeProjectId ? activeProjectCanvases : undefined}
              onOpenProjectCanvas={onOpenProjectCanvas}
              onRenameProjectCanvas={onRenameProjectCanvas}
              onDeleteProjectCanvas={onDeleteProjectCanvas}
              onRevealProjectCanvasFolder={onRevealProjectCanvasFolder} />
          </React.Suspense>
        ) : (
        <>
          <section className="library-start-actions" aria-label={t('library.startProject')}>
            <ActionCard
              className="library-start-card library-start-card--primary"
              variant="primary"
              icon={<IconPlus size={23} stroke={1.6} />}
              title={t('library.newBlankProject')}
              description={t('library.newBlankProjectDescription')}
              onClick={() => onNewProject()}
            />
            {onOpenFolder ? (
              <ActionCard
                className="library-start-card library-start-card--folder"
                icon={<IconFolderOpen size={23} stroke={1.5} />}
                title={t('library.openFolder')}
                description={t('library.openFolderDescription')}
                onClick={onOpenFolder}
              />
            ) : null}
            {onOpenArchive && <OpenProjectArchiveCard onOpen={onOpenArchive} />}
          </section>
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
          {projects.length > 0 && <div className="library-toolbar">
            <div className="library-recent-heading">
              <h2>{t('library.recentProjects')}</h2>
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
          </div>}

          {filteredProjects.length === 0 ? (
            <DesignEmptyState
              className="library-empty-state"
              density="inline"
              title={
                normalizedQuery
                  ? t('library.noMatchNamed', { query: query.trim() })
                  : projects.length === 0 ? t('library.noProjects') : t('library.noProjectsInCategory')
              }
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
            {filteredProjects.map((project, index) => (
              <ProjectLibraryCard key={project.id} project={project} initiallyVisible={index < 12}
                onOpenProject={openProjectEntry}
                onArchive={beforeExport ? setArchiveProject : undefined}
                onDeleteProject={onDeleteProject}
                onRenameProject={onRenameProject}
                onRevealProjectFolder={onRevealProjectFolder} />
            ))}
          </div>
        </>
        )}
        </div>
      </main>
      {archiveProject && beforeExport && (
        <React.Suspense fallback={<div role="status">{t('common.loading')}</div>}>
          <ProjectArchiveDialog key={archiveProject.id}
            project={archiveProject} beforeExport={beforeExport} onClose={() => setArchiveProject(null)} />
        </React.Suspense>
      )}
    </div>
  )
}
