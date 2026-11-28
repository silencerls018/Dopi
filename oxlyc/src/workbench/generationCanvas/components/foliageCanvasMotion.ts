import type { FoliageGlassScene } from '../../../visuals/foliageGlassScene'
import type { CanvasFoliageOptions } from './canvasFoliagePreference'
import { CANVAS_INTERACTIVE_TARGET_SELECTOR } from './canvasPointerGestureModel'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

const BLOCKED = `${CANVAS_INTERACTIVE_TARGET_SELECTOR}, [data-canvas-pointer-lock="true"], [contenteditable="true"], [role="dialog"]`
const EDITOR = 'input, textarea, select, [contenteditable="true"]'

/** Translate the entire stage, including its coordinate origin, nodes, edges and selection.
 * All existing client-to-canvas conversions use stage.getBoundingClientRect(), so their
 * inverse stays exact. This presentation offset never enters saved viewports/node positions.
 * Freeze at the current pose BEFORE editing; never snap targets out from under the cursor. */
export function attachFoliageCanvasMotion(stage: HTMLElement, scene: FoliageGlassScene, readOptions: () => CanvasFoliageOptions) {
  const frame = stage.closest<HTMLElement>('.generation-canvas-v2__main')
  if (!frame) return () => {}
  const previousTranslate = stage.style.translate
  const media = window.matchMedia('(prefers-reduced-motion: reduce)')
  const point = { x: 0, y: 0 }, smooth = { x: 0, y: 0 }
  const held = new Set<number>()
  let hoverBlocked = false, wheelUntil = 0, last = 0, raf = 0, disposed = false, paused: boolean | undefined
  stage.dataset.foliageSurface = 'true'
  frame.dataset.foliageFrame = 'true'
  function move(event: PointerEvent) {
    if (event.pointerType === 'touch') return
    const target = event.target instanceof Element ? event.target : null
    hoverBlocked = !target || !stage.contains(target) || Boolean(target.closest(BLOCKED))
    if (hoverBlocked || event.buttons || held.size) return
    // The stationary outer frame prevents pointer-follow feedback from its moving child.
    const rect = frame!.getBoundingClientRect()
    point.x = Math.max(-1, Math.min(1, (event.clientX - rect.left) / rect.width * 2 - 1))
    point.y = Math.max(-1, Math.min(1, (event.clientY - rect.top) / rect.height * 2 - 1))
  }
  function down(event: PointerEvent) { held.add(event.pointerId) }
  function up(event: PointerEvent) { held.delete(event.pointerId) }
  function leave() { point.x = point.y = 0; hoverBlocked = false }
  function blur() { held.clear(); leave() }
  function wheel() { wheelUntil = performance.now() + 240 }
  function tick(now: number) {
    raf = 0
    if (disposed || document.hidden) return
    raf = requestAnimationFrame(tick)
    if (now - last < 1000 / 30) return
    const delta = Math.min((now - last) / 1000, 0.1); last = now
    const options = readOptions()
    const still = media.matches || options.strength === 0
    const editing = held.size > 0 || now < wheelUntil || Boolean(stage.querySelector(':focus:is(input,textarea,select,[contenteditable="true"])'))
      || Boolean(document.activeElement?.closest(EDITOR) && stage.contains(document.activeElement))
      || Boolean(useGenerationCanvasStore.getState().pendingConnectionSourceId)
      || stage.dataset.dragging === 'true' || stage.dataset.panning === 'true'
    const covered = Boolean(document.querySelector('[data-canvas-orb-board], [role="dialog"][aria-modal="true"]'))
    const frozen = editing || hoverBlocked || covered || !document.hasFocus()
    const nextPaused = still || frozen
    if (paused !== nextPaused) { paused = nextPaused; scene.setPaused(nextPaused) }
    stage.dataset.foliagePaused = String(nextPaused)
    if (frozen && !still) return
    const damping = 1 - Math.exp(-delta * 9)
    smooth.x += ((still ? 0 : point.x * options.strength) - smooth.x) * damping
    smooth.y += ((still ? 0 : point.y * options.strength) - smooth.y) * damping
    if (Math.abs(smooth.x) < 0.0005) smooth.x = 0
    if (Math.abs(smooth.y) < 0.0005) smooth.y = 0
    const translation = `${(smooth.x * 12).toFixed(3)}px ${(smooth.y * 8).toFixed(3)}px`
    if (stage.style.translate !== translation) stage.style.translate = translation
    scene.setPointer(smooth.x, smooth.y)
  }
  function visibility() { cancelAnimationFrame(raf); raf = 0; if (!document.hidden && !disposed) { last = performance.now(); raf = requestAnimationFrame(tick) } }
  stage.addEventListener('pointermove', move, { passive: true })
  frame.addEventListener('pointerleave', leave)
  window.addEventListener('pointerdown', down, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
  stage.addEventListener('wheel', wheel, { passive: true })
  window.addEventListener('blur', blur)
  document.addEventListener('visibilitychange', visibility)
  visibility()
  return () => {
    disposed = true; cancelAnimationFrame(raf)
    stage.removeEventListener('pointermove', move)
    frame.removeEventListener('pointerleave', leave)
    window.removeEventListener('pointerdown', down, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', up, true)
    stage.removeEventListener('wheel', wheel)
    window.removeEventListener('blur', blur)
    document.removeEventListener('visibilitychange', visibility)
    stage.style.translate = previousTranslate
    delete stage.dataset.foliageSurface; delete stage.dataset.foliagePaused; delete frame.dataset.foliageFrame
  }
}
