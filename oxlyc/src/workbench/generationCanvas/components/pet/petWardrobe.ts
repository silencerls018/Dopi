import type { PetWorkCue, PetWorkPhase } from './petWork'
import { createShuffleBag } from './petShuffle'

export const outfits = ['lilac', 'mint', 'berry', 'denim'] as const
export type Outfit = typeof outfits[number]
export const actions = ['ponder', 'spark', 'search', 'read', 'type', 'typeFast', 'create', 'show',
  'sort', 'tune', 'ask', 'oops', 'walk', 'stride', 'gift', 'happy'] as const
export type WorkAction = typeof actions[number]
export type WorkLook = { outfit: Outfit; action: WorkAction }

// One shuffle per four turns, including the original dress. No back-to-back
// repeats across bags. Never write a costume preference to the user's project.
export function createWardrobe(random = Math.random) {
  const draw = createShuffleBag(outfits, random)
  let current: Outfit | undefined
  let finished = false
  let cue: PetWorkCue | undefined
  return {
    get cue() { return cue },
    update(phase: PetWorkPhase, next: PetWorkCue | undefined) {
      cue = next
      const settled = phase === 'done' || phase === 'error'
      if (phase === 'idle' || (finished && !settled)) current = undefined
      finished = settled
    },
    dress(action?: WorkAction): WorkLook | undefined {
      if (!action) return
      current ??= draw()
      return { action, outfit: current }
    },
  }
}
