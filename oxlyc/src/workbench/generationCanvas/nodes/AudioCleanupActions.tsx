import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cleanupSteps, stemSteps, type AudioAction } from '../../../../electron/shared/audioCleanup'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { ToolbarButton } from './NodeFloatingToolbar'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { AudioStemMenu } from './AudioStemMenu'
import './audioCleanup.css'
import { appliedAudioSteps, cancelNodeVideoAudioSplit, startNodeVideoAudioSplit, useVideoAudioSplitStore } from './useVideoAudioSplit'

export default function AudioCleanupActions({ node }: { node: GenerationCanvasNode }) {
  const { t } = useTranslation()
  const [submitting, setSubmitting] = useState(false)
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const applied = appliedAudioSteps(node)
  const stem = stemSteps.find(step => applied.includes(step))
  const origin = node.result?.provenance?.params
  const original = useGenerationCanvasStore(state => applied.length ? state.nodes.find(candidate =>
    candidate.id === origin?.audioRootId && candidate.result?.id === origin?.audioRootResultId)?.id : undefined)
  const job = useVideoAudioSplitStore(state => state.jobs.find(item => item.cleanup && item.projectId === projectId
    && item.canvasId === canvasId && item.sourceNodeId === node.id && item.sourceResultId === node.result?.id
    && item.sourceUrl === node.result?.url && (item.state === 'running' || item.state === 'success')))
  if (job) {
    const progress = job.progress
    const phase = job.state === 'success' ? 'saving' : progress?.phase ?? 'queued'
    const label = t(`assetLibrary.cleanup.${phase}`, { percent: progress?.percent ?? 0,
      step: progress?.step ? t(`assetLibrary.cleanup.${progress.step}`) : '' })
    return <>
      <span role="status" className="inline-flex items-center gap-1.5 px-3 text-body-sm text-oxlyc-ink-80">
        <DotMatrixIcon name={phase === 'download' ? 'download' : 'clock'} />{label}
      </span>
      {job.state === 'running' && <ToolbarButton icon={<DotMatrixIcon name="close" />} label={t('assetLibrary.cleanup.cancel')}
        onClick={() => void cancelNodeVideoAudioSplit(job)} />}
    </>
  }
  const start = async (action: AudioAction) => {
    if (submitting) return
    setSubmitting(true)
    try { await startNodeVideoAudioSplit(node, action) }
    finally { setSubmitting(false) }
  }
  return <>
    {!stem && !applied.includes('music') && !applied.includes('noise') &&
      <button type="button" className="node-toolbar__button audio-clean" disabled={submitting}
        onClick={() => void start('voice')} title={t('assetLibrary.cleanup.voiceHint')} aria-label={t('assetLibrary.cleanup.voice')}>
        <DotMatrixIcon name="generation" size={17} />
        <span><strong>{t('assetLibrary.cleanup.voice')}</strong><small>{t('assetLibrary.cleanup.voiceDetail')}</small></span>
      </button>}
    {stem ? <ToolbarButton disabled icon={<DotMatrixIcon name="check" size={16} />} label={t(`assetLibrary.cleanup.${stem}`)} />
      : cleanupSteps.map(step => {
        const done = applied.includes(step)
        const label = t(`assetLibrary.cleanup.${step}${done ? 'Done' : ''}`)
        return <ToolbarButton key={step} icon={<DotMatrixIcon size={16} name={done ? 'check' : step === 'noise' ? 'media-audio' : step} />}
          label={label} title={done ? label : t(`assetLibrary.cleanup.${step}Hint`)}
          disabled={done || submitting} onClick={() => void start(step)} />
      })}
    {!applied.length && <AudioStemMenu disabled={submitting} start={start} />}
    {original && <ToolbarButton icon={<DotMatrixIcon name="workflow" size={16} />}
      label={t('assetLibrary.cleanup.original')} onClick={() => window.dispatchEvent(
        new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: original } }))} />}
  </>
}
