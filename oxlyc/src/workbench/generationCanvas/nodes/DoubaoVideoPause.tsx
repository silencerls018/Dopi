import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconCheck, IconDownload, IconMessageCircle, IconRefresh } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../design'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { confirmDoubaoVideo, reviewDoubaoVideo } from '../runner/recoverTaskActions'
import { importDoubaoVideo } from './importDoubaoVideo'
import './doubaoVideoPause.css'

type Review = Awaited<ReturnType<typeof reviewDoubaoVideo>>

// NodeRecoverableReport keys this view by node, run, task and pause reason.
// Keep the one-use review in memory only. Mounting or querying can never send it.
export function DoubaoVideoPause({ node, taskId, pause, pending, onRecover, onDismiss }: {
  node: GenerationCanvasNode
  taskId?: string
  pause: 'parameters' | 'continued' | 'confirmation' | 'sent' | 'uncertain'
  pending: boolean
  onRecover?: React.MouseEventHandler
  onDismiss?: React.MouseEventHandler
}) {
  const { t, i18n } = useTranslation()
  const [review, setReview] = React.useState<Review | null>()
  const [send, setSend] = React.useState<'idle' | 'sending' | 'uncertain'>('idle')
  const sendStarted = React.useRef(false)
  const [importing, setImporting] = React.useState(false)
  const busy = pending || importing || send === 'sending'
  const state = send === 'uncertain' ? send : pause
  const parameters = state === 'parameters'
  const importable = state === 'continued' || state === 'sent' || state === 'uncertain'
  const title = parameters ? t('generationCommon.recoverable.doubaoParametersTitle')
    : state === 'sent' ? t('generationCommon.recoverable.doubaoSentTitle')
    : state === 'uncertain' ? t('generationCommon.recoverable.doubaoUncertainTitle')
    : state === 'continued' ? t('generationCommon.recoverable.doubaoContinuedTitle') : t('generationCommon.recoverable.doubaoConfirmationTitle')
  const help = parameters ? (review === null || !taskId ? t('generationCommon.recoverable.doubaoReviewFailed') : t('generationCommon.recoverable.doubaoReviewing'))
    : state === 'sent' ? t('generationCommon.recoverable.doubaoSentHelp')
    : state === 'uncertain' ? t('generationCommon.recoverable.doubaoUncertainHelp')
    : state === 'continued' ? t('generationCommon.recoverable.doubaoContinuedHelp') : t('generationCommon.recoverable.doubaoConfirmationDescription')
  const run = node.runs?.[0]
  // Older snapshots can reconstruct a run from the last poll. Do not label
  // that timestamp as the original request time.
  const started = run && !run.id.startsWith('recovered-') && run.startedAt > 0 && new Date(run.startedAt)
  const time = started && Number.isFinite(started.getTime()) && started.toLocaleString(i18n.language, {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  React.useEffect(() => {
    if (pause !== 'parameters' || !taskId) return
    let active = true
    void reviewDoubaoVideo(node.id).then(value => {
      if (active) setReview(value.taskId === taskId && value.token && value.text.trim() ? value : null)
    }).catch(() => { if (active) setReview(null) })
    return () => { active = false }
  }, [node.id, pause, taskId])

  async function confirm(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
    if (!event.isTrusted || busy || sendStarted.current || !parameters || !review || review.taskId !== taskId) return
    sendStarted.current = true
    setSend('sending')
    try {
      await confirmDoubaoVideo(node.id, review)
      // Only the host's acknowledged receipt can change the pause to 'sent'.
      // If the view survived unchanged, its old review must not be reused.
      setReview(null)
      setSend('idle')
    } catch {
      // A connection failure cannot prove the reply was never received.
      setSend('uncertain')
    }
  }
  async function importVideo() {
    if (busy) return
    setImporting(true)
    try { await importDoubaoVideo(node) } finally { setImporting(false) }
  }

  return (
    <div role="status" aria-label={title}
      className="doubao-video-pause absolute inset-0 z-10 flex min-w-0 flex-col items-center justify-center overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper px-3 py-2 text-center text-caption text-oxlyc-ink"
      onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
      <div className="doubao-video-pause__header flex shrink-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 px-5">
        <IconMessageCircle size={24} stroke={1.8} className="shrink-0 rounded-full bg-oxlyc-accent-soft p-1 text-oxlyc-accent" />
        <strong className="text-body leading-snug">{title}</strong>
        {time && <span className="whitespace-nowrap tabular-nums text-oxlyc-ink-60">{t('generationCommon.recoverable.doubaoRequestTime', { time })}</span>}
      </div>
      <div className="doubao-video-pause__details min-h-0 w-full max-w-sm overflow-y-auto overscroll-contain"
        tabIndex={parameters && review ? 0 : undefined}
        onWheel={event => { if (event.currentTarget.scrollHeight > event.currentTarget.clientHeight) event.stopPropagation() }}>
        {parameters && review
          ? <p className="doubao-video-pause__preview cursor-text select-text whitespace-pre-wrap text-left leading-relaxed">{review.text}</p>
          : <p className="mx-auto max-w-xs cursor-text select-text whitespace-pre-line text-balance leading-relaxed text-oxlyc-ink-60">{help}</p>}
      </div>
      {parameters && review && <span className="shrink-0 text-oxlyc-ink-60">{t('generationCommon.recoverable.doubaoParametersHelp')}</span>}
      <div className="doubao-video-pause__actions flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1">
        {parameters && review !== null && taskId && <WorkbenchButton size="sm" variant="primary" loading={send === 'sending'} disabled={busy || !review} onClick={confirm}
          className="rounded-oxlyc-sm px-2">
          {send === 'sending' ? t('generationCommon.recoverable.doubaoSending') : <><IconCheck />{t('generationCommon.recoverable.doubaoConfirmVideo')}</>}
        </WorkbenchButton>}
        {importable && <WorkbenchButton size="sm" loading={importing} disabled={busy} onClick={importVideo}
          className="rounded-oxlyc-sm border-0 bg-oxlyc-ink px-2 text-oxlyc-paper hover:bg-oxlyc-accent">
          {!importing && <IconDownload />}{t('generationCommon.recoverable.doubaoImport')}
        </WorkbenchButton>}
        {onRecover && <WorkbenchButton size="sm" loading={pending} disabled={busy} onClick={onRecover}
          title={t('generationCommon.recoverable.doubaoCheckHint')} className="rounded-oxlyc-sm border-oxlyc-line bg-oxlyc-ink-05 px-2 text-oxlyc-ink hover:bg-oxlyc-accent-soft">
          {!pending && <IconRefresh />}{pending ? t('generationCommon.recoverable.recovering')
            : parameters || state === 'sent' || state === 'uncertain' ? t('generationCommon.recoverable.doubaoCheckVideo')
            : state === 'continued' ? t('generationCommon.recoverable.doubaoQuery') : t('generationCommon.recoverable.doubaoSync')}
        </WorkbenchButton>}
        {onDismiss && <button type="button" disabled={busy} onClick={onDismiss}
          title={t('generationCommon.recoverable.doubaoDismissHint')}
          className="whitespace-nowrap text-oxlyc-ink-60 hover:text-oxlyc-ink">{t('generationCommon.recoverable.doubaoDismiss')}</button>}
      </div>
    </div>
  )
}
