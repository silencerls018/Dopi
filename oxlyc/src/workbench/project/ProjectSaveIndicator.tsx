import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../design/tooltip'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import { isWorkbenchProjectPersistenceReady, persistActiveWorkbenchProjectNow } from './workbenchProjectSession'
import { savedTimeLabel, useProjectSaveStatus } from './projectSaveStatus'
import './projectSaveIndicator.css'

export function ProjectSaveIndicator({ projectId }: { projectId: string }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const status = useProjectSaveStatus(useShallow(({ projectId, phase, lastSavedAt, error }) => ({ projectId, phase, lastSavedAt, error })))
  const [now, setNow] = useState(Date.now)
  const [retrying, setRetrying] = useState(false)
  const current = status.projectId === projectId
  const phase = current ? status.phase : 'waiting'
  const savedAt = current ? status.lastSavedAt : null
  useEffect(() => {
    if (phase !== 'saved' || !savedAt) return
    setNow(Date.now())
    // Only this small indicator updates; the canvas does not subscribe to this clock.
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [phase, savedAt])
  const relative = savedAt ? savedTimeLabel(savedAt, now) : null
  const label = phase === 'saved' && relative
    ? t(`projectSaveStatus.${relative.key}`, { count: relative.count })
    : t(`projectSaveStatus.${phase}`)
  const busy = phase === 'saving' || retrying
  const error = phase === 'error'
  const exactTime = savedAt ? new Date(savedAt).toLocaleString(i18n.resolvedLanguage || i18n.language) : ''
  const save = async () => {
    if (busy || !isWorkbenchProjectPersistenceReady(projectId)) return
    setRetrying(true)
    try { await persistActiveWorkbenchProjectNow() }
    catch { /* The persistence receipt keeps the error visible in the indicator. */ }
    finally { setRetrying(false) }
  }
  return <TooltipProvider delayDuration={350}>
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="project-save-indicator app-no-drag" data-project-save-state={phase}
          aria-label={`${label} · ${t(error ? 'projectSaveStatus.retry' : 'projectSaveStatus.saveNow')}`}
          aria-disabled={busy} aria-busy={busy} onClick={() => { void save() }}>
          <DotMatrixIcon name={error ? 'task-alert' : phase === 'saved' ? 'check' : 'clock'} size={17} />
          <span className="project-save-indicator__label" aria-hidden="true">{label}</span>
          {/* Announce failures once; do not announce a new relative time every second. */}
          <span className="sr-only" role="status" aria-live="polite">{error ? t('projectSaveStatus.error') : ''}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="project-save-indicator__tooltip">
        <div>{savedAt ? t('projectSaveStatus.lastSaved', { time: exactTime }) : t('projectSaveStatus.neverSaved')}</div>
        <div>{t(error ? 'projectSaveStatus.failureHint' : 'projectSaveStatus.hint')}</div>
        {error && status.error ? <div className="project-save-indicator__detail">{status.error}</div> : null}
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
}
