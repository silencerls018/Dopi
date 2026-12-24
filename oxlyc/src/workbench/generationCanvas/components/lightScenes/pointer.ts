import { canvasDragExceededThreshold, isCanvasInteractiveTarget, isCanvasPointerLockedTarget } from '../canvasPointerGestureModel'
import type { LightPointer } from './types'

const BUSY = '[data-dragging], [data-panning], [data-viewport-moving="true"], [data-connecting], [data-space-pan]'
const neutral = (): LightPointer => ({ x: 0.5, y: 0.5, active: false, down: false })

/** Observe the empty stage passively. Never claim a pointer or cancel a canvas event. */
export function observeLightPointer(stage: HTMLElement, follow: () => boolean, signal: AbortSignal) {
  const point = neutral()
  let target = neutral()
  const held = new Set<number>()
  let press: { id: number; x: number; y: number } | undefined

  function idle() {
    press = undefined
    if (target.active) target = neutral()
  }

  function reset() {
    held.clear()
    idle()
    Object.assign(point, target)
  }

  function track(event: PointerEvent, down: boolean) {
    if (!follow() || event.pointerType === 'touch' || event.shiftKey || event.ctrlKey ||
      event.metaKey || event.altKey || stage.matches(BUSY) ||
      isCanvasInteractiveTarget(event.target) || isCanvasPointerLockedTarget(event.target)) {
      idle()
      return
    }
    const rect = stage.getBoundingClientRect()
    if (!rect.width || !rect.height || event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) {
      idle()
      return
    }
    target.x = (event.clientX - rect.left) / rect.width
    target.y = (event.clientY - rect.top) / rect.height
    target.active = true
    target.down = down
  }

  function pointerDown(event: PointerEvent) {
    held.add(event.pointerId)
    if (event.button !== 0 || held.size > 1) return idle()
    track(event, true)
    if (target.down) press = { id: event.pointerId, x: event.clientX, y: event.clientY }
  }

  function pointerMove(event: PointerEvent) {
    if (!event.buttons) {
      held.delete(event.pointerId)
      press = undefined
      if (!held.size) track(event, false)
      return
    }
    // A stationary primary press can boost a scene. Once the canvas starts to
    // pan, even returning to the starting point must not re-arm the press.
    if (!press || event.pointerId !== press.id || event.buttons !== 1 ||
      canvasDragExceededThreshold(press.x, press.y, event.clientX, event.clientY)) idle()
  }

  function release(event: PointerEvent) {
    if (!held.delete(event.pointerId)) return
    if (press?.id === event.pointerId && event.type === 'pointerup') {
      press = undefined
      target.down = false
    } else idle()
  }

  const capture = { signal, capture: true, passive: true }
  stage.addEventListener('pointerdown', pointerDown, capture)
  stage.addEventListener('pointermove', pointerMove, capture)
  stage.addEventListener('pointerleave', idle, { signal, passive: true })
  window.addEventListener('pointerup', release, capture)
  window.addEventListener('pointercancel', release, capture)

  return {
    reset,
    blocked() {
      if (stage.matches(BUSY)) {
        idle()
        return true
      }
      return held.size > 0 && !press
    },
    sample(dt: number) {
      if (!follow()) idle()
      const amount = 1 - Math.exp(-dt * 12)
      point.x += (target.x - point.x) * amount
      point.y += (target.y - point.y) * amount
      point.active = target.active
      point.down = target.down
      return point
    },
  }
}
