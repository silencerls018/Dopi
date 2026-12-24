import { GRID, RIG_SIZE } from './petSkin'

// 308 units across the drawing, with an extra 28 above a walking character.
// Only the cheek sheet and the vector parts of a stride have detail above 308.
export const CELL = 308
export const MAX_DETAIL = GRID * 10

export function rasterSize(physicalWidth: number, ceiling = CELL) {
  // Leave a little room for rotation. Whole samples per mesh interval keep
  // the joint positions and the walking canvas aspect ratio exact.
  return Math.max(RIG_SIZE, Math.min(ceiling, Math.ceil(physicalWidth * 1.2 / GRID) * GRID))
}

/** Measure the button, never the 98px child that the figure scales. The
 * device pixel box follows screen changes without layout reads during motion. */
export function watchPetResolution(actor: HTMLElement, signal: AbortSignal, changed: () => void) {
  let width = (parseFloat(actor.style.width) || actor.offsetWidth) * window.devicePixelRatio
  const update = (next: number) => {
    if (signal.aborted || next <= 0 || !Number.isFinite(next)) return
    const redraw = rasterSize(next, MAX_DETAIL) !== rasterSize(width, MAX_DETAIL)
    width = next
    if (redraw) changed()
  }
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return
    // A scaled webview may report the host's physical box at 1x even
    // though it is composited at 2x. Keep enough pixels for both.
    update(Math.max(entry.devicePixelContentBoxSize?.[0]?.inlineSize ?? 0,
      Math.round(entry.contentRect.width * window.devicePixelRatio)))
  })
  if (typeof ResizeObserverEntry !== 'undefined' && 'devicePixelContentBoxSize' in ResizeObserverEntry.prototype) {
    observer.observe(actor, { box: 'device-pixel-content-box' })
  } else {
    observer.observe(actor)
    window.addEventListener('resize', () => update(actor.offsetWidth * window.devicePixelRatio), { signal })
  }
  signal.addEventListener('abort', () => observer.disconnect(), { once: true })
  return (ceiling = CELL) => rasterSize(width, ceiling)
}
