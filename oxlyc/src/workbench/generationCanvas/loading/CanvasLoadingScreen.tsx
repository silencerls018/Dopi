import { uiText } from '../../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { STYLES } from './progressPresets'
import './canvasLoading.css'

type Props = {
  progress: number
  styleIndex: number
  phase: 'reading' | 'nodes' | 'previews' | 'ready' | 'partial'
  completed?: number
  total?: number
  onSettled?: () => void
}

export function CanvasLoadingScreen({ progress, styleIndex, phase, completed = 0, total = 0, onSettled }: Props): JSX.Element {
  const { t } = useTranslation()
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const fillRef = React.useRef<HTMLDivElement>(null)
  const numberRef = React.useRef<HTMLElement>(null)
  const barRef = React.useRef<HTMLDivElement>(null)
  const initialProgress = React.useRef(progress)
  const latest = React.useRef({ progress, onSettled })
  latest.current = { progress, onSettled }
  React.useEffect(() => {
    const canvas = canvasRef.current!
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let renderer: Awaited<ReturnType<typeof import('./progressRenderer')['createProgressRenderer']>> | undefined
    let disposed = false, frame = 0, displayed = initialProgress.current, last = performance.now(), lastDraw = 0, seconds = 0, settled = false
    const draw = (now: number) => {
      frame = 0
      if (disposed || document.hidden) return
      const dt = Math.min(now - last, 64)
      last = now
      const target = latest.current.progress
      // Interpolate completed work only; never predict beyond the real milestone.
      displayed += (target - displayed) * (reduced.matches ? 1 : 1 - Math.exp(-dt / 130))
      if (target - displayed < .08) displayed = target
      const integer = Math.floor(displayed)
      if (numberRef.current) numberRef.current.textContent = String(integer)
      barRef.current?.setAttribute('aria-valuenow', String(integer))
      if (fillRef.current) fillRef.current.style.transform = `scaleX(${displayed / 100})`
      if (now - lastDraw >= 1000 / 60 && renderer) {
        if (!reduced.matches) seconds += Math.min((now - lastDraw) / 1000, .1)
        lastDraw = now - (now - lastDraw) % (1000 / 60)
        renderer.draw(displayed, seconds)
      }
      if (displayed === 100 && !settled) { settled = true; latest.current.onSettled?.() }
      if (!reduced.matches || displayed !== target) frame = requestAnimationFrame(draw)
    }
    const resume = () => {
      cancelAnimationFrame(frame)
      last = lastDraw = performance.now()
      if (!document.hidden) frame = requestAnimationFrame(draw)
    }
    void import('./progressRenderer').then(({ createProgressRenderer }) => {
      if (disposed) return
      try { renderer = createProgressRenderer(canvas, styleIndex); canvas.dataset.backend = 'webgl2'; resume() }
      catch { canvas.dataset.backend = 'css' }
    }).catch(() => { canvas.dataset.backend = 'css' })
    const lost = (event: Event) => { event.preventDefault(); renderer = undefined; canvas.dataset.backend = 'css' }
    canvas.addEventListener('webglcontextlost', lost)
    document.addEventListener('visibilitychange', resume)
    reduced.addEventListener('change', resume)
    // A reduced-motion screen redraws on milestones, without an idle animation loop.
    const updates = window.setInterval(() => { if (reduced.matches && !frame) resume() }, 100)
    resume()
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      clearInterval(updates)
      document.removeEventListener('visibilitychange', resume)
      reduced.removeEventListener('change', resume)
      canvas.removeEventListener('webglcontextlost', lost)
      renderer?.dispose()
    }
  }, [styleIndex])
  const style = STYLES[styleIndex]
  const phaseIndex = phase === 'reading' ? 0 : phase === 'nodes' ? 1 : phase === 'previews' ? 2 : 3
  return (
    <div className="canvas-loading-screen" style={{ '--loading-accent': style.presets.color3 } as React.CSSProperties}
      draggable={false}
      onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
      onDragStart={event => { event.preventDefault(); event.stopPropagation() }}>
      <div className="canvas-loading-content">
        <div className="canvas-loading-eyebrow">{uiText('preparingYourWorkspace')}</div>
        <h2>{t('studio.canvasOpening.title')}</h2>
        <p>{t('studio.canvasOpening.subtitle')}</p>
        <div className="canvas-loading-bar" ref={barRef} role="progressbar" aria-label={t('studio.generationCanvasLoading')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={initialProgress.current}>
          <div ref={fillRef} className="canvas-loading-fill" style={{ background: `linear-gradient(110deg,${style.presets.color1},${style.presets.color2},${style.presets.color3})` }} />
          <canvas ref={canvasRef} aria-hidden="true" />
          <div className="canvas-loading-caption"><strong>{t(`studio.canvasOpening.${phase}`)}</strong><span><b ref={numberRef}>{initialProgress.current}</b><small>%</small></span></div>
        </div>
        <div className="canvas-loading-detail" role="status" aria-live="polite">
          {phase === 'previews' ? t('studio.canvasOpening.previewCount', { completed, total }) : t(`studio.canvasOpening.${phase}`)}
        </div>
        <div className="canvas-loading-phases">
          {(['reading', 'nodes', 'previews'] as const).map((name, index) => <span key={name} data-state={index < phaseIndex ? 'done' : index === phaseIndex ? 'active' : 'pending'}><i>{index < phaseIndex ? '✓' : `0${index + 1}`}</i>{t(`studio.canvasOpening.${name}`)}</span>)}
        </div>
      </div>
    </div>
  )
}
