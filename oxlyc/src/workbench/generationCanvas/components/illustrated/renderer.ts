import { WebGLRenderer } from 'three'
import { isCanvasInteractiveTarget, isCanvasPointerLockedTarget } from '../canvasPointerGestureModel'
import type { CanvasViewport } from '../canvasViewportCommitter'
import type { SceneFactory } from './types'

const MAX_PIXELS = 2_080_000
const COVER = '[data-canvas-orb-board], [role="dialog"][aria-modal="true"], .workbench-generation[data-media-preview-open="true"]'
const INPUT = 'input, textarea, select, [contenteditable="true"]'
const clamp = (point: number) => Math.max(-1, Math.min(1, point))

/** A background reads the viewport but never moves the stage or owns any input gesture. */
export function mountBackground(
  stage: HTMLElement,
  image: HTMLImageElement,
  createScene: SceneFactory,
  readViewport: () => CanvasViewport,
  signal: AbortSignal,
  fail: (error: unknown) => void,
  onFirstFrame: (canvas: HTMLCanvasElement) => void,
) {
  const canvas = document.createElement('canvas')
  const { maxPixels = MAX_PIXELS, frameInterval = 32, antialias = true } = createScene.budget ?? {}
  const context = canvas.getContext('webgl2', {
    alpha: false, antialias, powerPreference: createScene.budget?.powerPreference ?? 'low-power',
  })
  if (!context) throw new Error('WebGL 2 unavailable')
  const renderer = new WebGLRenderer({ canvas, context, alpha: false, antialias })
  const releaseContext = () => {
    renderer.dispose()
    if (!context.isContextLost()) renderer.forceContextLoss()
  }
  let shaderError = false
  renderer.debug.onShaderError = () => { shaderError = true }
  let scene: ReturnType<SceneFactory>
  try {
    scene = createScene(renderer, image)
  } catch (error) {
    releaseContext()
    throw error
  }
  let frame = 0
  const resize = new ResizeObserver(resizeCanvas)
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame)
    resize.disconnect()
    canvas.remove()
    try { scene.dispose() } finally { releaseContext() }
  }, { once: true })
  canvas.addEventListener('webglcontextlost', () => fail(new Error('WebGL context lost')), { signal })

  let width = 0, height = 0
  let time = 0, last = 0, nextOverlayCheck = 0
  let x = 0, y = 0, targetX = 0, targetY = 0
  let dirty = true, covered = false, presented = false
  const held = new Set<number>()

  function paint() {
    // Resizing clears WebGL. Only do it when we can fill the new buffer now,
    // including when a panel has covered the stage or it temporarily had no size.
    const ratio = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(maxPixels / (width * height)))
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      renderer.setDrawingBufferSize(width, height, ratio)
    }
    const { offset, zoom } = readViewport()
    // Bound the infinite board's coordinates to the scene's safe camera range.
    const px = clamp(x - 0.26 * Math.tanh(offset.x / width))
    const py = clamp(y - 0.26 * Math.tanh(offset.y / height))
    const scale = 1 + Math.max(0, Math.min(0.12, Math.log2(zoom / 0.8) * 0.055))
    scene.render(time, px, py, scale, zoom)
    if (shaderError) throw new Error('Cannot compile canvas background shader')
    if (!presented) {
      // A rejected texture upload can leave just the rain over a black frame.
      // Check once at setup, never stall the GPU on every animation frame.
      const error = renderer.getContext().getError()
      if (error !== 0) throw new Error(`Canvas background initialization failed (WebGL ${error})`)
      onFirstFrame(canvas)
      presented = true
    }
    dirty = false
  }
  function schedule() {
    if (!frame && !signal.aborted && width && height && !document.hidden && (document.hasFocus() || dirty)) {
      frame = requestAnimationFrame(draw)
    }
  }
  function invalidate() {
    dirty = true
    schedule()
  }
  function resizeCanvas() {
    width = stage.clientWidth
    height = stage.clientHeight
    if (!width || !height) return
    invalidate()
  }
  function draw(now: number) {
    frame = 0
    if (signal.aborted || document.hidden || !width || !height) return
    if (now >= nextOverlayCheck) {
      covered = !!document.querySelector(COVER)
      nextOverlayCheck = now + 240
    }
    const elapsed = now - last
    const moving = !covered && !held.size && document.hasFocus() &&
      !(document.activeElement?.matches(INPUT) && stage.contains(document.activeElement))
    if (!moving) last = now
    // Viewport updates always take priority over the idle animation's frame budget.
    if (!covered && (dirty || (moving && elapsed >= frameInterval))) {
      if (moving) {
        const dt = last ? Math.min(elapsed / 1000, 0.08) : 0
        last = now
        time += dt
        const ease = 1 - Math.exp(-dt * 5)
        x += (targetX - x) * ease
        y += (targetY - y) * ease
      }
      try { paint() } catch (error) { fail(error); return }
    }
    schedule()
  }
  function move(event: PointerEvent) {
    if (event.pointerType === 'touch' || event.buttons || held.size ||
        isCanvasInteractiveTarget(event.target) || isCanvasPointerLockedTarget(event.target)) return
    const rect = stage.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    targetX = clamp(2 * (event.clientX - rect.left) / rect.width - 1)
    targetY = clamp(2 * (event.clientY - rect.top) / rect.height - 1)
  }
  function reset() { targetX = targetY = 0 }
  function visibility() {
    cancelAnimationFrame(frame)
    frame = last = nextOverlayCheck = 0
    held.clear()
    reset()
    schedule()
  }
  const passive = { passive: true, signal }
  const capture = { ...passive, capture: true }
  stage.addEventListener('pointermove', move, passive)
  stage.addEventListener('pointerleave', reset, passive)
  stage.addEventListener('pointerdown', event => held.add(event.pointerId), capture)
  window.addEventListener('pointerup', event => held.delete(event.pointerId), capture)
  window.addEventListener('pointercancel', event => held.delete(event.pointerId), capture)
  window.addEventListener('blur', visibility, { signal })
  window.addEventListener('focus', visibility, { signal })
  document.addEventListener('visibilitychange', visibility, { signal })
  resize.observe(stage)
  resizeCanvas()
  if (width && height) paint()
  return invalidate
}
