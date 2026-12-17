import type { AudioStep } from '../../shared/audioCleanup'

export type ModelId = Exclude<AudioStep, 'instrumental'>
export type AudioModelInfo = {
  root: string
  custom: boolean
  legacy: boolean
  busy: boolean
  download?: { id: ModelId; percent: number }
  items: { id: ModelId; bytes: number; installed: number; ready: boolean }[]
}
export type AudioModelAction = { type: 'info' | 'choose' | 'reset' | 'open' | 'cancel' }
  | { type: 'download' | 'remove'; id: ModelId }

export type AudioModelBridge = (action: AudioModelAction) => Promise<AudioModelInfo>
