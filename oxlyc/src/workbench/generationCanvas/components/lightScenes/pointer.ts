import { canvasDragExceededThreshold, isCanvasInteractiveTarget, isCanvasPointerLockedTarget } from '../canvasPointerGestureModel'
import type { LightScene } from './preferences'
import { createPointerMotion } from './pointerMotion'

const BUSY = '[data-dragging], [data-panning], [data-viewport-moving="true"], [data-connecting], [data-space-pan]'

// Only this private target receives pointer input. React Bits never subscribes to the workbench window.
export function observeLightPointer(
  stage: HTMLElement,
  mode: LightScene,
  enabled: () => boolean,
  signal: AbortSignal,
  wake: () => void,
) {
  const input = new EventTarget()
  const held = new Set<number>()
  let inside = false
  let press: { id: number; x: number; y: number } | undefined
  let delay = 0
  let boosted = false
  const motion = createPointerMotion((x, y) => {
    // Threads shifts the entire wave with no separate sensitivity prop.
    // Keep the true cursor location for local effects such as dots and fluid.
    if (mode === 'threads') {
      const rect = stage.getBoundingClientRect()
      x = x * 0.3 + (rect.left + rect.width / 2) * 0.7
      y = y * 0.3 + (rect.top + rect.height / 2) * 0.7
    }
    input.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse' }))
  })

  function endPress() {
    window.clearTimeout(delay)
    press = undefined
    if (boosted) input.dispatchEvent(new PointerEvent('pointerup'))
    boosted = false
  }

  function leave() {
    if (!inside) return
    endPress()
    motion.clear()
    inside = false
    input.dispatchEvent(new PointerEvent(mode === 'dotGrid' ? 'pointerout' : 'pointerleave'))
  }

  function reset() {
    held.clear()
    leave()
  }

  function allowed(e: PointerEvent) {
    return enabled() && e.pointerType !== 'touch' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey &&
      !stage.matches(BUSY) && !isCanvasInteractiveTarget(e.target) && !isCanvasPointerLockedTarget(e.target) &&
      !(e.target instanceof Element && e.target.closest('.node, [contenteditable="true"]'))
  }

  function move(e: PointerEvent) {
    if (e.buttons) {
      if (!press || press.id !== e.pointerId || e.buttons !== 1 || !allowed(e) ||
        canvasDragExceededThreshold(press.x, press.y, e.clientX, e.clientY)) leave()
      return
    }
    held.delete(e.pointerId)
    if (press) endPress()
    if (held.size || !allowed(e)) return leave()
    inside = true
    motion.target(e.clientX, e.clientY, performance.now())
    if (motion.moving()) wake()
  }

  function down(e: PointerEvent) {
    held.add(e.pointerId)
    if (mode !== 'hyperspeed' || held.size !== 1 || e.button !== 0 || !allowed(e)) return leave()
    // A normal click or the beginning of a marquee must not accelerate the camera.
    inside = true
    press = { id: e.pointerId, x: e.clientX, y: e.clientY }
    delay = window.setTimeout(() => {
      if (press && allowed(e)) {
        boosted = true
        input.dispatchEvent(new PointerEvent('pointerdown', e))
      }
    }, 280)
  }

  function release(e: PointerEvent) {
    if (!held.delete(e.pointerId)) return
    if (e.type === 'pointerup' && press?.id === e.pointerId) endPress()
    else leave()
  }

  const capture = { signal, capture: true, passive: true }
  stage.addEventListener('pointerdown', down, capture)
  stage.addEventListener('pointermove', move, capture)
  stage.addEventListener('pointerleave', leave, { signal, passive: true })
  window.addEventListener('pointerup', release, capture)
  window.addEventListener('pointercancel', release, capture)
  window.addEventListener('blur', reset, { signal })
  document.addEventListener('visibilitychange', reset, { signal })
  signal.addEventListener('abort', () => window.clearTimeout(delay), { once: true })
  return {
    input,
    leave,
    moving: motion.moving,
    step: motion.step,
    gestureActive() {
      if (!enabled()) leave()
      if (stage.matches(BUSY)) {
        leave()
        return true
      }
      return held.size > 0 && !press
    },
  }
}
