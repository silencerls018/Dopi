import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowRight, IconFolderOpen, IconFolderShare, IconMovie, IconTrash } from '@tabler/icons-react'
import i18n, { getAppLocale } from '../../i18n'
import { OxlycImage } from '../../design/media'
import { ProjectNameField } from '../project/ProjectNameField'
import { ProjectArchiveButton } from './ProjectArchiveActions'
import type { LocalProjectSummary } from './localProjectStore'

export type ProjectCardActions = {
  onDeleteProject: (project: LocalProjectSummary) => void
  onRenameProject?: (projectId: string, name: string) => void | Promise<void>
  onRevealProjectFolder?: (projectId: string) => void
}

type Props = ProjectCardActions & {
  project: LocalProjectSummary
  initiallyVisible: boolean
  onOpenProject: (projectId: string) => void
  onArchive?: (project: LocalProjectSummary) => void
}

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

// The poster is an ephemeral view, never an asset in the project.
const silhouettes = [
  'M0 94 Q53 64 120 92 T247 82 T320 70 V180 H0Z',
  'M0 65 L70 86 119 74 193 114 285 66 320 76 V180 H0Z',
  'M0 66 C85 76 115 125 186 100 C238 82 270 105 320 76 V180 H0Z',
  'M0 112 L30 102 81 79 126 88 164 94 233 58 320 103 V180 H0Z',
]
const shorelines = [
  'M0 135 C99 123 154 161 320 94 V180 H0Z',
  'M0 117 Q78 113 148 136 T320 124 V180 H0Z',
  'M0 94 Q143 148 198 132 T320 142 V180 H0Z',
  'M0 146 L91 129 200 141 260 131 320 98 V180 H0Z',
]

function ProjectPoster({ project }: Pick<Props, 'project'>) {
  if (project.thumbStyle) return <div className="library-cover-placeholder" aria-hidden style={{ background: project.thumbStyle }} />
  let seed = 2166136261
  for (const char of project.id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0
  return (
    <svg className="library-cover-placeholder" data-cover-tone={seed % 6} aria-hidden focusable="false"
      viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">
      <circle cx={76 + seed % 178} cy={50 + (seed >>> 7) % 32} r={13 + seed % 13} fill="var(--oxlyc-media-ink)" opacity=".78" />
      <path d={silhouettes[(seed >>> 3) % 4]} fill="currentColor" opacity=".44" />
      <path d={shorelines[(seed >>> 1) % 4]} fill="currentColor" />
    </svg>
  )
}

/** A video-only project needs a real first frame. Dropping the source on unmount releases the decoder. */
function VideoPoster({ url, project }: { url: string; project: LocalProjectSummary }) {
  const [failed, setFailed] = React.useState(false)
  const ref = React.useRef<HTMLVideoElement>(null)
  React.useEffect(() => {
    const video = ref.current
    if (failed || !video) return
    video.src = url + '#t=0.1'
    return () => {
      video.removeAttribute('src')
      video.load()
    }
  }, [url, failed])
  if (failed) return <ProjectPoster project={project} />
  return <video ref={ref} muted playsInline preload="metadata" disablePictureInPicture
    tabIndex={-1} aria-hidden onError={() => setFailed(true)} />
}

// One observer per open library. Keep card geometry, names and keyboard entry points in the
// document. Never recycle a focused rename field as the user scrolls.
const observers = new WeakMap<Element, IntersectionObserver>()
const visibility = new WeakMap<Element, (near: boolean) => void>()

function observeCard(card: Element, notify: (near: boolean) => void) {
  const root = card.closest('.oxlyc-library-page__main')
  if (!root || typeof IntersectionObserver === 'undefined') {
    notify(true)
    return
  }
  let observer = observers.get(root)
  if (!observer) {
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) visibility.get(entry.target)?.(entry.isIntersecting)
    }, { root, rootMargin: '260px 0px' })
    observers.set(root, observer)
  }
  visibility.set(card, notify)
  observer.observe(card)
  return () => {
    observer.unobserve(card)
    visibility.delete(card)
  }
}

function ProjectCardContents({ project, onDeleteProject, onRenameProject, onRevealProjectFolder, onArchive }: Props) {
  const { t } = useTranslation()
  const cover = project.thumbnailUrls?.[0] || project.thumbnail
  const folder = project.source === 'folder'
  return <>
    <div className="library-project-cover aspect-video">
      {cover ? <OxlycImage src={cover} alt="" />
        : project.coverVideoUrl ? <VideoPoster key={project.coverVideoUrl} url={project.coverVideoUrl} project={project} />
        : <ProjectPoster project={project} />}
      <span className="library-project-source">
        {folder ? <IconFolderOpen size={13} stroke={1.6} /> : <IconMovie size={13} stroke={1.6} />}
        {t(folder ? 'library.folders' : 'library.local')}
      </span>
      <div className="library-project-overlay">
        <button type="button" className="library-project-remove"
          aria-label={t('library.deleteNamedProject', { name: project.name })}
          title={t('library.deleteProject')}
          onClick={event => { event.stopPropagation(); onDeleteProject(project) }}>
          <IconTrash size={15} stroke={1.7} />
        </button>
        {project.missing ? <span className="library-project-unavailable">{t('library.folderUnavailable')}</span>
          : <span aria-hidden className="library-project-continue">
            {t('library.continueCreating')}<IconArrowRight size={15} stroke={1.7} />
          </span>}
      </div>
    </div>
    <div className="library-project-info">
      <div className="library-project-text">
        <ProjectNameField library projectId={project.id} name={project.name}
          onRename={onRenameProject && !project.missing ? name => onRenameProject(project.id, name) : undefined} />
        <div className="library-project-time">{formatUpdatedAt(project.updatedAt)}</div>
      </div>
      {onRevealProjectFolder && project.rootPath && (
        <button type="button" className="library-project-reveal"
          aria-label={t('library.openProjectFolder', { name: project.name })}
          title={t('library.revealFolder')}
          onClick={event => { event.stopPropagation(); onRevealProjectFolder(project.id) }}>
          <IconFolderShare size={16} stroke={1.6} aria-hidden />
        </button>
      )}
      {onArchive && <ProjectArchiveButton project={project} onChoose={onArchive} />}
    </div>
  </>
}

export const ProjectLibraryCard = React.memo(function ProjectLibraryCard(props: Props) {
  const { project, onOpenProject } = props
  const ref = React.useRef<HTMLDivElement>(null)
  const [near, setNear] = React.useState(props.initiallyVisible)
  const [focused, setFocused] = React.useState(false)
  React.useEffect(() => {
    if (ref.current) return observeCard(ref.current, setNear)
  }, [])
  const open = () => onOpenProject(project.id)
  return (
    <div ref={ref} data-project-card="true" className="library-project-card studio-card"
      data-missing={project.missing || undefined}
      role={project.missing ? undefined : 'button'} tabIndex={project.missing ? undefined : 0}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
      onClick={project.missing ? undefined : open}
      onKeyDown={project.missing ? undefined : event => {
        if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          open()
        }
      }}
    >
      {near || focused || project.missing ? <ProjectCardContents {...props} /> : (
        <>
          <div className="library-project-cover aspect-video" />
          <div className="library-project-info"><span className="truncate">{project.name}</span></div>
        </>
      )}
    </div>
  )
})
