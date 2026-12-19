import type { PetPose } from './PetSprite'
import type { PetPoint } from './petPaths'
import type { Garden } from './petStage'
import type { PetSceneState } from './petWatch'

// Both companions live in the same unzoomed garden. A duet is a short,
// revocable turn, so a dog can never take over a conversation or a task.
export type PuppyBeat = 'miss' | 'mad' | 'grab' | 'kick' | 'stroke'
export type Duet = {
  readonly active: boolean
  act: (pose: PetPose, left: boolean, effect?: 'hearts' | 'stars' | 'petals') => void
  run: (to: PetPoint) => void
  pursue: (path: PetPoint[], arrived: () => void) => void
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
export type PuppyEvents = {
  scene: (state: PetSceneState) => void
  stride: (to: PetPoint) => void
  welcome: () => void
  join: () => boolean
  summon: () => boolean
}
