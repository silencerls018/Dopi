type PathPoint = { x: number; y: number; distance: number }
export type FlowPath = { length: number; points: PathPoint[]; phase: number }

export function measureStrand(strand: readonly { x: number; y: number }[], phase: number): FlowPath {
  let length = 0
  const points = strand.map((p, i) => {
    if (i) length += Math.hypot(p.x - strand[i - 1].x, p.y - strand[i - 1].y)
    return { ...p, distance: length }
  })
  return { points, length, phase }
}

export function pointAlongFlow(track: Pick<FlowPath, 'points' | 'length'>, distance: number) {
  const { points, length } = track
  if (distance <= 0) return { ...points[0], index: 0 }
  if (distance >= length) return { ...points[points.length - 1], index: points.length - 1 }
  let lo = 0, hi = points.length - 1
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].distance <= distance) lo = mid
    else hi = mid
  }
  const a = points[lo], b = points[hi]
  const fraction = (distance - a.distance) / (b.distance - a.distance)
  return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction, index: lo }
}

// Look a few pixels to either side to keep the tangent continuous at sample
// boundaries. Distance runs from the output port to the input, even in reverse.
export function flowFrame(path: FlowPath, distance: number, step: number) {
  const p = pointAlongFlow(path, distance)
  const a = pointAlongFlow(path, distance - step), b = pointAlongFlow(path, distance + step)
  const dx = b.x - a.x, dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  return { x: p.x, y: p.y, tx: length ? dx / length : 1, ty: length ? dy / length : 0 }
}
