import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowLeft, IconFolderShare, IconMovie, IconPencil, IconTrash } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { DesignEmptyState, confirmDialog, promptDialog } from '../../design'
import { OxlycImage } from '../../design/media'
import { getDesktopBridge } from '../../desktop/bridge'
import { SceneCanvasLabel } from '../project/SceneCanvasLabel'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'
import { ProjectArchiveButton } from './ProjectArchiveActions'
import { CanvasGenerationIndicator } from './CanvasGenerationIndicator'
import { readLocalProjectAsync, type LocalProjectSummary } from './localProjectStore'
import { scenePreviewUrls, watchSceneFolders, type SceneFolders } from './sceneFolderPreviews'

export type ProjectSceneActions = {
  /** 嵌入项目库时，从项目详情页打开指定场次画布。 */
  onOpenProjectCanvas?: (projectId: string, canvasId: string) => void
  /** 当前项目的内存画布比自动保存更实时，详情页优先使用它。 */
  activeProjectCanvases?: ProjectGenerationCanvasEntry[]
  onRenameProjectCanvas?: (projectId: string, canvasId: string, oldName: string, newName: string) => Promise<string | null>
  onDeleteProjectCanvas?: (projectId: string, canvasId: string, name: string) => Promise<boolean>
  onRevealProjectCanvasFolder?: (projectId: string, name: string) => Promise<void>
}

type Props = ProjectSceneActions & {
  project: LocalProjectSummary
  onBack: () => void
  onArchive?: (project: LocalProjectSummary) => void
}

export function ProjectScenes({
  project: browsedProject, onBack, onArchive, activeProjectCanvases, onOpenProjectCanvas,
  onRenameProjectCanvas, onDeleteProjectCanvas, onRevealProjectCanvasFolder,
}: Props) {
  const { t } = useTranslation()
  const browsedProjectId = browsedProject.id
  const [browsedCanvases, setBrowsedCanvases] = React.useState<ProjectGenerationCanvasEntry[]>(activeProjectCanvases ?? [])
  const [loadingCanvases, setLoadingCanvases] = React.useState(!activeProjectCanvases?.length)
  const [sceneFolderImages, setSceneFolderImages] = React.useState<SceneFolders>(() => new Map())

  React.useEffect(() => {
    if (activeProjectCanvases?.length) {
      setBrowsedCanvases(activeProjectCanvases)
      setLoadingCanvases(false)
      return
    }
    let cancelled = false
    setLoadingCanvases(true)
    void readLocalProjectAsync(browsedProjectId)
      .then((record) => {
        if (cancelled) return
        if (!record) { setBrowsedCanvases([]); return }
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
  }, [browsedProjectId, activeProjectCanvases])

  React.useEffect(() => {
    const assets = getDesktopBridge()?.assets
    if (assets?.list) return watchSceneFolders(assets, browsedProjectId, setSceneFolderImages)
  }, [browsedProjectId])

  const previews = React.useMemo(() => new Map(browsedCanvases.map(canvas =>
    [canvas, scenePreviewUrls(canvas.snapshot.nodes, sceneFolderImages.get(canvas.name))],
  )), [browsedCanvases, sceneFolderImages])

  const renameScene = React.useCallback(async (canvas: ProjectGenerationCanvasEntry) => {
    if (!onRenameProjectCanvas) return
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
        const next = new Map(current)
        const images = next.get(canvas.name)
        if (images) {
          const from = `/${encodeURIComponent(canvas.name)}/`
          const to = `/${encodeURIComponent(savedName)}/`
          next.set(savedName, images.map((image) => ({
            ...image,
            url: image.url.includes(from) ? image.url.split(from).join(to) : image.url,
          })))
          next.delete(canvas.name)
        }
        return next
      })
    }
  }, [browsedProject, onRenameProjectCanvas, t])

  const deleteScene = React.useCallback(async (canvas: ProjectGenerationCanvasEntry) => {
    if (!onDeleteProjectCanvas || browsedCanvases.length <= 1) return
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
        const next = new Map(current)
        next.delete(canvas.name)
        return next
      })
    }
  }, [browsedCanvases.length, browsedProject, onDeleteProjectCanvas, t])

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-5" aria-label={t('library.sceneCanvases')}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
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
        {onArchive && <ProjectArchiveButton project={browsedProject} onChoose={onArchive} />}
      </div>

      {loadingCanvases ? (
        <div className="py-12 text-center text-body-sm text-oxlyc-ink-40">{t('common.loading')}</div>
      ) : browsedCanvases.length ? (
        <div className="library-scene-grid">
          {browsedCanvases.map((canvas) => {
            const previewUrls = previews.get(canvas) ?? []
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
  )
}
