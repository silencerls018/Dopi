/** Stage-local CSS pixels, measured at the centre of the pet's feet.
 * The caller has already padded the obstacles and inset the usable stage. */
export type PetPoint = { x: number; y: number }
export type PetRect = { left: number; top: number; right: number; bottom: number }

function valid(rect: PetRect) {
  return rect.left < rect.right && rect.top < rect.bottom &&
    Number.isFinite(rect.left) && Number.isFinite(rect.top) && Number.isFinite(rect.right) && Number.isFinite(rect.bottom)
}

function clamp(bounds: PetRect, point: PetPoint): PetPoint {
  return {
    x: Math.max(bounds.left, Math.min(bounds.right, point.x)),
    y: Math.max(bounds.top, Math.min(bounds.bottom, point.y)),
  }
}

function inside(point: PetPoint, box: PetRect) {
  return point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom
}

// As the sweep crosses a rectangle, cover or uncover its rows. Each range
// caches its nearest free row, so overlapping cards cost O(log n) per edge.
function freeRows(rows: number[], desiredY: number) {
  const coverage = new Int32Array(rows.length * 4)
  const nearest = new Float64Array(rows.length * 4)
  function update(box?: PetRect, delta = 0, index = 1, lo = 0, hi = rows.length - 1) {
    if (box && (rows[lo] >= box.bottom || rows[hi] <= box.top)) return
    if (box && rows[lo] > box.top && rows[hi] < box.bottom) {
      coverage[index] += delta
    } else if (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      update(box, delta, index * 2, lo, mid)
      update(box, delta, index * 2 + 1, mid + 1, hi)
    }
    if (coverage[index]) nearest[index] = Infinity
    else if (lo === hi) nearest[index] = rows[lo]
    else {
      const a = nearest[index * 2], b = nearest[index * 2 + 1]
      nearest[index] = Math.abs(a - desiredY) <= Math.abs(b - desiredY) ? a : b
    }
  }
  update()
  return { update, closest: () => nearest[1] }
}

/** Project a drop onto the nearest free spot, even between overlapping nodes.
 * Padded edges can touch. No pixel grid, repeated random drops or DOM reads. */
export function petLanding(bounds: PetRect, blocks: readonly PetRect[], desired: PetPoint): PetPoint | null {
  if (!valid(bounds) || !Number.isFinite(desired.x) || !Number.isFinite(desired.y)) return null
  const anchor = clamp(bounds, desired)
  if (!blocks.some(box => inside(anchor, box))) return anchor

  // Between successive edges, the available intervals are constant. Only
  // their endpoints and the projection of the requested point can be optimal.
  const xs = new Set([bounds.left, bounds.right, anchor.x])
  const ys = new Set([bounds.top, bounds.bottom, anchor.y])
  const boxes = blocks.filter(b => valid(b) && b.left < bounds.right && b.right > bounds.left &&
    b.top < bounds.bottom && b.bottom > bounds.top)
  for (const b of boxes) {
    if (b.left > bounds.left) xs.add(b.left)
    if (b.right < bounds.right) xs.add(b.right)
    if (b.top > bounds.top) ys.add(b.top)
    if (b.bottom < bounds.bottom) ys.add(b.bottom)
  }
  const rows = freeRows([...ys].sort((a, b) => a - b), desired.y)
  const starts = boxes.sort((a, b) => a.left - b.left)
  const ends = [...boxes].sort((a, b) => a.right - b.right)
  let start = 0, end = 0, shortest = Infinity
  let best: PetPoint | null = null
  for (const x of [...xs].sort((a, b) => a - b)) {
    while (start < starts.length && starts[start].left < x) rows.update(starts[start++], 1)
    while (end < ends.length && ends[end].right <= x) rows.update(ends[end++], -1)
    const y = rows.closest()
    const distance = (desired.x - x) ** 2 + (desired.y - y) ** 2
    if (distance < shortest) {
      best = { x, y }
      shortest = distance
    }
  }
  return best
}

