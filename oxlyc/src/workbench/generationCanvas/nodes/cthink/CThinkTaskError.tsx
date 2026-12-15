import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertTriangle, IconCheck, IconCode, IconCopy } from '@tabler/icons-react'
import { cthinkText } from './cthinkText'
import './cthinkTaskError.css'

// Older projects may have replaced the IPC channel's "simpai" token with the
// display name before saving the error. Keep the saved text intact for copying.
const interruptedPoll = /oxlyc:(?:simpai|C-Think AI):poll\b/i

function readable(message: string) {
  return cthinkText(message.replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .replace(/^\[CTHINK_UNREACHABLE\]\s*/, '')).trim()
}

type TaskErrorProps = {
  error?: string
  runId?: string
  serviceAction: 'service' | 'directory' | 'start'
  serviceBusy: boolean
  serviceMessage?: string
  onService: () => void
  onOpen: () => void
}

/** A service or polling failure must never route through the model runner. */
export function CThinkTaskError({
  error = '', runId, serviceAction, serviceBusy, serviceMessage, onService, onOpen,
}: TaskErrorProps) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = React.useState(false)
  const [copy, setCopy] = React.useState<'idle' | 'copied' | 'failed'>('idle')
  const detailsId = React.useId()
  const interrupted = Boolean(runId) || interruptedPoll.test(error)
  const heading = t(interrupted ? 'generationCommon.cthinkNotice.interrupted' : 'generationCommon.cthinkNotice.failed')
  const hint = runId ? t('generationCommon.cthinkNotice.resumeHint')
    : interrupted ? t('generationCommon.cthinkNotice.legacyHint')
      : readable(error) || t('generationCommon.cthinkNotice.failedHint')
  const diagnostic = [runId && t('generationCommon.cthinkNotice.runId', { id: runId }), error].filter(Boolean).join('\n')
  const copyLabel = t(copy === 'copied' ? 'generationCommon.error.copied' : 'generationCommon.error.copyDetails')

  React.useEffect(() => {
    if (copy !== 'copied') return
    const timer = setTimeout(() => setCopy('idle'), 1600)
    return () => clearTimeout(timer)
  }, [copy])

  async function copyDetails() {
    try {
      await navigator.clipboard.writeText(diagnostic)
      setCopy('copied')
    } catch {
      setExpanded(true)
      setCopy('failed')
    }
  }

  return <div className="cthink-task-notice">
    <div className="cthink-task-notice__layout">
      <div className="cthink-task-notice__heading">
        <IconAlertTriangle size={17} stroke={1.8} aria-hidden="true" />
        <strong role="alert">{heading}</strong>
        {diagnostic && <button type="button" aria-label={copyLabel} title={copyLabel}
          onPointerDown={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); void copyDetails() }}>
          {copy === 'copied' ? <IconCheck size={15} /> : <IconCopy size={15} />}
        </button>}
      </div>
      <div className="cthink-task-notice__body" id={detailsId} onWheel={event => event.stopPropagation()}>
        {copy === 'failed' && expanded && <p role="alert">{t('generationCommon.cthinkNotice.copyFailed')}</p>}
        {expanded ? <pre onPointerDown={event => event.stopPropagation()}>{diagnostic}</pre> : <>
          {serviceMessage && <p role="status">{readable(serviceMessage)}</p>}
          <p>{hint}</p>
        </>}
      </div>
      <div className="cthink-task-notice__actions" onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
        <button type="button" className="cthink-task-notice__open" onClick={onOpen}>
          {t('generationCommon.cthinkNotice.open')}
        </button>
        <button type="button" disabled={serviceBusy} onClick={onService}>
          {t(`generationCommon.cthinkNotice.${serviceAction}`)}
        </button>
        {diagnostic && <button type="button" aria-expanded={expanded} aria-controls={detailsId}
          aria-label={t('generationCommon.error.technicalDetails')} title={t('generationCommon.error.technicalDetails')}
          onClick={() => setExpanded(value => !value)}>
          <IconCode size={15} aria-hidden="true" />
          <span>{t('generationCommon.error.technicalDetails')}</span>
        </button>}
      </div>
    </div>
  </div>
}
