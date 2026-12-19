import type { PetPoint } from './petPaths'
import { petRoute } from './petVisitPath'
import { distance, type Garden } from './petStage'
import { planScatter } from './petToyLayout'
import { toyFlight } from './petToyMotion'
import { puppyLanding, puppyRoute } from './puppyPaths'

// Meet at hand level. Try the side the dog is already on before swapping
// sides, and never make her reach across a card to pat it.
export function meetPuppy(field: Garden, from: PetPoint, friend: PetPoint) {
  const side = from.x < friend.x ? -1 : 1
  for (const sign of [side, -side]) {
    for (const dy of [5, -6, 14]) {
      const to = { x: friend.x + sign * 59, y: friend.y + dy }
      const spot = puppyLanding(field, to)
      if (!spot || distance(to, spot) > 3) continue
      const path = puppyRoute(field, from, spot)
      if (path) return { path, left: sign > 0 }
    }
  }
}

// Reuse the toy planner's checked line of sight. Replace the low kick with
// an overhand lob and verify that the higher arc still clears the artwork.
function throwFrom(field: Garden, from: PetPoint, hand: PetPoint) {
  for (const trip of planScatter(field, hand, ['ball', 'ball', 'ball'])) {
    const dir = trip.left ? -1 : 1
    const ball = { x: trip.end.x, y: trip.end.y + 6 }
    const pickup = { x: ball.x - dir * 26, y: ball.y + 8 }
    const start = { x: hand.x + dir * 31, y: hand.y - 48 }
    const samples = toyFlight('ball', start, ball, trip.duration)
    if (samples.some(p => field.raw.some(r => p.x > r.left - 8 && p.x < r.right + 8 &&
      p.y > r.top - 8 && p.y < r.bottom + 8))) continue
    const out = puppyRoute(field, from, pickup)
    if (!out) continue
    const back = meetPuppy(field, pickup, hand)
    if (back) return { samples, out, back, left: trip.left, duration: trip.duration }
  }
}

// A dog can ask her to play just as she is tucked into a narrow aisle.
// Try the garden's open side before concluding there's no throwing lane.
export function fetchTrip(field: Garden, from: PetPoint, hand: PetPoint) {
  const here = throwFrom(field, from, hand)
  if (here) return { ...here, approach: [] }
  if (!field.home || distance(hand, field.home) < 35 || field.blocks.length > 128) return
  const approach = petRoute(field, hand, field.home)
  if (!approach) return
  const away = throwFrom(field, from, field.home)
  if (away) return { ...away, approach }
}

export function puppyStride(a: PetPoint, b: PetPoint, pose: 'walk' | 'run' | 'fetch') {
  const speed = pose === 'walk' ? 126 : pose === 'fetch' ? 295 : 354
  return Math.round(Math.max(125, 1000 * distance(a, b) / speed))
}

// A curved row of individual oval links, tangent to the slack chain.
export function leashLinks(startY: number, startX: number) {
  const endY = -17
  return Array.from({ length: 10 }, (_, i) => {
    const t = (i + .5) / 10
    return { x: startX + (56 - startX) * t, y: startY + (endY - startY) * t + 36 * t * (1 - t),
      angle: Math.atan2(endY - startY + 36 * (1 - 2 * t), 56 - startX) * 180 / Math.PI }
  })
}
