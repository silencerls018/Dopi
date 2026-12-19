import type { PetPoint } from './petPaths'
import type { Duet } from './puppyBond'
import type { puppyChase } from './puppyChase'
import type { PuppyPose } from './PuppySprite'

export type ChaseStep = 'first' | 'second' | 'third' | 'caught' | 'windup' | 'kick' | 'flight'
type Chase = NonNullable<ReturnType<typeof puppyChase>>
type Stage = {
  turn: Duet
  after: (ms: number, task: () => void) => void
  display: (pose: PuppyPose, left?: boolean) => void
  travel: (path: PetPoint[], pace: 'run', done: () => void) => void
  mark: (step: ChaseStep) => void
  cancel: () => void
  lock: () => void
  launch: (path: PetPoint[], landed: () => void) => void
}

// The actors have independent gaits. Rendezvous on both actual animation
// finishes, not a guessed travel time. Each escape starts during her reach.
export function playPuppyChase(plan: Chase, stage: Stage) {
  const { turn, mark, display, travel, after } = stage
  function lap(index: number) {
    const round = plan.rounds[index]
    const orient = round.dog[round.dog.length - 1].x < round.girl[round.girl.length - 1].x
    mark(index === 0 ? 'first' : index === 1 ? 'second' : 'third')
    let remaining = 2
    const meet = () => {
      if (--remaining) return
      if (!turn.active) { stage.cancel(); return }
      if (index === 2) { caught(orient); return }
      turn.act('reachOut', orient)
      display('bow', !orient)
      after(235, () => lap(index + 1))
    }
    travel(round.dog, 'run', () => {
      display('bow', !orient)
      meet()
    })
    if (index) turn.react('pout', orient, index === 1 ? 'miss' : 'mad')
    else turn.act('tease', orient)
    after([245, 790, 1070][index], () => turn.pursue(round.girl, () => {
      turn.act('reachOut', orient)
      meet()
    }))
  }
  function caught(left: boolean) {
    mark('caught')
    turn.react('toyPick', left, 'grab')
    display('caught', left)
    after(780, () => {
      mark('windup')
      turn.react('toyToe', left, 'mad')
      display('caught', left)
      after(540, () => {
        mark('kick')
        turn.react('toyKick', left, 'kick')
        display('caught', left)
        after(125, () => {
          mark('flight')
          display('caught', left)
          stage.launch(plan.flight, () => {
            if (!turn.active) { stage.cancel(); return }
            stage.lock()
          })
        })
      })
    })
  }
  lap(0)
}
