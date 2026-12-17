import { petWalkTarget, type PetPoint } from './petPaths'
import { distance, PET_SIZE, type Garden } from './petStage'
import { findVisitPath } from './petVisitPath'

export type PetHideout = { edge: 'left' | 'right' | 'top' | 'bottom'; anchor: PetPoint }
export type NodeHideout = PetHideout & { card: HTMLElement; path: PetPoint[] }

// Check the whole strip to the physical rim, including the few pixels beyond
// the walking bounds where a hand or a foot will touch the glass.
export function canvasRim({ bounds, raw, width, height }: Garden, { x, y }: PetPoint): PetHideout | undefined {
  const gap = Math.min(x - bounds.left, bounds.right - x, y - bounds.top, bounds.bottom - y)
  if (gap < 0 || gap > 40) return
  const edge = gap === x - bounds.left ? 'left' : gap === bounds.right - x ? 'right'
    : gap === y - bounds.top ? 'top' : 'bottom'
  const side = edge === 'left' || edge === 'right'
  const anchor = side ? { x: bounds[edge], y } : { x, y: bounds[edge] }
  const left = edge === 'left' ? 0 : x - PET_SIZE / 2 - 4
  const right = edge === 'right' ? width : x + PET_SIZE / 2 + 4
  const top = edge === 'top' ? 0 : y - PET_SIZE - 6
  const bottom = edge === 'bottom' ? height : y + 12
  if (raw.some(r => r.left < right && r.right > left && r.top < bottom && r.bottom > top)) return
  return { edge, anchor }
}

/**
 * Approach only the outside of a real node. The reveal animation clips at
 * that edge, so the button and the path both stay fully on unoccupied canvas.
 */
export function findPetHideout(field: Garden, feet: PetPoint, random: number): PetHideout | undefined {
  const { raw, blocks, bounds } = field
  const nodes = new Set(field.nodes)
  const candidates: Array<PetHideout & { travel: number }> = []
  function add(edge: PetHideout['edge'], x: number, y: number) {
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return
    const anchor = { x, y }
    const travel = distance(feet, anchor)
    if (travel >= 10 && travel <= 240) candidates.push({ edge, anchor, travel })
  }
  // Already at the edge? Shuffle along it before hiding again. Keep both
  // directions in the draw and validate the entire stride as usual.
  function along(edge: PetHideout['edge'], fixed: number, low: number, high: number) {
    const side = edge === 'left' || edge === 'right'
    const start = side ? feet.y : feet.x
    const at = Math.max(low, Math.min(high, start))
    const offer = (v: number) => side ? add(edge, fixed, v) : add(edge, v, fixed)
    if (Math.abs((side ? feet.x : feet.y) - fixed) < 1 && Math.abs(start - at) < 1) {
      if (at - low >= 36) offer(Math.max(low, at - 84))
      if (high - at >= 36) offer(Math.min(high, at + 84))
    } else offer(at)
  }

  // nodes is a subset of raw. Use its matching padded block so the anchor
  // tracks exactly the same clearances as ordinary walking and drag/drop.
  for (let i = 0; i < raw.length; i++) {
    const node = raw[i]
    if (!nodes.has(node)) continue
    const padded = blocks[i]
    const width = Math.min(node.right, field.width) - Math.max(node.left, 0)
    const height = Math.min(node.bottom, field.height) - Math.max(node.top, 0)
    const y0 = Math.max(bounds.top, node.top + PET_SIZE + 4), y1 = Math.min(bounds.bottom, node.bottom - 4)
    if (width >= 60 && y0 <= y1) {
      if (feet.x <= padded.left) along('left', padded.left, y0, y1)
      if (feet.x >= padded.right) along('right', padded.right, y0, y1)
    }
    const x0 = Math.max(bounds.left, node.left + PET_SIZE / 2 + 4), x1 = Math.min(bounds.right, node.right - PET_SIZE / 2 - 4)
    if (height >= 60 && x0 <= x1) {
      if (feet.y <= padded.top) along('top', padded.top, x0, x1)
      if (feet.y >= padded.bottom) along('bottom', padded.bottom, x0, x1)
    }
  }
  // Bound collision work in dense projects. A partial step or a detour would
  // leave her peeking from thin air, so require exact arrival at this edge.
  candidates.sort((a, b) => a.travel - b.travel)
  const options: PetHideout[] = []
  for (const { edge, anchor } of candidates.slice(0, 8)) {
    const to = petWalkTarget(bounds, blocks, feet, anchor)
    if (to?.x === anchor.x && to.y === anchor.y) options.push({ edge, anchor })
    if (options.length === 3) break
  }
  if (!options.length) return
  return options[Math.max(0, Math.min(options.length - 1, Math.floor(random * options.length)))]
}

// Recheck the actual edge at arrival and on layout changes. A valid
// standing position alone says nothing about whether the cover is still there.
export function atCover(field: Garden, { anchor, edge }: PetHideout, card?: HTMLElement) {
  const side = edge === 'left' || edge === 'right'
  for (let i = 0; i < field.raw.length; i++) {
    const node: Garden['nodes'][number] = field.raw[i]
    if (!node.element || (card && node.element !== card)) continue
    if (Math.abs((side ? anchor.x : anchor.y) - field.blocks[i][edge]) > 1) continue
    const fits = side ? node.top <= anchor.y - PET_SIZE && node.bottom >= anchor.y
      : node.left <= anchor.x - PET_SIZE / 2 && node.right >= anchor.x + PET_SIZE / 2
    if (fits) return node.element
  }
}

export function planHideout(field: Garden, feet: PetPoint, roll: number): NodeHideout | undefined {
  const nearby = findPetHideout(field, feet, roll)
  const card = nearby && atCover(field, nearby)
  if (nearby && card) return { ...nearby, card, path: [nearby.anchor] }

  // Between rounds she can already be touching the right edge, or a
  // toolbar may require a detour. Reuse the normal bounded visit planner.
  const gap = (r: Garden['nodes'][number]) => Math.hypot(
    Math.max(0, r.left - feet.x, feet.x - r.right), Math.max(0, r.top - feet.y, feet.y - r.bottom))
  const nodes = field.nodes.filter(r => r.element && r.right - r.left >= 60 && r.bottom - r.top >= 60)
  for (const node of nodes.sort((a, b) => gap(a) - gap(b)).slice(0, 4)) {
    const trip = findVisitPath(field, feet, node)
    if (trip && atCover(field, trip, node.element)) {
      return { card: node.element!, edge: trip.edge, anchor: trip.anchor, path: trip.path }
    }
  }
}
