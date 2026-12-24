import React from 'react'
import { IconAlertTriangle, IconCircleCheck, IconClock, IconFolder } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useGenerationQueueStore } from './generationCanvas/runner/generationQueueStore'
import { useProjectSaveStatus } from './project/projectSaveStatus'
import './windowCloseDialog.css'

export type CloseProject = { id: string; name: string }
const key = 'studio.closeWindow.'

function FilmCrane() {
  return <div className="window-close__art" aria-hidden="true">
    <svg viewBox="0 0 240 121" fill="none" stroke="currentColor">
      <path d="M9 54C48 58 90 24 58 30S47 82 117 71" strokeDasharray="1 4" strokeLinecap="round" opacity=".65" />
      <path d="M62 97C160 100 174 23 206 -9" strokeWidth=".65" opacity=".24" />
      <g fill="currentColor" stroke="none">
        <path d="M78 18q0 5-5 5 5 0 5 5 0-5 5-5-5 0-5-5M191 62q0 4-4 4 4 0 4 4 0-4 4-4-4 0-4-4M39 62q0 3-3 3 3 0 3 3 0-3 3-3-3 0-3-3" />
        <circle cx="106" cy="12" r="1.2" /><circle cx="64" cy="32" r="1" />
        <circle cx="177" cy="83" r="1.4" /><circle cx="202" cy="51" r=".9" />
      </g>
    </svg>
    <img src="./brand/film-crane.webp" alt="" draggable={false} />
  </div>
}

export function WindowCloseDetails({ project, breakdown }: { project: CloseProject | null; breakdown: boolean }) {
  const { t } = useTranslation()
  const phase = useProjectSaveStatus(state => state.projectId === project?.id ? state.phase : 'waiting')
  // Count the scheduler entries once, never add node history or duplicate desktop activity.
  const [running, queued] = useGenerationQueueStore(useShallow(({ entries, batches }) => {
    let active = 0, waiting = 0
    for (const row of entries) {
      const owner = batches[row.batchId]?.owner
      if (owner && project && owner.projectId !== project.id) continue
      if (row.state === 'running') active++
      if (row.state === 'queued') waiting++
    }
    return [active, waiting] as const
  }))
  const failed = !!project && phase === 'error'
  const status = phase === 'saved' ? t(key + 'saved') : failed ? t(key + 'failed') : t('projectSaveStatus.' + phase)
  const StatusIcon = phase === 'saved' ? IconCircleCheck : failed ? IconAlertTriangle : IconClock
  const tasks = [
    breakdown && t(key + 'draft'),
    running > 0 && t(key + 'running', { count: running }),
    queued > 0 && t(key + 'queued', { count: queued }),
  ].filter(Boolean)
  return <>
    <FilmCrane />
    <div className="window-close__details" aria-live="polite">
      <div className="window-close__project">
        <span className="window-close__name">
          <IconFolder size={16} stroke={1.7} aria-hidden="true" />
          <bdi title={project?.name}>{project ? project.name : t(key + 'library')}</bdi>
        </span>
        {project && <span className="window-close__status" data-phase={phase}>
          <StatusIcon size={15} stroke={1.8} aria-hidden="true" />{status}
        </span>}
      </div>
      {tasks.length > 0 && <div className="window-close__tasks">
        <IconClock size={16} aria-hidden="true" /><span>{tasks.join(' · ')}</span>
      </div>}
      <p>{t(breakdown ? 'studio.closeDuringBreakdown' : 'studio.closeMessage')}</p>
      {failed && <p className="window-close__failure">{t(key + 'retry')}</p>}
    </div>
  </>
}
