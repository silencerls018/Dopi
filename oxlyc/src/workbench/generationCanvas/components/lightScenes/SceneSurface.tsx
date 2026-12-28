import React from 'react'
import { demoSettings } from '../../../../vendor/react-bits/demoSettings'
import { loaders, type SceneComponent, type SceneRuntime } from '../../../../vendor/react-bits/loaders'
import type { LightScene } from './preferences'
import { canvasMotion } from './canvasMotion'
import { createRuntime, type Playback } from './render'
import './lightSceneBackground.css'

type Status = 'static' | 'loading' | 'ready' | 'fallback'
type Props = Playback & {
  mode: LightScene
  poster: string
  brightness: number
  animated: boolean
  onStatus?: (status: Status) => void
  notice?: React.ReactNode
}

class SceneBoundary extends React.Component<{
  fail: (error: unknown) => void
  children: React.ReactNode
}, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: unknown) { this.props.fail(error) }
  render() { return this.state.failed ? null : this.props.children }
}

type Active = {
  Component: SceneComponent
  runtime: SceneRuntime
  fail: (error: unknown) => void
  refresh: () => void
}

export function SceneSurface({ mode, poster, brightness, animated, follow, paused, onStatus, notice }: Props) {
  const host = React.useRef<HTMLDivElement>(null)
  const playback = React.useRef({ follow, paused })
  const [status, setStatus] = React.useState<Status>('loading')
  const [active, setActive] = React.useState<Active>()
  const enabled = animated && brightness > 0

  React.useLayoutEffect(() => {
    playback.current.follow = follow
    playback.current.paused = paused
    active?.refresh()
  }, [follow, paused, active])

  React.useEffect(() => { onStatus?.(status) }, [onStatus, status])
  React.useEffect(() => {
    const container = host.current
    const stage = container?.closest<HTMLElement>('.generation-canvas-v2__stage, #stage')
    if (!enabled || !container || !stage) {
      setStatus('static')
      setActive(undefined)
      return
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let current: AbortController | undefined

    function sync() {
      current?.abort()
      setActive(undefined)
      if (reduced.matches || !container || !stage) {
        setStatus('static')
        return
      }
      const controller = new AbortController()
      const { signal } = controller
      current = controller
      const fail = (error: unknown) => {
        if (signal.aborted) return
        controller.abort()
        console.warn('[canvas:light]', mode, error)
        setActive(undefined)
        setStatus('fallback')
      }
      setStatus('loading')
      void loaders[mode]().then(({ default: Component }) => {
        if (signal.aborted) return
        const session = createRuntime(container, stage, mode, playback.current, signal, () => setStatus('ready'), fail)
        setActive({ Component, fail, ...session })
      }).catch(fail)
    }
    reduced.addEventListener('change', sync)
    sync()
    return () => {
      reduced.removeEventListener('change', sync)
      current?.abort()
    }
  }, [mode, enabled])

  return <>
    <div ref={host} aria-hidden="true" className="canvas-light-scene" data-light-scene={mode}
      data-light-status={status} data-light-tracking={follow} style={{ opacity: brightness / 100 }}>
      <img src={poster} draggable={false} alt="" />
      {active && <SceneBoundary fail={active.fail}>
        <active.Component runtime={active.runtime} {...demoSettings[mode]} {...canvasMotion[mode]} />
      </SceneBoundary>}
    </div>
    {status === 'fallback' && notice}
  </>
}
