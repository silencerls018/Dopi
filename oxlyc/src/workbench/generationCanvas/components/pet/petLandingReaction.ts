import type { PlayStage } from './petCardPlay'
import type { PetDrop, PetFrame } from './petFrames'
import { bubbleOffset } from './petStage'

type Landing = Pick<PlayStage, 'show' | 'field' | 'feet' | 'idle' | 'delayed'> & {
  pose: (name: PetFrame['pose'], line?: PetFrame['line'], effect?: PetFrame['effect']) => void
  perform: (story: 'dizzy' | 'rub') => void
  playAtRim: (dropped: boolean) => boolean
}

// Only invoked after a free drop. Reuse the life controller's cancellable
// timer so another press, task or pet visit can interrupt the reaction.
export function reactToLanding(drop: PetDrop, stage: Landing) {
  const { show, field, feet, pose, delayed, perform, idle, playAtRim } = stage
  if (drop.shoeAngle !== undefined) {
    show({ pose: 'pout', shoe: { pose: 'huff', returnFrom: drop.shoeAngle }, bubble: bubbleOffset(field, feet),
      memoryLine: drop.dizzy ? ['天上有三个你！', 'I see three of you!'] : ['哼，先把裙摆理好。', 'Hmph. Let me fix my dress.'] })
    delayed(() => drop.dizzy ? perform('dizzy') : idle(), drop.dizzy ? 850 : 2300)
    return
  }
  pose('land', undefined, 'petals')
  delayed(() => {
    if (drop.dizzy) { perform('dizzy'); return }
    if (drop.pinched) { perform('rub'); return }
    if (!drop.inspect && playAtRim(true)) return
    pose('wink', 'land')
    delayed(idle, 1950)
  }, 390)
}
