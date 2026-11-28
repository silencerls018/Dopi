import type { InsertionViewport } from './insertionViewport'

type Point = { x: number; y: number }
type Rect = Point & { width: number; height: number }

/** Keep the whole footprint visible when it fits; otherwise keep its top-left controls visible. */
export function visibleInsertionPosition(base: Point, size: { width: number; height: number }, occupied: readonly Rect[], view: InsertionViewport): Point {
  const right = view.x + Math.max(0, view.width - size.width)
  const bottom = view.y + Math.max(0, view.height - size.height)
  const clamp = (point: Point) => ({ x: Math.max(view.x, Math.min(right, point.x)), y: Math.max(view.y, Math.min(bottom, point.y)) })
  const anchor = clamp(base)
  const nearby = occupied.filter(box => box.x < view.x + view.width && box.x + box.width > view.x && box.y < view.y + view.height && box.y + box.height > view.y)
  const candidates = [anchor]
  // Include obstacle edges so narrow gaps aren't missed by the regular sampling grid.
  for (const box of nearby) {
    candidates.push(
      clamp({ x: box.x + box.width, y: anchor.y }), clamp({ x: box.x - size.width, y: anchor.y }),
      clamp({ x: anchor.x, y: box.y + box.height }), clamp({ x: anchor.x, y: box.y - size.height }),
    )
  }
  for (let row = 0; row <= 8; row++) for (let col = 0; col <= 8; col++) {
    candidates.push({ x: view.x + (right - view.x) * col / 8, y: view.y + (bottom - view.y) * row / 8 })
  }
  const distance = (point: Point) => (point.x - anchor.x) ** 2 + (point.y - anchor.y) ** 2
  candidates.sort((a, b) => distance(a) - distance(b))
  let best = anchor, leastOverlap = Infinity
  for (const candidate of candidates) {
    const overlap = nearby.reduce((sum, box) => sum
      + Math.max(0, Math.min(candidate.x + size.width, box.x + box.width) - Math.max(candidate.x, box.x))
      * Math.max(0, Math.min(candidate.y + size.height, box.y + box.height) - Math.max(candidate.y, box.y)), 0)
    if (overlap === 0) return candidate
    if (overlap < leastOverlap) { leastOverlap = overlap; best = candidate }
  }
  return best
}
