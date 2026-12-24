import { petLanding, petWalkTarget, type PetPoint, type PetRect } from './petPaths'
import { distance, type Garden } from './petStage'
import { petRoute } from './petVisitPath'

// The dog's 82 × 68 hit box is anchored at the middle of its paws. Reuse the
// unzoomed snapshot that Ranran already measured, with room for a small hop.
const side = 44
const head = 76
const paws = 14
type Ground = Pick<Garden, 'bounds' | 'blocks'>

function ground({ width, height, raw }: Garden, left = side, right = side): Ground {
  return {
    bounds: { left, right: width - right, top: head, bottom: height - paws },
    blocks: raw.map(r => ({
      left: r.left - right, right: r.right + left, top: r.top - paws, bottom: r.bottom + head,
    })),
  }
}

export function puppyLanding(field: Garden, wish: PetPoint) {
  const { bounds, blocks } = ground(field)
  return petLanding(bounds, blocks, wish) ?? undefined
}

// Reserve the garden's left keepsake and the bunny's mailbox on the right.
// The chain protrudes towards the flowers. A landscape that's too tight on
// both sides can still have a safe spot just above or below the bed.
export function puppyHome(field: Garden, hasProp = false, near?: PetPoint): PetPoint | undefined {
  const home = field.home ?? near
  if (!home) return
  // Flower bed radius 79, stake offset 55, button radius 16, plus 2px.
  // The entire flower bed, including the side used to call Ranran, stays live.
  const gap = (room: number) => Math.max(field.size / 2 + 73,
    hasProp ? 177 : Math.max(139, Math.min(152, room - 50)))
  const left = home.x - gap(home.x)
  const right = home.x + gap(field.width - home.x)
  const reserved = { left, right, top: home.y - field.size - 16, bottom: home.y + 102 }
  let fallback: PetPoint | undefined
  for (const west of [true, false]) {
    const { bounds, blocks } = west ? ground(field, 50, 72) : ground(field, 72, 50)
    // Prefer the garden to a more distant opening on the canvas.
    bounds.left = Math.max(bounds.left, west ? left - 28 : home.x)
    bounds.right = Math.min(bounds.right, west ? home.x : right + 28)
    bounds.top = Math.max(bounds.top, home.y - field.size - 46)
    bounds.bottom = Math.min(bounds.bottom, home.y + 124)
    const spot = petLanding(bounds, [...blocks, reserved], { x: west ? left : right, y: home.y + 12 })
    if (!spot) continue
    if (Math.abs(home.y - spot.y) < 76) return spot
    if (!fallback || distance(home, spot) < distance(home, fallback)) fallback = spot
  }
  if (fallback) return fallback

  // A large node or toolbar may leave just enough room for Ranran.
  // Check the rest of the canvas before folding the dog into her portrait.
  for (const west of [true, false]) {
    const { bounds, blocks } = west ? ground(field, 50, 72) : ground(field, 72, 50)
    if (west) bounds.right = Math.min(bounds.right, home.x)
    else bounds.left = Math.max(bounds.left, home.x)
    const spot = petLanding(bounds, [...blocks, reserved], home)
    if (spot && (!fallback || distance(home, spot) < distance(home, fallback))) fallback = spot
  }
  return fallback
}

function clear({ bounds, blocks }: Ground, p: PetPoint) {
  return p.x >= bounds.left && p.x <= bounds.right && p.y >= bounds.top && p.y <= bounds.bottom &&
    !blocks.some(b => p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom)
}

function straight({ bounds, blocks }: Ground, from: PetPoint, to: PetPoint) {
  const step = petWalkTarget(bounds, blocks, from, to)
  return step?.x === to.x && step.y === to.y
}

