import React from 'react'
import { useTranslation } from 'react-i18next'
import { LOADING_PALETTES } from './progressPresets'
import './canvasLoading.css'

type Props = {
  progress: number
  styleIndex: number
  phase: 'reading' | 'nodes' | 'previews' | 'ready' | 'partial'
  completed?: number
  total?: number
}

export function CanvasLoadingScreen({ progress, styleIndex, phase, completed = 0, total = 0 }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [start, end] = LOADING_PALETTES[styleIndex] ?? LOADING_PALETTES[0]
  const value = Math.max(0, Math.min(100, Math.floor(progress)))
  const detail = phase === 'previews'
    ? t('studio.canvasOpening.previewCount', { completed, total })
    : t(`studio.canvasOpening.${phase}`)
  return (
    <div className="canvas-loading-screen" draggable={false}
      onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
      onDragStart={event => { event.preventDefault(); event.stopPropagation() }}>
      <div className="canvas-loading-content">
        <div className="canvas-loading-heading">
          <h2>{t('studio.canvasOpening.title')}</h2>
          <span aria-hidden="true">{value}%</span>
        </div>
        <div className="canvas-loading-bar" role="progressbar" aria-label={t('studio.generationCanvasLoading')}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
          <div className="canvas-loading-fill"
            style={{ background: `linear-gradient(90deg,${start},${end})`, transform: `scaleX(${value / 100})` }} />
        </div>
        <div className="canvas-loading-detail" role="status" aria-live="polite">{detail}</div>
      </div>
    </div>
  )
}
