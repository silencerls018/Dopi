import type { PuppyPose } from './PuppySprite'
import type { PetPoint } from './petPaths'
import type { KittenGame, PuppyEvents } from './puppyBond'

type Stage = {
  canMeet: (left: boolean) => boolean
  busy: () => boolean
  begin: () => PetPoint
  display: (pose: PuppyPose, left: boolean) => void
  after: (ms: number, task: () => void) => void
  settle: () => void
}

// The kitten starts the clock when its paws actually reach the puppy.
// Let the 700 ms leap and 1580 ms roll finish before changing poses.
const reactions: Record<KittenGame, [startMs: number, pose: PuppyPose][]> = {
  nose: [[0, 'sniff'], [1250, 'lick'], [2700, 'pat']],
  pounce: [[0, 'bow'], [1100, 'jump'], [1850, 'roll'], [3430, 'sit']],
  nap: [[0, 'lie'], [1550, 'sleep']],
}

// Borrow the puppy's single timer. User actions and scene changes can revoke
// the visit, and a stale arrival or goodbye cannot affect the next visitor.
export function puppyKitten({ canMeet, busy, begin, display, after, settle }: Stage) {
  let current: { onCancel: () => void } | undefined

  const meetKitten: PuppyEvents['meetKitten'] = (game, left, onCancel) => {
    if (current || !canMeet(left) || busy()) return
    const feet = { ...begin() }
    const token = { onCancel }
    current = token
    let arrived = false
    display('sit', left)
    after(10000, settle)
    function react(index: number) {
      if (current !== token) return
      const beat = reactions[game][index]
      if (!beat || busy()) { settle(); return }
      const [start, pose] = beat
      const end = reactions[game][index + 1]?.[0] ?? 12000
      display(pose, left)
      after(end - start, () => react(index + 1))
    }
    return {
      feet,
      arrive() {
        if (arrived) return
        arrived = true
        react(0)
      },
      done() {
        if (current !== token) return
        current = undefined
        settle()
      },
    }
  }

  return {
    meetKitten,
    cancel() {
      const visit = current
      current = undefined
      visit?.onCancel()
    },
  }
}
