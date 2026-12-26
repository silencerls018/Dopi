import type { PetPoint } from './petPaths'
import { petRoute } from './petVisitPath'
import { distance, PET_SIZE, type Garden } from './petStage'
import type { PuppyContact } from './puppyBond'
import type { PuppyPose } from './PuppySprite'
import { planScatter } from './petToyLayout'
import { toyFlight } from './petToyMotion'
import { puppyLanding, puppyRoute } from './puppyPaths'

// Short stationary routines also fit within the leash. Leave a full
// animation cycle for the roll, the sleeping bubble and the landing.
export const puppySolos = {
  roll: [['roll', 1580]],
  feed: [['eat', 3800]],
  sneeze: [['sniff', 1440], ['sit', 460], ['shake', 760], ['lick', 1040]],
  bounce: [['bow', 620], ['pat', 960], ['sniff', 1440]],
  dream: [['lie', 980], ['sleep', 3500], ['jump', 730], ['shake', 770]],
} as const satisfies Record<string, readonly [PuppyPose, number][]>
export type PuppySolo = keyof typeof puppySolos

// Offsets from the two actors' feet in garden coordinates. Only Ranran
// scales with the user's preference. Mirror the pair, not either offset.
const contacts = {
  stroke: { girl: [38, -32], dog: [-16, -36] },
  five: { girl: [41, -41], dog: [-21, -45] },
  boop: { girl: [37, -49], dog: [-19, -53] },
}
function beside(field: Garden, friend: PetPoint, sign: number, gesture: PuppyContact) {
  const { girl, dog } = contacts[gesture]
  const scale = field.size / PET_SIZE
  return { x: friend.x + sign * (girl[0] * scale - dog[0]), y: friend.y + girl[1] * scale - dog[1] }
}

export function withinReach(field: Garden, dog: PetPoint, friend: PetPoint, left: boolean, gesture: PuppyContact) {
  return distance(dog, beside(field, friend, left ? 1 : -1, gesture)) < .5
}

export function cushionFits(field: Garden, spot: PetPoint, rise: number) {
  return !field.raw.some(r => r.left < spot.x + 40 && r.right > spot.x - 40 &&
    r.top < spot.y + rise + 6 && r.bottom > spot.y)
}

export function meetPuppy(field: Garden, from: PetPoint, friend: PetPoint, gesture: PuppyContact = 'stroke') {
  const side = from.x < friend.x ? -1 : 1
  // Try both hands before accepting a nearby seat for a no-contact greeting.
  for (const dy of [0, -10, 10]) {
    for (const sign of [side, -side]) {
      const to = beside(field, friend, sign, gesture)
      to.y += dy
      const spot = puppyLanding(field, to)
      if (!spot || distance(to, spot) > (dy === 0 ? .4 : 3)) continue
      const rise = friend.y - spot.y
      const perch = rise >= 16 ? rise : undefined
      if (perch && !cushionFits(field, spot, perch)) continue
      const path = puppyRoute(field, from, spot)
      if (path) return { path, left: sign > 0, perch }
    }
  }
}

// Reuse the toy planner's checked line of sight. Replace the low kick with
// an overhand lob and verify that the higher arc still clears the artwork.
function throwFrom(field: Garden, from: PetPoint, hand: PetPoint, gesture: PuppyContact) {
  for (const trip of planScatter(field, hand, ['ball', 'ball', 'ball'])) {
    const dir = trip.left ? -1 : 1
    const ball = { x: trip.end.x, y: trip.end.y + 6 }
    const pickup = { x: ball.x - dir * 26, y: ball.y + 8 }
    const scale = field.size / PET_SIZE
    const start = { x: hand.x + dir * 31 * scale, y: hand.y - 48 * scale }
    const samples = toyFlight('ball', start, ball, trip.duration)
    if (samples.some(p => field.raw.some(r => p.x > r.left - 8 && p.x < r.right + 8 &&
      p.y > r.top - 8 && p.y < r.bottom + 8))) continue
    const out = puppyRoute(field, from, pickup)
    if (!out) continue
    const back = meetPuppy(field, pickup, hand, gesture)
    if (back) return { samples, out, back, left: trip.left, duration: trip.duration }
  }
}

// A dog can ask her to play just as she is tucked into a narrow aisle.
// Try the garden's open side before concluding there's no throwing lane.
export function fetchTrip(field: Garden, from: PetPoint, hand: PetPoint, gesture: PuppyContact) {
  const here = throwFrom(field, from, hand, gesture)
  if (here) return { ...here, approach: [] }
  if (!field.home || distance(hand, field.home) < 35 || field.blocks.length > 128) return
  const approach = petRoute(field, hand, field.home)
  if (!approach) return
  const away = throwFrom(field, from, field.home, gesture)
  if (away) return { ...away, approach }
}

export function puppyStride(a: PetPoint, b: PetPoint, pose: 'walk' | 'run' | 'fetch' | 'jump') {
  if (pose === 'jump') return 700 // Land with the paws in pup-leap.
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
