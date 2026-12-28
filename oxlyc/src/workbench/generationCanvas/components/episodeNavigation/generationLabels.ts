import type { TFunction } from 'i18next'
import type { GenerationSummary } from './sceneGeneration'

export const kinds = ['video', 'image', 'audio'] as const
export type Phase = 'running' | 'queued' | 'done'

export function generationMark(value?: GenerationSummary): Phase | undefined {
  const phase = value?.phase
  return phase === 'running' || phase === 'queued' || phase === 'done' ? phase : undefined
}

export function phaseLabel(t: TFunction, phase: Phase) {
  if (phase === 'done') return t('generationCommon.production.runTone.success')
  if (phase === 'queued') return t('generationCommon.lightweightNode.queued')
  return t('generationCommon.lightweightNode.running')
}

export function generationDescription(t: TFunction, value?: GenerationSummary) {
  if (!value || value.phase === 'idle') return
  if (value.phase === 'incomplete') return t('generationCommon.canvas.scene.unfinished')
  return [phaseLabel(t, value.phase), ...kinds.filter(k => value[k])
    .map(k => t(`generationCommon.production.artifactKind.${k}`) + ' ' + value[k])].join(' · ')
}
