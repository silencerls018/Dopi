import type { PetPose } from './PetSprite'
import type { PetPoint } from './petPaths'
import type { Garden } from './petStage'
import type { PetSceneState } from './petWatch'
import type { DancePartner } from './petCelebration'
import type { NodeVisit } from './petVisits'
import type { BorrowCompanion } from './petRompPartner'
import type { RompFrame } from './petRomp'
import type { KittenPose, KittenTrick } from './kittenMotion'

// Both companions live in the same unzoomed garden. A duet is a short,
// revocable turn, so a dog can never take over a conversation or a task.
// The same beat starts on both actors in one render. Its duration also
// controls the single revocable timer in puppyLife.
export const contactMs = { stroke: 3040, five: 2250, boop: 2390 } as const
export type PuppyContact = keyof typeof contactMs
export type PuppyBeat = 'miss' | 'mad' | 'grab' | 'kick' | PuppyContact
export type Duet = {
  readonly active: boolean
  act: (pose: PetPose, left: boolean, effect?: 'hearts' | 'stars' | 'petals') => void
  pursue: (path: PetPoint[], arrived: () => void, romp?: RompFrame) => void
  react: (pose: PetPose, left: boolean, beat: PuppyBeat) => void
  done: () => void
}
export type PuppyFriend = {
  readonly field: Garden
  readonly feet: PetPoint
  readonly busy: boolean
  readonly available: boolean
  invite: (manual: boolean, onCancel: () => void) => Duet | undefined
}
export type KittenGame = 'nose' | 'pounce' | 'nap' | 'yarn' | 'butterfly'
export type KittenVisit = {
  readonly feet: PetPoint
  arrive: (cue?: (pose: KittenPose, trick?: KittenTrick) => void) => number
  done: () => void
}
export type PuppyEvents = {
  romp: BorrowCompanion
  scene: (state: PetSceneState) => void
  stride: (to: PetPoint) => void
  welcome: () => void
  celebrate: (scene: Pick<NodeVisit, 'anchor' | 'rect'>) => DancePartner | undefined
  join: () => boolean
  summon: () => boolean
  meetKitten: (game: KittenGame, left: boolean, onCancel: () => void) => KittenVisit | undefined
}
