import React from 'react'
import { useTranslation } from 'react-i18next'
import { lightPoster, useLightSettings, type LightScene } from './preferences'
import './lightSceneBackground.css'

type Status = 'static' | 'loading' | 'ready' | 'fallback'

export function LightSceneBackground({ mode, animated }: { mode: LightScene; animated: boolean }) {
  const { t } = useTranslation()
  const host = React.useRef<HTMLDivElement>(null)
  const { brightness, follow } = useLightSettings(mode)
  const tracking = React.useRef(follow)
  const [status, setStatus] = React.useState<Status>('static')
  const enabled = animated && brightness > 0

  React.useLayoutEffect(() => { tracking.current = follow }, [follow])
  React.useEffect(() => {
    const container = host.current
    const stage = container?.closest<HTMLElement>('.generation-canvas-v2__stage')
    if (!enabled || !container || !stage) {
      setStatus('static')
      return
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let active: AbortController | undefined
    const sync = () => {
      active?.abort()
      if (reduced.matches) {
        setStatus('static')
        return
      }
      const controller = new AbortController()
      const { signal } = controller
      active = controller
      const fail = (error: unknown) => {
        if (signal.aborted) return
        console.warn('[canvas:light]', mode, error)
        controller.abort()
        setStatus('fallback')
      }
      setStatus('loading')
      void import('./render').then(({ mountLightScene }) => {
        if (signal.aborted) return
        return mountLightScene(stage, container, mode, () => tracking.current, signal, () => setStatus('ready'), fail)
      }).catch(fail)
    }
    reduced.addEventListener('change', sync)
    sync()
    return () => {
      reduced.removeEventListener('change', sync)
      active?.abort()
    }
  }, [mode, enabled])

  return <>
    <div aria-hidden="true" className="canvas-light-scene" data-light-scene={mode}
      data-light-status={status} data-light-tracking={follow} style={{ opacity: brightness / 100 }}>
      <img src={lightPoster(mode)} draggable={false} alt="" />
      <div ref={host} />
    </div>
    {status === 'fallback' && <span role="status" className="canvas-illustrated__notice">
      {t('generationCommon.canvasAppearance.lightSceneFallback')}
    </span>}
  </>
}
