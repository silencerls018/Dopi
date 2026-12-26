import type { KittenPose, KittenTrick } from './kittenMotion'
import type { PuppyPose } from './PuppySprite'
import type { PetPoint } from './petPaths'
import { at, distance } from './petStage'

export type Animal = 'cat' | 'dog'
export const dogPose = {
  watch: 'sit', sniff: 'sniff', nuzzle: 'lick', reach: 'pat', jump: 'jump', run: 'run',
  curl: 'lie', sleep: 'sleep', prank: 'bow', shake: 'shake', surprise: 'caught', play: 'roll',
} as const satisfies Record<string, PuppyPose>
type Mood = keyof typeof dogPose

export const catPose: Record<Mood, [KittenPose, KittenTrick?]> = {
  watch: ['startled'], sniff: ['rest', 'peek'], nuzzle: ['cuddle', 'rub'], reach: ['startled', 'swat'],
  jump: ['jump', 'leap'], run: ['jump', 'leap'], curl: ['cuddle', 'purr'], sleep: ['cuddle', 'sleep'],
  prank: ['rest', 'knead'], shake: ['rest', 'balance'], surprise: ['startled', 'startle'], play: ['rest', 'stretch'],
}

export type Companion = {
  place: (p: PetPoint) => void
  act: (mood: Mood, right: boolean) => void
  done: () => void
}
export type BorrowCompanion = (onCancel: () => void, spontaneous?: boolean) => Companion | undefined

// The real companion keeps its own pose renderer and returns to its own
// scheduler after the scene. Only its outer position is animated here.
export function rompMovement(el: HTMLElement, partner: Companion, start: PetPoint, animal: Animal, still: boolean) {
  let feet = start
  let flight: Animation | undefined
  const act = (mood: Mood, right: boolean) => partner.act(mood, right)
  const move = (to: PetPoint, ms: number, lift: number, chase = false) => {
    const from = feet
    const dx = to.x - from.x, dy = to.y - from.y
    const right = dx > 0
    flight?.cancel()
    feet = to
    partner.place(to)
    if (still || distance(from, to) < 2) return 0
    act(chase ? 'run' : 'jump', right)
    // The apex is higher than the upper landing, even when scaling Ranran
    // to three times her original height. Pitch follows the velocity.
    const apex = Math.max(animal === 'dog' ? 70 : 48, Math.min(from.y, to.y) - lift)
    const up = Math.sqrt(Math.max(0, from.y - apex))
    const down = Math.sqrt(Math.max(0, to.y - apex))
    const bounds = Math.max(80, Math.abs(dx))
    const frames = Array.from({ length: 31 }, (_, i) => {
      const t = i / 30
      const h = (up + down) * t - up
      const angle = Math.atan2(2 * h * (up + down), bounds)
      const pitch = (right ? 1 : -1) * angle * (chase ? .23 : .62) * Math.sin(Math.PI * t)
      const y = chase ? from.y + t * dy - lift * Math.abs(Math.sin(t * Math.PI * 3)) : apex + h * h
      return { transform: at({ x: from.x + t * dx, y }) + ' rotate(' + pitch + 'rad)' }
    })
    flight = el.animate(frames, { duration: ms })
    return ms
  }
  el.dataset.rompPartner = animal
  partner.place(start)
  return {
    act, move,
    release(safe: PetPoint) {
      flight?.cancel()
      delete el.dataset.rompPartner
      partner.place(safe)
      partner.done()
    },
  }
}
