import type { SceneRuntime } from '../../../../vendor/react-bits/loaders'
import type { LightScene } from './preferences'
import { observeLightPointer } from './pointer'

const COVER = '[data-canvas-orb-board], [role="dialog"][aria-modal="true"], .workbench-generation[data-media-preview-open="true"]'
const INPUT = 'input, textarea, select, [contenteditable="true"]'
// Allow for rAF timestamp rounding at 60/120 Hz. Keep the gesture interval
// within the 50 ms simulation step used by most of the effects.
const NORMAL_INTERVAL = 31
const GESTURE_INTERVAL = 48

export type Playback = { follow: boolean; paused: boolean }

// The upstream components each own one animation callback. Limit work locally, without
// changing requestAnimationFrame for the graph, editors, or any other open document.
export function createRuntime(
  host: HTMLElement,
  stage: HTMLElement,
  mode: LightScene,
  playback: Playback,
  signal: AbortSignal,
  ready: () => void,
  fail: (error: unknown) => void,
) {
  const pointer = observeLightPointer(stage, mode, () => playback.follow && !playback.paused, signal, wake)
  let pending: FrameRequestCallback | undefined
  let frame = 0, timer = 0, ticket = 0, last = 0, nextCheck = 0
  let covered = false, painted = false

  function stop() {
    cancelAnimationFrame(frame)
    window.clearTimeout(timer)
    frame = timer = 0
  }

  function wake() {
    if (signal.aborted || (!pending && !pointer.moving()) || frame || timer || document.hidden) return
    if (painted && (!document.hasFocus() || playback.paused)) return
    frame = requestAnimationFrame(draw)
  }

  function refresh() {
    if (!playback.follow || playback.paused) pointer.leave()
    stop()
    last = nextCheck = 0
    wake()
  }

  function draw(now: number) {
    frame = 0
    if (signal.aborted || document.hidden) return
    if (now >= nextCheck) {
      covered = !!document.querySelector(COVER)
      nextCheck = now + 240
    }
    if (painted && covered) {
      pointer.leave()
      timer = window.setTimeout(() => { timer = 0; wake() }, 250)
      return
    }
    const focused = document.activeElement
    const editing = focused?.matches(INPUT) && stage.contains(focused)
    const busy = pointer.gestureActive() || editing
    if (editing) pointer.leave()
    if (last && now - last < (busy ? GESTURE_INTERVAL : NORMAL_INTERVAL)) return wake()
    // Advancing the pointer can wake a sleeping effect such as Dot Grid.
    pointer.step(now)
    if (!pending) return wake()
    last = now
    const callback = pending
    pending = undefined
    try {
      callback(now)
      if (!painted && !signal.aborted) {
        painted = true
        ready()
      }
    } catch (error) {
      fail(error)
    }
  }

  const runtime: SceneRuntime = {
    input: pointer.input,
    get pixelRatio() {
      const limit = mode === 'liquidEther' ? 1_250_000 : 2_100_000
      const pixels = Math.max(1, host.clientWidth * host.clientHeight)
      return Math.min(1.5, window.devicePixelRatio || 1, Math.sqrt(limit / pixels))
    },
    requestFrame(callback) {
      pending = callback
      wake()
      return ++ticket
    },
    cancelFrame(id) {
      if (id === ticket) {
        pending = undefined
        stop()
      }
    },
    unavailable(error) {
      fail(error ?? new Error('WebGL2 or a required graphics feature is unavailable'))
    },
  }

  signal.addEventListener('abort', stop, { once: true })
  host.addEventListener('webglcontextlost', () => fail(new Error('WebGL context lost')), { capture: true, signal })
  window.addEventListener('focus', refresh, { signal })
  window.addEventListener('blur', refresh, { signal })
  document.addEventListener('visibilitychange', refresh, { signal })
  return { runtime, refresh }
}
