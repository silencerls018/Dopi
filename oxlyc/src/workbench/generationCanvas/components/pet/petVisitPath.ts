import { petWalkTarget, type PetPoint, type PetRect } from './petPaths'
import { bubbleOffset, distance, PET_SIZE, type Garden } from './petStage'
import { GRIP_MOUTH } from './petGrip'

export type PetVisitPath = {
  edge: 'left' | 'right' | 'top'
  anchor: PetPoint
  path: PetPoint[]
  travel: number
}

// Keep room between the body and the first few pixels INSIDE the card.
// A toolbar or a neighbouring card can cover just the fingers.
const GRIP = 8

function docks(field: Garden, node: PetRect, padded: PetRect, edge: PetVisitPath['edge'], biting: boolean, pounce = false): PetPoint[] {
  const { bounds, raw, blocks, size } = field
  const scale = size / PET_SIZE
  const top = edge === 'top'
  const fixed = padded[edge]
  // On a zoomed-out board, both hands (under half a sprite wide) still
  // fit the top of a small card. The head only occupies empty space above.
  const inset = Math.min(pounce ? 63 * scale : size / 2 + 4, (node.right - node.left) / 2)
  if (top && pounce && node.right - node.left < 96 * scale) return []
  // Her body stays in the clear aisle. On a thumbnail only her mouth
  // needs to fit the edge, including a 12px climb between bites.
  const small = biting && (pounce || node.bottom - node.top < size + 8)
  const lo = top ? Math.max(bounds.left, node.left + inset)
    : Math.max(bounds.top, node.top + (small ? (GRIP_MOUTH + 24) * scale : size + 4))
  const hi = top ? Math.min(bounds.right, node.right - inset)
    : Math.min(bounds.bottom, node.bottom + (small ? (GRIP_MOUTH - 12) * scale : -4))
  if (lo > hi || (top ? fixed < bounds.top || fixed > bounds.bottom : fixed < bounds.left || fixed > bounds.right)) return []

  // Project blockers onto the edge. Keep exact boundaries legal, as in petLanding.
  const spans: [number, number][] = []
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i], b = blocks[i]
    if (r === node) continue
    if (top) {
      if (r.top < node.top + GRIP && b.bottom > fixed) spans.push([b.left - (pounce ? 11 : 0), b.right + (pounce ? 11 : 0)])
    } else if (edge === 'left' ? r.left < node.left + GRIP && b.right > fixed : r.right > node.right - GRIP && b.left < fixed) {
      // A title or a pinned prompt can end flush with the thumbnail. If
      // only the fingertips reach that strip, project the moving mouth
      // instead of the whole body. Anything in the aisle still blocks it.
      if (biting && (fixed <= b.left || fixed >= b.right)) {
        spans.push([r.top + (GRIP_MOUTH - 12) * scale, r.bottom + (GRIP_MOUTH + 24) * scale])
      } else spans.push([b.top, b.bottom])
    }
  }
  const middle = (lo + hi) / 2
  let cursor = lo, first = Infinity, last = -Infinity, best = Infinity
  function gap(end: number) {
    if (cursor > end) return
    first = Math.min(first, cursor)
    last = end
    const p = Math.max(cursor, Math.min(middle, end))
    if (Math.abs(p - middle) < Math.abs(best - middle)) best = p
  }
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    gap(Math.min(hi, start))
    cursor = Math.max(cursor, end)
    if (cursor > hi) break
  }
  gap(hi)
  if (!Number.isFinite(best)) return []
  if (top) return [{ x: best, y: fixed }]
  const centre = { x: fixed, y: best }
  if (pounce) return [{ x: fixed, y: first }, centre, { x: fixed, y: last }]
  // A speech bubble may fit just above the top corner when the gap
  // between adjacent cards is only wide enough for the character.
  return best > first && best - first <= size ? [centre, { x: fixed, y: first }] : [centre]
}

// The cat can flash to the other side without needing a walkable path.
// Reuse the normal clearance checks at the destination, including panels.
export function nextBiteDock(field: Garden, card: HTMLElement, current: Pick<PetVisitPath, 'edge' | 'anchor'>, hop: number) {
  const rect = field.nodes.find(node => node.element === card)
  if (!rect) return
  const padded = field.blocks[field.raw.indexOf(rect)]
  if (!padded) return
  const other = current.edge === 'left' || (current.edge === 'top' && hop % 2) ? 'right' : 'left'
  const sides = [other, other === 'left' ? 'right' : 'left'] as const
  // Come over the top once per three pounces if the title leaves room.
  const edges: PetVisitPath['edge'][] = hop % 3 === 0 ? ['top', ...sides] : [...sides, 'top']
  for (const edge of edges) {
    if (edge === 'top' && current.edge === 'top') continue
    const options = docks(field, rect, padded, edge, true, true)
    // High, low, centre. In a narrow aisle use the furthest free spot
    // on the same edge, or bounce in place when even that won't fit.
    const target = edge === 'top' ? options[0] : edge !== current.edge ? options[[0, 2, 1][hop % 3]] :
      options.sort((a, b) => distance(b, current.anchor) - distance(a, current.anchor))[0]
    if (target && distance(current.anchor, target) >= 3) return { edge, anchor: target, rect }
  }
}

function cornersOf({ left, top, right, bottom }: PetRect) {
  return [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]
}

type RouteField = Pick<Garden, 'bounds' | 'blocks'>

