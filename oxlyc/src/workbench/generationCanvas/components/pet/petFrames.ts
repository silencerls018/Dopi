import type { startKittenLife } from './kittenLife'
import type { RompFrame } from './petRomp'
import type { PetPose } from './PetSprite'
import type { ShoeFrame } from './petShoe'
import type { PuppyBeat, PuppyEvents } from './puppyBond'
import type { Pastime } from './petPastimes'
import type { PetRigInput } from './petMotion'
import type { PetLine } from './petWords'
import type { PetText } from './petLetters'
import type { Choice, Drawing, PetLetter } from './petPost'
import type { PetPoint } from './petPaths'
import type { PetBubble } from './petStage'
import type { PetWorkPhase } from './petWork'
import type { WorkLook } from './petWardrobe'
import type { PetHideout } from './petHideout'
import type { Toss, Trick } from './petMischief'
import type { ToyFloor } from './petToyPlay'
import type { Plaything } from './petPlaythings'
import type { Snack } from './petGnaw'
import type { VisitFrame } from './petVisits'
import type { Beat, PeekPhase, PetStory, PlayMemory } from './petStories'

export type PetAction = 'home' | 'pat' | 'nap' | 'off' | 'summon'
export type PetMemory = PlayMemory & { feet?: PetPoint; napUntil?: number; greeted?: boolean; lastAside?: number; bunny?: boolean; flower?: Choice; puppyLoose?: boolean }
export type PetFrame = {
  pose: PetPose
  shoe?: ShoeFrame
  duet?: boolean
  romp?: RompFrame
  celebrating?: string
  puppyBeat?: PuppyBeat
  pastime?: Pastime
  work?: PetWorkPhase
  look?: WorkLook
  knock?: 'left' | 'right'
  visit?: VisitFrame
  running?: boolean
  heading?: number
  edge?: PetHideout['edge']
  peek?: PeekPhase
  rim?: PetHideout['edge']
  trick?: Trick
  snack?: Snack
  contact?: 'left' | 'right'
  crumbs?: boolean
  story?: PetStory
  accent?: Beat['accent']
  left?: boolean
  effect?: 'petals' | 'hearts' | 'stars'
  line?: PetLine
  memoryLine?: PetText
  letter?: PetLetter
  souvenir?: Drawing
  playingWithGift?: boolean
  plaything?: Plaything
  bubble?: PetBubble
  menu?: PetPoint
  sleeping?: boolean
}

export type PetElements = {
  kittenScene?: { current: ReturnType<typeof startKittenLife> | undefined }
  puppy?: { current: PuppyEvents | undefined }
  rig: PetRigInput
  host: HTMLElement
  layer: HTMLElement
  garden: HTMLButtonElement
  actor: HTMLButtonElement
  memory: PetMemory
  show: (frame: PetFrame) => void
  onToy: (toy: Toss | undefined) => void
  onFloor: (floor?: ToyFloor) => void
  onDecorate: (page?: Drawing & { choice?: Choice }) => void
  resized: (size: number) => void
  crowded: (value: boolean) => void
}

export type Lift = {
  id: number; start: PetPoint; feet: PetPoint; moved: boolean
  travel: number; lastX: number; cheek: number; shoe: number
}
export type PetDrop = { cancelled: boolean; dizzy?: boolean; pinched?: boolean; inspect?: string; shoeAngle?: number }
