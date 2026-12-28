import React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import { CanvasLoadingScreen } from './CanvasLoadingScreen'
import { observeCanvasReadiness, type CanvasReadiness } from './observeCanvasReadiness'

type Cover = 'pending' | 'visible' | 'fading' | 'hidden'

export function CanvasLoadingBoundary({ children, styleIndex, reading, deferProgress, canvasId }: {
  children: React.ReactNode
  styleIndex: number
  reading: boolean
  deferProgress: boolean
  canvasId: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const content = React.useRef<HTMLDivElement>(null)
  const firstCanvas = React.useRef<string | null>(null)
  const [status, setStatus] = React.useState<CanvasReadiness>({ phase: 'nodes', progress: 20, completed: 0, total: 0, partial: false })
  const [cover, setCover] = React.useState<Cover>('pending')
  const loading = cover === 'pending' || cover === 'visible'
  React.useLayoutEffect(() => {
    if (reading) return
    firstCanvas.current ??= canvasId
    // The sidebar can switch scenes even while the first scene's media is pending.
    if (canvasId !== firstCanvas.current) setCover('hidden')
  }, [canvasId, reading])
  React.useEffect(() => {
    if (cover !== 'pending' && cover !== 'fading') return
    // Avoid a progress flash on fast first opens. The input guard is immediate.
    const delay = cover === 'fading' ? 140 : deferProgress ? 300 : 160
    const timer = window.setTimeout(() => {
      setCover(current => current === cover ? (cover === 'pending' ? 'visible' : 'hidden') : current)
    }, delay)
    return () => clearTimeout(timer)
  }, [cover, deferProgress])
  React.useEffect(() => {
    if (reading || !loading || !content.current) return
    return observeCanvasReadiness(content.current, next => {
      setStatus(previous => {
        const progress = Math.max(previous.progress, next.progress)
        const partial = previous.partial || next.partial
        if (previous.phase === next.phase && previous.progress === progress && previous.partial === partial
          && previous.completed === next.completed && previous.total === next.total) return previous
        return { ...next, progress, partial }
      })
    }, partial => {
      setStatus(previous => ({ ...previous, progress: 100, partial: previous.partial || partial }))
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      setCover(current => current === 'visible' && !reduced ? 'fading' : 'hidden')
      if (partial) toast(t('studio.canvasOpening.partialDetail'), 'info')
    })
  }, [reading, loading, t])
  React.useLayoutEffect(() => {
    // Opacity keeps layout and IntersectionObserver working behind the cover.
    if (content.current) content.current.inert = loading
  }, [loading])
  return (
    <div className="canvas-loading-boundary" aria-busy={loading}>
      <div className="canvas-loading-underlay" ref={content} data-loading={loading} aria-hidden={loading || undefined}>{children}</div>
      {cover !== 'hidden' && <div className="canvas-loading-overlay" data-leaving={!loading} aria-hidden={!loading || undefined}>
        {cover !== 'pending' && <CanvasLoadingScreen styleIndex={styleIndex} progress={reading ? 0 : status.progress}
          phase={reading ? 'reading' : loading ? status.phase : status.partial ? 'partial' : 'ready'}
          completed={status.completed} total={status.total} />}
      </div>}
    </div>
  )
}
