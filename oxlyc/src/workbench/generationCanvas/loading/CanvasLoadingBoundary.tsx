import React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import { CanvasLoadingScreen } from './CanvasLoadingScreen'
import { observeCanvasReadiness, type CanvasReadiness } from './observeCanvasReadiness'

export function CanvasLoadingBoundary({ children, styleIndex, reading = false }: {
  children: React.ReactNode
  styleIndex: number
  reading?: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const content = React.useRef<HTMLDivElement>(null)
  const [status, setStatus] = React.useState<CanvasReadiness>({ phase: 'nodes', progress: 20, completed: 0, total: 0, partial: false })
  const [ready, setReady] = React.useState(false)
  const [leaving, setLeaving] = React.useState(false)
  const [removed, setRemoved] = React.useState(false)
  const timers = React.useRef<number[]>([])
  React.useEffect(() => {
    if (reading || ready || !content.current) return
    return observeCanvasReadiness(content.current, next => {
      setStatus(previous => ({ ...next, progress: Math.max(previous.progress, next.progress), partial: previous.partial || next.partial }))
    }, partial => {
      setStatus(previous => ({ ...previous, progress: 100, partial: previous.partial || partial }))
      setReady(true)
      if (partial) toast(t('studio.canvasOpening.partialDetail'), 'info')
    })
  }, [reading, ready, t])
  React.useLayoutEffect(() => {
    // Opacity keeps layout and IntersectionObserver working behind the cover.
    if (content.current) content.current.inert = !leaving
  }, [leaving])
  React.useEffect(() => () => timers.current.forEach(clearTimeout), [])
  const settled = React.useCallback(() => {
    timers.current.push(window.setTimeout(() => {
      setLeaving(true)
      timers.current.push(window.setTimeout(() => setRemoved(true), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500))
    }, 180))
  }, [])
  return (
    <div className="canvas-loading-boundary" aria-busy={!removed}>
      <div className="canvas-loading-underlay" ref={content} data-loading={!leaving} aria-hidden={!leaving || undefined}>{children}</div>
      {!removed && <div className="canvas-loading-overlay" data-leaving={leaving} aria-hidden={leaving || undefined}>
        <CanvasLoadingScreen styleIndex={styleIndex} progress={reading ? 0 : status.progress} phase={reading ? 'reading' : ready ? status.partial ? 'partial' : 'ready' : status.phase} completed={status.completed} total={status.total} onSettled={settled} />
      </div>}
    </div>
  )
}
