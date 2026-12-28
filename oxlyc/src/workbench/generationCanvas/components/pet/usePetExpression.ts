import React from 'react'
import type { PetMood } from './petChat'
import type { PetPose } from './PetSprite'
import { learnToCatch, type CatchPractice } from './petPractice'
import type { CatchOrigin } from './petHandoff'

// Window inside the blank card, relative to each 308px cell. Keep the
// illustration's fingers and frame in front of the photograph.
export const windows = {
  caught: [120, 160, 70, 47], wobble: [130, 151, 69, 46],
  plop: [134, 203, 70, 47], dazed: [128, 195, 68, 46],
  examine: [148, 170, 63, 43], proud: [126, 163, 71, 47],
  ask: [123, 159, 71, 47], cuddle: [129, 163, 72, 46],
  study: [119, 169, 70, 46], beam: [130, 164, 70, 46],
} as const
type CatchPose = keyof typeof windows
export const FLIGHT_MS = 480
export const MENU_THROW_MS = 620
type Catch = { id: string; practice: CatchPractice; from?: CatchOrigin; extraFor?: string; sequence: number }
const catchBeats: Record<CatchPractice, [CatchPose, number][]> = {
  first: [['caught', 200], ['wobble', 280], ['plop', 460], ['dazed', 510], ['examine', 750], ['proud', 660]],
  balance: [['caught', 200], ['wobble', 280], ['cuddle', 570], ['beam', 690]],
  steady: [['caught', 225], ['cuddle', 370], ['proud', 665]],
  cart: [['caught', 230], ['examine', 570], ['beam', 710]],
}
const faces: Record<PetMood, [PetPose, CatchPose]> = {
  listening: ['wink', 'ask'], thinking: ['imagine', 'study'], writing: ['draw', 'examine'],
  happy: ['heart', 'beam'], puzzled: ['think', 'dazed'],
}

export function usePetExpression(chatting: boolean, held: string | undefined, mood: PetMood, offering: boolean,
  resting: boolean, linked?: string) {
  // Reopening a pinned draft or peeking at a card also sets held. Only a real
  // drop teaches her the skill, even if the next drop is the very same card.
  const [drop, setDrop] = React.useState<Catch>()
  const sequence = React.useRef(0)
  const recordPetCatch = React.useCallback((id: string, from?: CatchOrigin, extraFor?: string) => {
    // A visual toss never advances the character's hands-on catch practice.
    setDrop({ id, practice: from?.toss ? 'steady' : learnToCatch(), from, extraFor, sequence: ++sequence.current })
  }, [])
  const [catching, setCatching] = React.useState<CatchPose | 'flight'>()
  const active = drop && (drop.extraFor ? chatting && linked === drop.extraFor : drop.id === held)
  React.useLayoutEffect(() => {
    if (!drop) return
    if (!active) { setCatching(undefined); setDrop(undefined); return }
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let timer = 0
    const finish = () => {
      window.clearTimeout(timer)
      setCatching(undefined)
      if (drop.extraFor) setDrop(undefined)
    }
    const play = (step: number) => {
      const beat = catchBeats[drop.practice][step]
      if (!beat || motion.matches) { finish(); return }
      setCatching(beat[0])
      timer = window.setTimeout(() => play(step + 1), beat[1])
    }
    if (motion.matches) {
      if (drop.extraFor) {
        setCatching('cuddle')
        timer = window.setTimeout(finish, 1100)
      } else finish()
    } else if (drop.from) {
      setCatching('flight')
      timer = window.setTimeout(() => play(0), drop.from.toss ? MENU_THROW_MS : FLIGHT_MS)
    } else play(0)
    motion.addEventListener('change', finish)
    return () => {
      window.clearTimeout(timer)
      motion.removeEventListener('change', finish)
    }
  }, [drop, active])
  const catchingCard = active && catching && !offering ? drop : undefined
  const expression: PetPose | undefined = offering ? 'brace'
    : catchingCard ? (catching === 'flight' ? 'brace' : catching)
    : !resting ? undefined
    : held ? faces[mood][1] : chatting ? faces[mood][0] : undefined
  return {
    expression, recordPetCatch, activeDrop: active ? drop : undefined,
    catchingCard, flight: catching === 'flight' ? catchingCard?.from : undefined,
  }
}
