import React from 'react'
import { IconCheck, IconMovie, IconPhoto, IconWaveSine } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { GenerationSummary } from './sceneGeneration'
import { generationMark, kinds, phaseLabel, type Phase } from './generationLabels'
import './sceneGeneration.css'

const mediaIcons = { video: IconMovie, image: IconPhoto, audio: IconWaveSine }

export function SceneGenerationMark({ phase }: { phase?: Phase }) {
  if (!phase) return null
  return <i className="scene-generation-mark" data-phase={phase} aria-hidden="true">
    {phase === 'done' ? <IconCheck stroke={3.4} /> :
      <svg viewBox="0 0 16 16" stroke="currentColor" fill="none" strokeWidth="2.4">
        <circle cx="8" cy="8" r="5.7" opacity=".22" />
        <path d="M8 2.3a5.7 5.7 0 1 1-5.7 5.7" strokeLinecap="round" />
      </svg>}
  </i>
}

export function SceneGenerationSummary({ value }: { value: GenerationSummary }) {
  const { t } = useTranslation()
  const phase = generationMark(value)
  return <div className="scene-generation-summary">
    {phase ? <>
      <span><SceneGenerationMark phase={phase} />{phaseLabel(t, phase)}</span>
      {kinds.map(k => {
        const Icon = mediaIcons[k]
        return value[k] > 0 && <span key={k}><Icon size={15} aria-hidden="true" />
          {t(`generationCommon.production.artifactKind.${k}`)} <b>{value[k]}</b></span>
      })}
    </> : value.phase === 'incomplete' ? t('generationCommon.canvas.scene.unfinished') : <>
      <span><SceneGenerationMark phase="running" />{phaseLabel(t, 'running')}</span>
      <span><SceneGenerationMark phase="done" />{phaseLabel(t, 'done')}</span>
      <span><i className="scene-generation-current" aria-hidden="true" />{t('generationCommon.canvas.scene.selected')}</span>
    </>}
  </div>
}
