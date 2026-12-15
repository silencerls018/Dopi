import { petWalkTarget, type PetPoint } from './petPaths'
import { distance, type Garden } from './petStage'
import { canvasRim, type PetHideout } from './petHideout'
import { petRoute } from './petVisitPath'

// Short strides near the garden can leave the far side of a row of cards
// undiscovered. Occasionally try a route to a less recently visited edge.
export function exploreRim(field: Garden, feet: PetPoint, last: ReadonlyMap<PetHideout['edge'], number>, now: number) {
  const { bounds: b } = field
  const edges: PetHideout['edge'][] = ['left', 'top', 'bottom', 'right']
  const since = (edge: PetHideout['edge']) => now - (last.get(edge) ?? 0)
  for (const edge of edges.sort((a, b) => since(b) - since(a))) {
    if (last.has(edge) && since(edge) < 120000) continue
    for (const f of [.5, .25, .75]) {
      const point = edge === 'left' || edge === 'right'
        ? { x: b[edge], y: b.top + f * (b.bottom - b.top) }
        : { x: b.left + f * (b.right - b.left), y: b[edge] }
      if (canvasRim(field, point)?.edge !== edge || distance(feet, point) < 100) continue
      const path = petRoute(field, feet, point)
      if (path) return path
      break
    }
  }
}

/** One uninterrupted walk in stage pixels. All candidates, including a
 * return to the garden, must have a clear path for the entire stride. */
export function roamTarget(field: Garden, feet: PetPoint, step: number, roll: number, pointer?: PetPoint): PetPoint | undefined {
  const { bounds, blocks, home } = field
  const nearHome = home && distance(feet, home) < 58
  let goal: PetPoint | undefined
  if (step === 1 && nearHome) {
    const direction = feet.x > field.width / 2 ? -1 : 1
    goal = { x: feet.x + direction * 270, y: feet.y - 18 }
  } else if (step % 8 === 0 && home && !nearHome) {
    goal = home
  } else if (pointer && roll < .12 && distance(pointer, feet) > 160) {
    goal = { x: pointer.x + (pointer.x < feet.x ? 96 : -96), y: pointer.y + 44 }
  }

  // On compact canvases, a desktop-sized stride would clip to a corner
  // almost every time. Leave room for shorter walks through the centre.
  const reach = Math.min(440, Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top) * .6)
  let best: PetPoint | undefined
  let longest = 18
  function tryWalk(to: PetPoint) {
    const target = petWalkTarget(bounds, blocks, feet, to)
    if (!target) return
    const length = distance(feet, target)
    if (length <= 18) return
    if (length > longest) {
      best = target
      longest = length
    }
    if (length >= reach * .4 || distance(target, to) < 1) return target
  }
  if (goal) {
    const ratio = Math.min(1, reach / distance(feet, goal))
    const target = tryWalk({ x: feet.x + (goal.x - feet.x) * ratio, y: feet.y + (goal.y - feet.y) * ratio })
    if (target) return target
  }

  // A clipped stride can reach a real edge. On the next walk favour
  // heading back inside, unless a narrow lane is the only clear route.
  const atEdge = ({ x, y }: PetPoint) => Math.min(x - bounds.left, bounds.right - x, y - bounds.top, bounds.bottom - y) < 40
  const leavingEdge = atEdge(feet)
  const stride = reach * (.52 + Math.random() * .48)
  const heading = Math.random() * 2 * Math.PI
  for (let turn = 0; turn < 4; turn++) {
    const angle = heading + turn * Math.PI / 2
    const target = tryWalk({ x: feet.x + Math.cos(angle) * stride, y: feet.y + Math.sin(angle) * stride * .8 })
    if (target && (!leavingEdge || !atEdge(target))) return target
  }
  return best
}
