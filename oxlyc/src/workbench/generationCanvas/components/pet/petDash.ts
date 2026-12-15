import { petWalkTarget, type PetPoint } from './petPaths'
import { distance, PET_SIZE, type Garden } from './petStage'

// A stride ends at the padded edge. Only a nose-on stop near a real card or
// the outside of the viewport is a bump. Skimming along a toolbar isn't.
export function dashImpact({ bounds, nodes }: Garden, start: PetPoint, end: PetPoint) {
  const length = distance(start, end)
  if (length < PET_SIZE) return
  const dx = (end.x - start.x) / length
  const dy = (end.y - start.y) / length
  const { x, y } = end
  if ((dx < -.45 && x - bounds.left < 2) || (dx > .45 && bounds.right - x < 2) ||
      (dy < -.45 && y - bounds.top < 2) || (dy > .45 && bounds.bottom - y < 2)) return 'tumble'
  for (const card of nodes) {
    const abreast = y - PET_SIZE / 2 >= card.top && y - PET_SIZE / 2 <= card.bottom
    const above = x >= card.left && x <= card.right
    if ((abreast && dx > .45 && Math.abs(x + PET_SIZE / 2 + 4 - card.left) < 2) ||
        (abreast && dx < -.45 && Math.abs(x - PET_SIZE / 2 - 4 - card.right) < 2) ||
        (above && dy > .45 && Math.abs(y + 12 - card.top) < 2) ||
        (above && dy < -.45 && Math.abs(y - PET_SIZE - 6 - card.bottom) < 2)) return 'bonk'
  }
}

// Give her a chance to run straight up to an exposed edge, even if the
// nearest card is a thin target on a wide screen. A blocked run is skipped.
export function dashToCard(field: Garden, start: PetPoint) {
  const { bounds, blocks, nodes } = field
  const reach = Math.min(700, Math.max(440, field.width * .36))
  const targets: PetPoint[] = []
  for (const card of nodes) {
    const x = (card.left + card.right) / 2
    const y = (card.top + card.bottom + PET_SIZE) / 2
    if (start.x < card.left) targets.push({ x: card.left - PET_SIZE / 2 - 4, y })
    if (start.x > card.right) targets.push({ x: card.right + PET_SIZE / 2 + 4, y })
    if (start.y < card.top) targets.push({ x, y: card.top - 12 })
    if (start.y - PET_SIZE > card.bottom) targets.push({ x, y: card.bottom + PET_SIZE + 6 })
  }
  const nearby = targets.filter(p => distance(p, start) >= PET_SIZE && distance(p, start) <= reach)
    .sort((a, b) => distance(a, start) - distance(b, start))
  for (const p of nearby.slice(0, 6)) {
    const end = petWalkTarget(bounds, blocks, start, p)
    if (end && dashImpact(field, start, end) === 'bonk') return end
  }
}