// Clip the entire segment against each open rectangle. Endpoint checks
// alone let a pet cross a narrow node on its way to an empty destination.
function straightWalk(from: PetPoint, to: PetPoint, blocks: readonly PetRect[]): PetPoint {
  const dx = to.x - from.x, dy = to.y - from.y
  let limit = 1
  for (const b of blocks) {
    if (Math.max(from.x, to.x) <= b.left || Math.min(from.x, to.x) >= b.right ||
      Math.max(from.y, to.y) <= b.top || Math.min(from.y, to.y) >= b.bottom) continue
    const enterX = dx ? ((dx > 0 ? b.left : b.right) - from.x) / dx : -Infinity
    const enterY = dy ? ((dy > 0 ? b.top : b.bottom) - from.y) / dy : -Infinity
    const leaveX = dx ? ((dx > 0 ? b.right : b.left) - from.x) / dx : Infinity
    const leaveY = dy ? ((dy > 0 ? b.bottom : b.top) - from.y) / dy : Infinity
    const enter = Math.max(0, enterX, enterY)
    if (enter < Math.min(limit, leaveX, leaveY)) limit = enter
  }
  if (limit === 1) return to
  // Stay fractionally short of first contact to absorb floating point error.
  const t = Math.max(0, limit - 1e-6)
  return { x: from.x + dx * t, y: from.y + dy * t }
}

// Reflect the step at the edge instead of clamping it to a corner. Identical
// corner coordinates would keep sending a wandering pet around the same loop.
function roam(position: number, delta: number, min: number, max: number) {
  const step = Math.sign(delta) * Math.min(Math.abs(delta), (max - min) / 2)
  const next = position + step
  return next < min || next > max ? position - step : next
}

/** Plan one straight stride. Re-land first if the viewport moved under the pet. */
export function petWalkTarget(
  bounds: PetRect,
  blocks: readonly PetRect[],
  from: PetPoint,
  preferred?: PetPoint,
): PetPoint | null {
  if (!valid(bounds) || !Number.isFinite(from.x) || !Number.isFinite(from.y) ||
    from.x < bounds.left || from.x > bounds.right || from.y < bounds.top || from.y > bounds.bottom ||
    blocks.some(box => inside(from, box))) return null

  // Vary direction and stride with the current foot position, without a timer
  // or shared random state. Favour lateral strolls over steep vertical jumps.
  const phase = from.x * 127.1 + from.y * 311.7
  const stride = 136 + Math.sin(phase) * 54
  const hasGoal = preferred && Number.isFinite(preferred.x) && Number.isFinite(preferred.y)
  const goal = hasGoal
    ? clamp(bounds, preferred)
    : {
        x: roam(from.x, Math.cos(phase) * stride, bounds.left, bounds.right),
        y: roam(from.y, Math.sin(phase) * stride * .55, bounds.top, bounds.bottom),
      }
  if (goal.x === from.x && goal.y === from.y) return null
  const direct = straightWalk(from, goal, blocks)
  if (hasGoal && direct.x === goal.x && direct.y === goal.y) return direct
  if (Math.hypot(direct.x - from.x, direct.y - from.y) >= 8) return direct

  // A wall is immediately in front. Probe a fixed number of alternatives,
  // including the four axes so a narrow horizontal/vertical passage works.
  let best: PetPoint | null = null
  let shortest = Infinity
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 8
    const target = clamp(bounds, {
      x: from.x + (i % 8 === 4 ? 0 : Math.cos(angle) * stride),
      y: from.y + (i % 8 === 0 ? 0 : Math.sin(angle) * stride * .55),
    })
    const next = straightWalk(from, target, blocks)
    if (Math.hypot(next.x - from.x, next.y - from.y) < 8) continue
    const distance = (goal.x - next.x) ** 2 + (goal.y - next.y) ** 2
    if (distance < shortest) {
      shortest = distance
      best = next
    }
  }
  return best
}
