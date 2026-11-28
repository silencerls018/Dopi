type Point = { x: number; y: number }
type Viewport = { zoom: number; offset: Point }

/** Shared viewport animation: nodes, edges and background consume the same values.
 * Retarget from the displayed position but accumulate wheel input against the target.
 * No timers/frames remain after settling or cancellation. */
export function createSmoothCanvasZoom(options: {
  read: () => Viewport
  write: (viewport: Viewport) => void
  requestFrame: (callback: (time: number) => void) => number
  cancelFrame: (id: number) => void
}) {
  let frame: number | null = null
  let target: Viewport | null = null
  const cancel = () => {
    if (frame !== null) options.cancelFrame(frame)
    frame = null
    target = null
  }
  const zoom = (factor: number, point: Point) => {
    const base = target ?? options.read()
    const nextZoom = Math.min(3, Math.max(.2, base.zoom * factor))
    const next = {
      zoom: nextZoom,
      offset: {
        x: point.x - (point.x - base.offset.x) * nextZoom / base.zoom,
        y: point.y - (point.y - base.offset.y) * nextZoom / base.zoom,
      },
    }
    cancel()
    const start = options.read()
    if (next.zoom === start.zoom && next.offset.x === start.offset.x && next.offset.y === start.offset.y) return
    target = next
    let began: number | null = null
    const step = (time: number) => {
      if (began === null) began = time
      const progress = Math.min(1, (time - began) / 160)
      const blend = 1 - (1 - progress) ** 3
      options.write({
        zoom: start.zoom + (next.zoom - start.zoom) * blend,
        offset: {
          x: start.offset.x + (next.offset.x - start.offset.x) * blend,
          y: start.offset.y + (next.offset.y - start.offset.y) * blend,
        },
      })
      if (progress < 1) frame = options.requestFrame(step)
      else { frame = null; target = null }
    }
    frame = options.requestFrame(step)
  }
  return { zoom, cancel }
}
