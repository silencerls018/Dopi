import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { ToolbarButton, ToolbarIconButton } from './NodeFloatingToolbar'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { cancelNodeVideoAudioSplit, chooseNodeSplitTrack, startNodeVideoAudioSplit, useVideoAudioSplitStore } from './useVideoAudioSplit'
import './videoAudioSplit.css'

export default function NodeVideoAudioSplitAction({ node, disabled }: { node: GenerationCanvasNode; disabled?: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const job = useVideoAudioSplitStore(state => state.jobs.find(item => item.projectId === projectId && item.canvasId === canvasId
    && item.sourceNodeId === node.id && item.sourceResultId === node.result?.id && ['running', 'choosing', 'success'].includes(item.state)))
  const [open, setOpen] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)
  const choosing = job?.state === 'choosing'
  const busy = Boolean(job || submitting)
  const buttonRef = React.useRef<HTMLDivElement>(null)
  const dialogRef = React.useRef<HTMLElement>(null)
  React.useEffect(() => { if (choosing) setOpen(true) }, [choosing])
  React.useEffect(() => {
    if (!open || !choosing) return
    dialogRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setOpen(false); buttonRef.current?.querySelector('button')?.focus() }
      if (event.key === 'Tab') {
        const buttons = [...(dialogRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])]
        if (!buttons.length) return
        if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1)?.focus() }
        else if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0]?.focus() }
      }
    }
    document.addEventListener('keydown', keydown, true)
    return () => document.removeEventListener('keydown', keydown, true)
  }, [open, choosing])
  const start = async () => {
    if (choosing) { setOpen(true); return }
    setSubmitting(true)
    try { await startNodeVideoAudioSplit(node) } finally { setSubmitting(false) }
  }
  return <>
    <div ref={buttonRef} className="video-split-actions">
      <ToolbarButton icon={<DotMatrixIcon name="media-audio" size={16} />} label={t(`generationCommon.videoSplit.${choosing ? 'choose' : busy ? 'working' : 'title'}`)}
        title={t('generationCommon.videoSplit.hint')} ariaBusy={busy && !choosing} disabled={disabled || (busy && !choosing)} onClick={() => void start()} />
      {job && job.state !== 'success' ? <ToolbarIconButton icon={<DotMatrixIcon name="close" size={14} />} title={t('generationCommon.videoSplit.cancel')}
        ariaLabel={t('generationCommon.videoSplit.cancel')} onClick={() => void cancelNodeVideoAudioSplit(job)} /> : null}
    </div>
    {open && choosing && job ? createPortal(<div className="video-split-backdrop" onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
      <section ref={dialogRef} className="video-split-panel" role="dialog" aria-modal="true" aria-label={t('generationCommon.videoSplit.choose')}>
        <header><strong>{t('generationCommon.videoSplit.choose')}</strong><button type="button" aria-label={t('generationCommon.videoSplit.close')} onClick={() => setOpen(false)}>×</button></header>
        <p>{t('generationCommon.videoSplit.trackHint')}</p>
        <div className="video-split-tracks">{job.tracks?.map((track, index) => <button type="button" key={track.index} disabled={submitting} onClick={async () => {
          setSubmitting(true)
          try { await chooseNodeSplitTrack(job, track.index); setOpen(false) } finally { setSubmitting(false) }
        }}>
          <strong>{t('generationCommon.videoSplit.track', { number: index + 1 })}</strong>
          <span>{[track.title, track.language, track.codec.toUpperCase(), track.channels ? t('generationCommon.videoSplit.channels', { count: track.channels }) : ''].filter(Boolean).join(' · ')}</span>
        </button>)}</div>
        <button type="button" disabled={submitting} onClick={() => { void cancelNodeVideoAudioSplit(job); setOpen(false) }}>{t('generationCommon.videoSplit.cancel')}</button>
      </section>
    </div>, document.body) : null}
  </>
}