function route({ bounds, blocks }: RouteField, feet: PetPoint, anchor: PetPoint) {
  function clear(from: PetPoint, to: PetPoint, obstacles = blocks) {
    if (from.x === to.x && from.y === to.y) return true
    const step = petWalkTarget(bounds, obstacles, from, to)
    return step?.x === to.x && step.y === to.y
  }
  const direct = distance(feet, anchor)
  if (clear(feet, anchor)) return { path: [anchor], travel: direct }

  // Bound work even on a crowded board. Try one or two adjacent corners
  // of one obstructing card and validate each leg against ALL obstacles.
  const box = blocks.find(b => !clear(feet, anchor, [b]))
  if (!box) return
  const corners = cornersOf(box)
  const exits = corners.filter(point => clear(point, anchor))
  let best: { path: PetPoint[]; travel: number } | undefined
  for (const entry of corners) {
    if (!clear(feet, entry)) continue
    for (const exit of exits) {
      if ((entry.x !== exit.x && entry.y !== exit.y) || !clear(entry, exit)) continue
      const travel = distance(feet, entry) + distance(entry, exit) + distance(exit, anchor)
      if (!best || travel < best.travel) {
        const turns = entry === exit ? [entry] : [entry, exit]
        const path = turns.filter(p => distance(p, feet) > 0 && distance(p, anchor) > 0)
        path.push(anchor)
        best = { path, travel }
      }
    }
  }
  return best
}

/** For a long trip home, try a bounded search around multiple cards when
 * the inexpensive visit planner cannot get through. Never run this per frame. */
export function petRoute(field: RouteField, feet: PetPoint, target: PetPoint): PetPoint[] | undefined {
  const { bounds, blocks } = field
  const inside = (p: PetPoint) => p.x >= bounds.left && p.x <= bounds.right && p.y >= bounds.top && p.y <= bounds.bottom
  const clear = (p: PetPoint) => !blocks.some(b => p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom)
  if (!inside(feet) || !inside(target) || !clear(feet) || !clear(target)) return
  const simple = route(field, feet, target)
  if (simple) return simple.path

  // Rank by minimum possible detour. Cap both the points we check for
  // overlap and the size of the visibility graph on very crowded boards.
  const ranked = blocks.flatMap(cornersOf).filter(inside)
    .map(p => ({ p, detour: distance(feet, p) + distance(p, target) }))
    .sort((a, b) => a.detour - b.detour)
  const points = [target]
  for (const { p } of ranked.slice(0, 128)) {
    if (points.length >= 32) break
    if (distance(p, feet) && !points.some(q => q.x === p.x && q.y === p.y) && clear(p)) points.push(p)
  }

  // A* over visible corners. A partial stride or a sideways probe is
  // insufficient: every leg must reach the exact corner being considered.
  const pending = points.map(p => ({ p, remaining: distance(p, target), cost: Infinity, path: [] as PetPoint[] }))
  let current = { p: feet, cost: 0, path: [] as PetPoint[] }
  while (pending.length) {
    let best = Infinity, index = -1
    for (const [i, next] of pending.entries()) {
      const cost = current.cost + distance(current.p, next.p)
      if (cost < next.cost) {
        const step = petWalkTarget(bounds, blocks, current.p, next.p)
        if (step?.x === next.p.x && step.y === next.p.y) {
          next.cost = cost
          next.path = [...current.path, next.p]
        }
      }
      if (next.cost + next.remaining < best) {
        best = next.cost + next.remaining
        index = i
      }
    }
    if (index < 0) return
    current = pending.splice(index, 1)[0]
    if (current.p === target) return current.path
  }
}

/** All points are stage-local feet positions. Even a zero-distance visit ends at its anchor. */
export function findVisitPath(field: Garden, feet: PetPoint, node: PetRect, sideOnly = false, fresh = false): PetVisitPath | undefined {
  const padded = field.blocks[field.raw.indexOf(node)]
  if (!padded || !field.nodes.includes(node)) return
  if (Math.min(node.right, field.width) - Math.max(node.left, 0) < 50 ||
    Math.min(node.bottom, field.height) - Math.max(node.top, 0) < 36) return

  let best: PetVisitPath | undefined
  const detours: Pick<PetVisitPath, 'anchor' | 'edge'>[] = []
  let score = Infinity
  for (const edge of ['left', 'right', 'top'] as const) {
    if ((fresh || sideOnly) && edge === 'top') {
      if (best) return best
      // From a previous bite she may need to round several cards and
      // their toolbars. Only try the two side anchors after direct routes.
      for (const option of detours.sort((a, b) => distance(feet, a.anchor) - distance(feet, b.anchor))) {
        const path = petRoute(field, feet, option.anchor)
        if (!path) continue
        const travel = path.reduce((total, p, i) => total + distance(path[i - 1] ?? feet, p), 0)
        return { ...option, path, travel }
      }
      if (sideOnly) return
    }
    const options = docks(field, node, padded, edge, sideOnly)
    for (const anchor of options) {
      const speech = bubbleOffset(field, anchor)
      if (anchor !== options[0] && !speech) continue
      const penalty = (edge === 'top' ? field.size : 0) + (speech ? 0 : field.size * 2)
      if (distance(feet, anchor) + penalty >= score) continue
      const result = route(field, feet, anchor)
      if (!result && (fresh || sideOnly) && edge !== 'top' && anchor === options[0]) detours.push({ edge, anchor })
      if (!result || result.travel + penalty >= score) continue
      score = result.travel + penalty
      best = { edge, anchor, ...result }
      if (speech) break
    }
  }
  return best
}
