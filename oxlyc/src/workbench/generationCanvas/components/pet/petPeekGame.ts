import type { PetText } from './petLetters'
import type { PetFrame } from './petFrames'
import type { PetPoint } from './petPaths'
import { distance, PET_SIZE } from './petStage'

// Observe the existing pointer at the boundaries of a short performance.
// The result never claims a click, moves a hit area or waits for a response.
export function peekGame() {
  let noticed = false
  const allowed: PetText = ['你刚才……是不是故意让我赢呀？', 'Wait… did you let me win?']
  const found: PetText = ['哎呀，发夹忘记藏啦。', 'Oops! My hairpin gave me away.']
  return (feet: PetPoint, pointer: PetPoint | undefined, last: boolean): PetFrame | undefined => {
    const close = !!pointer && distance(pointer, { x: feet.x, y: feet.y - PET_SIZE * .55 }) < 84
    if (close) noticed = true
    if (!noticed) return
    if (!last) return { pose: close ? 'hide' : 'peek' }
    return { pose: close ? 'tease' : 'giggle', memoryLine: close ? found : allowed, effect: 'hearts' }
  }
}
