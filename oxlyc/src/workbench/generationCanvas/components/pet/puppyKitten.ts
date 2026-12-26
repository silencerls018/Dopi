import type { PuppyPose } from './PuppySprite'
import type { KittenPose, KittenTrick } from './kittenMotion'
import type { PetPoint } from './petPaths'
import type { KittenGame, KittenVisit, PuppyEvents } from './puppyBond'

type Stage = {
  canMeet: (left: boolean) => boolean
  busy: () => boolean
  begin: () => PetPoint
  display: (pose: PuppyPose, left: boolean) => void
  after: (ms: number, task: () => void) => void
  settle: () => void
}

// One clock for both actors. A blank cat cue keeps its toy in motion while
// the dog reacts to the 2.4s yarn roll or the 4.5s butterfly loop.
type Beat = [startMs: number, dog: PuppyPose, cat?: KittenPose, trick?: KittenTrick]
const reactions: Record<KittenGame, { duration: number; beats: Beat[] }> = {
  nose: { duration: 4150, beats: [[0, 'sniff', 'rest', 'peek'], [1250, 'lick', 'cuddle', 'purr'], [2700, 'pat']] },
  pounce: { duration: 4360, beats: [
    [0, 'bow', 'startled', 'swat'], [1100, 'jump', 'startled', 'startle'], [1850, 'roll', 'rest', 'knead'], [3430, 'sit'],
  ] },
  nap: { duration: 7550, beats: [[0, 'lie', 'rest', 'land'], [1550, 'sleep', 'cuddle', 'sleep']] },
  yarn: { duration: 4650, beats: [
    [0, 'sniff', 'startled', 'yarn'], [750, 'bow'], [1420, 'pat'], [2400, 'lie', 'rest', 'knead'],
  ] },
  butterfly: { duration: 6280, beats: [
    [0, 'sit', 'startled', 'butterfly'], [810, 'jump'], [1560, 'bow'], [2570, 'jump'],
    [3320, 'sit'], [4500, 'shake', 'startled', 'startle'], [5210, 'pat', 'cuddle', 'purr'],
  ] },
}
export const kittenGames = Object.keys(reactions) as KittenGame[]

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
    const { beats, duration } = reactions[game]
    display('sit', left)
    after(10000, settle)
    function react(index: number, cue: Parameters<KittenVisit['arrive']>[0]) {
      if (current !== token) return
      const beat = beats[index]
      if (!beat || busy()) { settle(); return }
      const [start, pose, cat, trick] = beat
      const end = beats[index + 1]?.[0] ?? 12000
      display(pose, left)
      if (cat) cue?.(cat, trick)
      after(end - start, () => react(index + 1, cue))
    }
    return {
      feet,
      arrive(cue) {
        if (arrived || current !== token) return 0
        arrived = true
        react(0, cue)
        return current === token ? duration : 0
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
