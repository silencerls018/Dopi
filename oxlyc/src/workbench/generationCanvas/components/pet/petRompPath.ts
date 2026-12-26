import { petLanding, petWalkTarget, type PetPoint } from './petPaths'
import { distance, type Garden } from './petStage'

export type RompStage = { feet: PetPoint; side: 1 | -1; chase?: PetPoint; head: boolean }

// Only Ranran scales. Leave the same amount of room for a nose or paw
// beyond the hem of her dress at every magnification.
export const rompGap = (size: number) => size * .35 + 26

// When a title or the edge of the canvas blocks the escape, the animal
// can dart between her feet and lead the chase in the other direction.
function runway({ width, size, raw }: Garden, feet: PetPoint, direction: number) {
  const pad = Math.max(size / 2 + 4, rompGap(size) + 44)
  let room = (direction > 0 ? width - feet.x : feet.x) - 2
  for (const r of raw) {
    if (feet.y <= r.top - 12 || feet.y >= r.bottom + size + 6) continue
    const edge = direction > 0 ? r.left - feet.x : feet.x - r.right
    if (edge >= 0) room = Math.min(room, edge)
  }
  const length = Math.min(166, room - pad)
  if (length >= 95) return { x: feet.x + direction * length, y: feet.y }
}

export function rompStage(field: Garden, drop: PetPoint, animal: PetPoint, spontaneous = false): RompStage | undefined {
  if (![drop.x, drop.y, animal.x, animal.y].every(Number.isFinite)) return
  const { size, raw, width } = field
  const gap = rompGap(size)
  let best: RompStage | undefined
  let score = Infinity
  for (const side of [1, -1] as const) {
    if (spontaneous && (animal.x - drop.x) * side < 0) continue
    // Project both footprints together. A clear landing for Ranran alone
    // could put the animal inside a card, or beyond the edge of the stage.
    const left = Math.max(size / 2 + 4, 44 - side * gap)
    const right = Math.max(size / 2 + 4, 44 + side * gap)
    const bounds = { ...field.bounds, left: left + 2, right: width - right - 2 }
    const blocks = raw.map(r => ({
      left: r.left - right, right: r.right + left, top: r.top - 12, bottom: r.bottom + size + 6,
    }))
    const wish = { x: animal.x - side * gap, y: animal.y }
    const feet = petLanding(bounds, blocks, wish)
    if (!feet) continue
    const shift = distance(feet, wish)
    const reach = distance(feet, drop)
    if (shift > 104 + size * .2 || reach > 120 + size * .68) continue

    // For a chance meeting, walk directly to the friend. Never move them
    // off their spot, cross a card, or run past them to find a bigger stage.
    if (spontaneous) {
      if (shift || reach > 180) continue
      const step = reach > 1 ? petWalkTarget(field.bounds, field.blocks, drop, feet) : feet
      if (step && distance(step, feet) < .01) return { feet, side, head: false }
      continue
    }

    // Reserve the jump above her hair and the space swept by the animal.
    // A low ceiling still allows a greeting on the ground.
    const top = feet.y - size * .92 - 76
    const head = top >= 4 && !raw.some(r => r.bottom > top && r.top < feet.y &&
      r.left < feet.x + right && r.right > feet.x - left)
    const chase = runway(field, feet, side) ?? runway(field, feet, -side)
    const cost = reach + 1.5 * shift - (head ? 16 : 0) - (chase ? 12 : 0)
    if (cost < score) {
      best = { feet, side, chase, head }
      score = cost
    }
  }
  return best
}
