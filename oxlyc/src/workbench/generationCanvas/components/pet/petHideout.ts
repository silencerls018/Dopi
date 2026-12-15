import { petWalkTarget, type PetPoint } from './petPaths'
import { distance, PET_SIZE, type Garden } from './petStage'

export type PetHideout = { edge: 'left' | 'right' | 'top' | 'bottom'; anchor: PetPoint }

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
      const y = Math.max(y0, Math.min(y1, feet.y))
      if (feet.x <= padded.left) add('left', padded.left, y)
      if (feet.x >= padded.right) add('right', padded.right, y)
    }
    const x0 = Math.max(bounds.left, node.left + PET_SIZE / 2 + 4), x1 = Math.min(bounds.right, node.right - PET_SIZE / 2 - 4)
    if (height >= 60 && x0 <= x1) {
      const x = Math.max(x0, Math.min(x1, feet.x))
      if (feet.y <= padded.top) add('top', x, padded.top)
      if (feet.y >= padded.bottom) add('bottom', x, padded.bottom)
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
