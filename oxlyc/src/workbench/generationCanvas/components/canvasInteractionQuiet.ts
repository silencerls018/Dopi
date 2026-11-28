// Keep optional renderer work out of pointer gestures and rapid gesture handoffs.
const pointers = new Set<number>()
let quietUntil = 0
const QUIET_MS = 200
// Portals are outside the stage DOM, but their scroll/press gestures have the
// same priority over optional preview extraction as a canvas gesture.
const INTERACTION_SURFACES = '.generation-canvas-v2__stage, [data-mention-list], [data-asset-browser-scroll], [data-canvas-pointer-lock="true"], [data-canvas-wheel-lock="true"]'

export function canvasInteractionBusy(): boolean {
  return pointers.size > 0 || Date.now() < quietUntil
}

export function trackCanvasInteractions(): () => void {
  const down = (event: PointerEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest(INTERACTION_SURFACES)) return
    pointers.add(event.pointerId)
    quietUntil = Date.now() + QUIET_MS
  }
  const up = (event: PointerEvent) => {
    if (pointers.delete(event.pointerId)) quietUntil = Date.now() + QUIET_MS
  }
  const wheel = (event: WheelEvent) => {
    if (event.target instanceof Element && event.target.closest(INTERACTION_SURFACES)) quietUntil = Date.now() + QUIET_MS
  }
  const reset = () => { pointers.clear(); quietUntil = Date.now() + QUIET_MS }
  document.addEventListener('pointerdown', down, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
  window.addEventListener('blur', reset)
  document.addEventListener('wheel', wheel, { capture: true, passive: true })
  return () => {
    document.removeEventListener('pointerdown', down, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', up, true)
    window.removeEventListener('blur', reset)
    document.removeEventListener('wheel', wheel, true)
    reset()
  }
}

export function afterCanvasInteraction(callback: () => void, delay = QUIET_MS): () => void {
  const run = () => {
    if (canvasInteractionBusy()) { timer = setTimeout(run, QUIET_MS); return }
    callback()
  }
  let timer = setTimeout(run, delay)
  return () => clearTimeout(timer)
}