function route(map: Ground, from: PetPoint, to: PetPoint) {
  if (map.blocks.length <= 128) return petRoute(map, from, to)
  // On a dense overview keep the work linear. Prefer resting to forcing a
  // route through a card, even if a more expensive search could find a gap.
  if (!clear(map, from) || !clear(map, to)) return
  if (!distance(from, to) || straight(map, from, to)) return [to]
  for (const bend of [{ x: from.x, y: to.y }, { x: to.x, y: from.y }]) {
    if (straight(map, from, bend) && straight(map, bend, to)) return [bend, to]
  }
}

export function puppyRoute(field: Garden, from: PetPoint, to: PetPoint) {
  return route(ground(field), from, to)
}

export function puppyRoam(field: Garden, from: PetPoint, random = Math.random): PetPoint[] | undefined {
  const map = ground(field)
  const { bounds, blocks } = map
  if (!clear(map, from)) return
  const w = bounds.right - bounds.left, h = bounds.bottom - bounds.top
  const dash = random() < .72
  const stride = dash ? Math.max(w, h) * .8 : 95 + 98 * random()
  const angle = random() * Math.PI * 2
  let best: PetPoint | undefined
  let longest = 24
  // A sprint may round a corner and reach the opposite side. Short walks
  // and failed sprints use clipped steps to explore the available aisles.
  for (let i = 0; i < 8; i++) {
    const turn = angle + i * 2.4
    const wish = {
      x: Math.max(bounds.left, Math.min(bounds.right, from.x + Math.cos(turn) * stride)),
      y: Math.max(bounds.top, Math.min(bounds.bottom, from.y + Math.sin(turn) * stride * .8)),
    }
    if (dash && i < 2 && distance(from, wish) > stride * .45 && clear(map, wish)) {
      const path = route(map, from, wish)
      if (path) return path
    }
    const step = petWalkTarget(bounds, blocks, from, wish)
    if (!step) continue
    const length = distance(from, step)
    if (length <= longest) continue
    if (length >= stride * .6) return [step]
    best = step
    longest = length
  }
  return best && [best]
}

type Node = Garden['nodes'][number]
type Dock = { node: Node; left: boolean; to: PetPoint }

function available(node: Node) {
  const card = node.element
  return card?.dataset.nodeId && card.dataset.selected !== 'true' &&
    (!card.dataset.status || card.dataset.status === 'idle' || card.dataset.status === 'success') &&
    !card.matches(':hover,:focus-within')
}

// Keep the whole button in the aisle. Only the illustrated muzzle reaches
// the card, 32 px above the paws and clear of the central connection port.
function docks(node: PetRect, map: Ground) {
  const mid = (node.top + node.bottom) / 2
  const low = Math.min(node.bottom - 16, map.bounds.bottom - 32)
  const high = Math.max(node.top + 16, map.bounds.top - 32)
  return [Math.min(low, mid + 78), Math.max(high, mid - 78)]
    .filter(y => y >= high && y <= low && Math.abs(y - mid) >= 50)
}

export function puppyNodeVisit(field: Garden, from: PetPoint, random = Math.random) {
  const map = ground(field)
  if (!clear(map, from)) return
  const { nodes } = field
  const start = Math.floor(random() * nodes.length)
  const detours: Dock[] = []
  let checked = 0
  for (let i = 0; i < nodes.length && checked < 8; i++) {
    const node = nodes[(start + i) % nodes.length]
    if (Math.min(node.right, field.width) - Math.max(0, node.left) < 48 || !available(node)) continue
    const mouths = docks(node, map)
    if (!mouths.length) continue
    checked++
    const nearer = from.x > (node.left + node.right) / 2
    for (const left of [nearer, !nearer]) {
      const x = left ? node.right + side : node.left - side
      for (const mouth of mouths) {
        const to = { x, y: mouth + 32 }
        if (!clear(map, to)) continue
        if (straight(map, from, to) || !distance(from, to)) return { path: [to], node, left }
        detours.push({ node, left, to })
        break
      }
    }
  }
  for (const { node, left, to } of detours.sort((a, b) => distance(from, a.to) - distance(from, b.to)).slice(0, 2)) {
    const path = route(map, from, to)
    if (path) return { path, node, left }
  }
}
