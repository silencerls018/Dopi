import { petLanding, type PetPoint, type PetRect } from './petPaths'
import { distance, type Garden } from './petStage'
import type { Beat } from './petStories'
import { petRoute, type PetVisitPath } from './petVisitPath'
import { puppyRoute } from './puppyPaths'
import type { PuppyPose } from './PuppySprite'

export type Celebration = { resultId: string; resumeGame: boolean }
export type DancePartner = {
  readonly approaching: boolean
  beat: (pose: PuppyPose) => void
  done: () => void
}

// Two little claps, a full turn and a shared jump. A single clock drives
// both performers, so a slow frame can't leave the dog a beat behind.
export const danceBeats: (Beat & { puppy: PuppyPose })[] = [
  { pose: 'clap', puppy: 'bow', ms: 300, accent: 'music' },
  { pose: 'wink', puppy: 'shake', ms: 320, accent: 'music' },
  { pose: 'twirl', puppy: 'jump', ms: 330, accent: 'music' },
  { pose: 'spinRight', puppy: 'jump', ms: 170, accent: 'music' },
  { pose: 'spinBack', puppy: 'jump', ms: 170, accent: 'music' },
  { pose: 'spinLeft', puppy: 'jump', ms: 170, accent: 'music' },
  { pose: 'land', puppy: 'bow', ms: 230 },
  { pose: 'cheer', puppy: 'jump', ms: 720, accent: 'confetti' },
  { pose: 'heart', puppy: 'pat', ms: 600, effect: 'hearts' },
]

const centre = (r: PetRect) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 })

// The full-size actor can be taller than the actual card at 3× or in
// overview. In that case dance in the nearest aisle; don't peek or bite
// a card without enough room for her hands.
export function danceAisle(field: Garden, feet: PetPoint, rect: PetRect): PetVisitPath | undefined {
  const { bounds, blocks, size } = field
  const mid = centre(rect)
  const y = mid.y + size / 2
  const seats = [
    { x: rect.left - size / 2 - 8, y },
    { x: rect.right + size / 2 + 8, y },
    { x: mid.x, y: rect.top - 16 },
    { x: mid.x, y: rect.bottom + size + 10 },
  ].sort((a, b) => distance(feet, a) - distance(feet, b))
  for (const seat of seats) {
    const anchor = petLanding(bounds, blocks, seat)
    if (!anchor || distance(anchor, seat) > Math.max(80, size / 2)) continue
    const path = petRoute(field, feet, anchor)
    if (path) return {
      anchor, path, edge: anchor.x < mid.x ? 'left' : 'right',
      travel: path.reduce((sum, p, i) => sum + distance(p, path[i - 1] ?? feet), 0),
    }
  }
}

// Prefer opposite sides of the result. If one side is blocked, reserve
// enough space beside Ranran for both sprites at their actual sizes.
export function puppyDanceRoute(field: Garden, from: PetPoint, rect: PetRect, dancer: PetPoint) {
  const mid = centre(rect)
  const right = dancer.x < mid.x
  const gap = field.size / 2 + 52
  const y = Math.min(rect.bottom + 24, Math.max(mid.y + 28, dancer.y))
  const seats = [
    { x: right ? rect.right + 53 : rect.left - 53, y },
    { x: mid.x, y: rect.bottom + 88 },
    { x: mid.x, y: rect.top - 19 },
    { x: dancer.x + (right ? -gap : gap), y: dancer.y },
    { x: right ? rect.left - 53 : rect.right + 53, y },
  ]
  for (const seat of seats) {
    if (Math.abs(dancer.x - seat.x) < gap &&
        seat.y > dancer.y - field.size - 10 && seat.y < dancer.y + 86) continue
    const path = puppyRoute(field, from, seat)
    if (path) return { path, left: seat.x > mid.x || (seat.x === mid.x && !right) }
  }
}
