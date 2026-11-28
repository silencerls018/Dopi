export type CanvasViewport = { zoom: number; offset: { x: number; y: number } }
export type CanvasViewportSource = {
  read: () => CanvasViewport
  subscribe: (listener: () => void) => () => void
}

/** The camera paints on every input frame. React reconciles at most every 64ms,
 * except large jumps which must refresh culling immediately (320px overscan). */
export function createCanvasViewportCommitter(initial: CanvasViewport, paint: (view: CanvasViewport) => void, publish: (view: CanvasViewport) => void) {
  let current = initial
  let published = initial
  const listeners = new Set<() => void>()
  const notify = () => { for (const listener of listeners) listener() }
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
  const flush = () => {
    cancel()
    if (current === published) return
    published = current
    publish(current)
  }
  return {
    read: () => current,
    // Imperative background layers share the DOM camera, not the React snapshot.
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    set(update: CanvasViewport | ((view: CanvasViewport) => CanvasViewport)) {
      const next = typeof update === 'function' ? update(current) : update
      if (!Number.isFinite(next.zoom) || next.zoom <= 0 || !Number.isFinite(next.offset.x) || !Number.isFinite(next.offset.y)) return
      if (next.zoom === current.zoom && next.offset.x === current.offset.x && next.offset.y === current.offset.y) return
      current = next
      paint(next)
      notify()
      const ratio = next.zoom / published.zoom
      if (Math.abs(next.offset.x - published.offset.x) >= 128 || Math.abs(next.offset.y - published.offset.y) >= 128 || ratio > 1.15 || ratio < 1 / 1.15) flush()
      else if (timer === undefined) timer = setTimeout(flush, 64)
    },
    flush,
    cancel,
    reset(view: CanvasViewport) { cancel(); current = published = view; paint(view); notify(); publish(view) },
  }
}
