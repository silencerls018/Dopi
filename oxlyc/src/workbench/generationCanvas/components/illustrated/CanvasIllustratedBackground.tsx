import React from 'react'
import { useTranslation } from 'react-i18next'
import { vesperCloudBrightness, vesperFlight } from '../canvasAppearancePreference'
import type { CanvasViewport, CanvasViewportSource } from '../canvasViewportCommitter'
import './illustrated.css'

// Relative to dist/index.html in the desktop app. Never load the other scene's image or code.
const backgrounds = {
  neonHarbor: { image: './canvas-scenes/neon-harbor.webp', load: () => import('./harbor') },
  daybreak: { image: './canvas-scenes/daybreak.webp', load: () => import('./daybreak') },
  vesper: {
    image: './canvas-scenes/vesper.webp',
    load: (signal: AbortSignal) => import('./vesper').then(module => module.loadScene(signal)),
  },
  vesperCloud: {
    image: './canvas-scenes/nebula.webp',
    load: (signal: AbortSignal) => import('./nebula').then(module => module.loadScene(signal)),
  },
}

type Props = CanvasViewport & {
  mode: keyof typeof backgrounds
  animated: boolean
  brightness?: number
  flight?: boolean
  liveViewport?: CanvasViewportSource
}

type Status = 'static' | 'loading' | 'ready' | 'fallback'

export function VesperCloudBackground({ animated, ...view }: Omit<Props, 'mode' | 'brightness' | 'flight'>) {
  const brightness = vesperCloudBrightness.useValue()
  const flight = vesperFlight.useValue()
  return <CanvasIllustratedBackground {...view} key={String(flight)} flight={flight} mode="vesperCloud" animated={animated && brightness > 0} brightness={brightness} />
}

export function CanvasIllustratedBackground({ mode, animated, brightness, flight, zoom, offset, liveViewport }: Props) {
  const { t } = useTranslation()
  const poster = React.useRef<HTMLImageElement>(null)
  const [status, setStatus] = React.useState<Status>(animated ? 'loading' : 'static')
  const view = React.useRef({ zoom, offset })
  const invalidate = React.useRef<(() => void) | null>(null)
  React.useLayoutEffect(() => {
    view.current = { zoom, offset }
    if (!liveViewport) invalidate.current?.()
  }, [zoom, offset, liveViewport])

  React.useEffect(() => {
    const image = poster.current
    const stage = image?.closest<HTMLElement>('.generation-canvas-v2__stage')
    if (!animated) {
      setStatus('static')
      return
    }
    if (!image || !stage) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let active: AbortController | undefined
    const sync = () => {
      active?.abort()
      invalidate.current = null
      if (reduced.matches) {
        setStatus('static')
        return
      }
      const controller = new AbortController()
      active = controller
      const { signal } = controller
      const fail = (error: unknown) => {
        if (signal.aborted) return
        console.warn('[canvas:background]', mode, error)
        controller.abort()
        invalidate.current = null
        setStatus('fallback')
      }
      setStatus('loading')
      // The poster stretches with the stage. Three computes mip levels from
      // image.width but allocates with naturalWidth. Keep the texture out of
      // layout so both always describe the same pixels, even on ultrawide screens.
      const source = new Image()
      source.src = image.currentSrc || image.src
      const scene = mode === 'vesperCloud' && flight
        ? import('./nebula/flight').then(module => module.loadScene(signal))
        : backgrounds[mode].load(signal)
      void Promise.all([import('./renderer'), scene, source.decode()])
        .then(([{ mountBackground }, { createScene }]) => {
          if (signal.aborted) return
          const refresh = mountBackground(stage, source, createScene, () => liveViewport?.read() ?? view.current, signal, fail,
            canvas => {
              image.after(canvas)
              setStatus('ready')
            })
          if (signal.aborted) return
          invalidate.current = refresh
          const unsubscribe = liveViewport?.subscribe(refresh)
          if (unsubscribe) signal.addEventListener('abort', unsubscribe, { once: true })
        }).catch(fail)
    }
    reduced.addEventListener('change', sync)
    sync()
    return () => {
      reduced.removeEventListener('change', sync)
      active?.abort()
      invalidate.current = null
    }
  }, [animated, mode, liveViewport, flight])

  return <>
    <div className="canvas-illustrated" data-illustrated-scene={mode} data-flight={flight} data-scene-status={status} aria-hidden="true"
      style={brightness === undefined ? undefined : { opacity: brightness / 100 }}>
      <img src={backgrounds[mode].image} ref={poster} alt="" draggable={false} />
    </div>
    {status === 'fallback' && <span className="canvas-illustrated__notice" role="status">
      {t('generationCommon.canvasAppearance.illustratedFallback')}
    </span>}
  </>
}
