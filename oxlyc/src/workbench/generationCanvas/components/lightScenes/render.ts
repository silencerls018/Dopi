import type { LightScene } from './preferences'
import type { LightRenderer } from './types'
import { observeLightPointer } from './pointer'

const COVER = '[data-canvas-orb-board], [role="dialog"][aria-modal="true"], .workbench-generation[data-media-preview-open="true"]'
const INPUT = 'input, textarea, select, [contenteditable="true"]'
const ids = {
  aurora: 1, hyperspeed: 2, silk: 3, particles: 4, liquidEther: 5,
  dotGrid: 6, iridescence: 7, threads: 8, lightRays: 9, galaxy: 10,
} as const satisfies Record<LightScene, number>

async function createRenderer(mode: LightScene, canvas: HTMLCanvasElement, signal: AbortSignal): Promise<LightRenderer | undefined> {
  const id = ids[mode]
  if (id === 2 || id === 4 || id === 6 || id === 10) {
    const { createMotion } = await import('./motion')
    if (signal.aborted) return
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Canvas 2D unavailable')
    return createMotion(ctx, id)
  }
  let factory: (gl: WebGL2RenderingContext) => LightRenderer
  if (id === 5) factory = (await import('./liquid')).createLiquid
  else {
    const { makePrism } = await import('./prism')
    factory = gl => makePrism(gl, id)
  }
  if (signal.aborted) return
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' })
  if (!gl) throw new Error('WebGL 2 unavailable')
  const release = () => {
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  try {
    const renderer = factory(gl)
    return {
      draw: renderer.draw,
      destroy() {
        try { renderer.destroy() } finally { release() }
      },
    }
  } catch (error) {
    release()
    throw error
  }
}

/** Only the active background owns a canvas. The poster remains until a complete first frame. */
export async function mountLightScene(
  stage: HTMLElement,
  host: HTMLElement,
  mode: LightScene,
  follow: () => boolean,
  signal: AbortSignal,
  ready: () => void,
  fail: (error: unknown) => void,
) {
  const canvas = document.createElement('canvas')
  const loaded = await createRenderer(mode, canvas, signal)
  if (!loaded) return
  const renderer = loaded
  if (signal.aborted) { renderer.destroy(); return }
  const pointer = observeLightPointer(stage, follow, signal)
  const maxPixels = mode === 'liquidEther' ? 1_100_000 : 2_080_000
  let frame = 0, timer = 0, time = 0, last = 0, nextCoverCheck = 0
  let scale = 1, slow = 0
  let dirty = true, visible = false, covered = false
  const resize = new ResizeObserver(() => {
    dirty = true
    wake()
  })

  function stop() {
    cancelAnimationFrame(frame)
    window.clearTimeout(timer)
    frame = timer = 0
  }
  signal.addEventListener('abort', () => {
    stop()
    resize.disconnect()
    canvas.remove()
    renderer.destroy()
  }, { once: true })
  const lost = () => fail(new Error('Canvas rendering context lost'))
  canvas.addEventListener('webglcontextlost', lost, { signal })
  canvas.addEventListener('contextlost', lost, { signal })

  function wake() {
    stop()
    last = nextCoverCheck = 0
    if (!signal.aborted && !document.hidden && (document.hasFocus() || dirty)) frame = requestAnimationFrame(draw)
  }

  function visibility() {
    pointer.reset()
    wake()
  }

  function draw(now: number) {
    frame = timer = 0
    if (signal.aborted || document.hidden) return
    if (now >= nextCoverCheck) {
      covered = !!document.querySelector(COVER)
      nextCoverCheck = now + 240
    }
    const editing = document.activeElement?.matches(INPUT) && stage.contains(document.activeElement)
    const paused = !document.hasFocus() || editing || pointer.blocked()
    if (covered || (paused && !dirty)) {
      last = 0
      if (covered || document.hasFocus()) timer = window.setTimeout(wake, covered ? 250 : 80)
      return
    }
    const elapsed = last ? now - last : 0
    if (dirty || !last || elapsed >= 31) {
      // Back off on sustained missed frames. Never change the size of a live
      // buffer without drawing its replacement in the same frame.
      if (elapsed > 65 && elapsed < 400) slow++
      else slow = Math.max(0, slow - 1)
      if (slow >= 10 && scale > 0.55) {
        scale *= 0.8
        slow = 0
        dirty = true
      }
      if (dirty) {
        const w = host.clientWidth, h = host.clientHeight
        if (!w || !h) return
        const dpr = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(maxPixels / (w * h))) * scale
        const width = Math.max(1, Math.floor(w * dpr)), height = Math.max(1, Math.floor(h * dpr))
        if (canvas.width !== width) canvas.width = width
        if (canvas.height !== height) canvas.height = height
        dirty = false
      }
      const dt = paused ? 0 : Math.min(elapsed / 1000, 0.085)
      time += dt * 0.7
      last = now
      try {
        renderer.draw(canvas.width, canvas.height, time, dt, pointer.sample(dt))
        if (!visible) {
          visible = true
          host.append(canvas)
          ready()
        }
      } catch (error) {
        fail(error)
        return
      }
    }
    if (!signal.aborted && document.hasFocus()) frame = requestAnimationFrame(draw)
  }

  resize.observe(host)
  window.addEventListener('focus', visibility, { signal })
  window.addEventListener('blur', visibility, { signal })
  document.addEventListener('visibilitychange', visibility, { signal })
  wake()
}
