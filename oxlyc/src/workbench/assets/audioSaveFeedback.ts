import type { AssetAudioTag } from './assetTypes'

export const AUDIO_REVEAL_EVENT = 'oxlyc:reveal-saved-audio'
export type AudioRevealTarget = { projectId: string; url: string }
export const AUDIO_SAVED_EVENT = 'oxlyc:audio-library-saved'
export type SavedAudio = AudioRevealTarget & (
  | { action: 'trim' | 'join'; name: string; origin: DOMRect; tag?: AssetAudioTag }
  | { action: 'split'; sourceNodeId: string; requestId: string }
)

/** The editor also runs without a canvas. Only replace the toast when a visible canvas accepts the result. */
export function announceSavedAudio(saved: SavedAudio): boolean {
  if (typeof window === 'undefined') return false
  return !window.dispatchEvent(new CustomEvent<SavedAudio>(AUDIO_SAVED_EVENT, {
    detail: saved, cancelable: true,
  }))
}
