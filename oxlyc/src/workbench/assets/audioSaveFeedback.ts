import type { AssetAudioTag } from './assetTypes'

export const AUDIO_REVEAL_EVENT = 'oxlyc:reveal-saved-audio'
export type AudioRevealTarget = {
  projectId: string
  url: string
  urls?: string[]
  action?: 'split' | 'trim' | 'join' | 'upload'
  preferredTag?: AssetAudioTag
}
export const AUDIO_SAVED_EVENT = 'oxlyc:audio-library-saved'
export type SavedAudio = AudioRevealTarget & (
  | { action: 'trim' | 'join'; name: string; origin: DOMRect; tag?: AssetAudioTag }
  | { action: 'split'; sourceNodeId: string; requestId: string }
)

// The sound library spans canvases. Keep the unviewed files for this window only,
// independent of the brief notification and of the source node's visibility.
let pendingSplits: { projectId: string; url: string }[] = []

export function pendingSplitUrls(projectId: string): string[] {
  return pendingSplits.filter(item => item.projectId === projectId).map(item => item.url)
}

export function acknowledgeSplitUrls(projectId: string, urls: ReadonlySet<string>) {
  pendingSplits = pendingSplits.filter(item => item.projectId !== projectId || !urls.has(item.url))
}

/** The editor also runs without a canvas. Only replace the toast when a visible canvas accepts the result. */
export function announceSavedAudio(saved: SavedAudio): boolean {
  if (typeof window === 'undefined') return false
  if (saved.action === 'split') {
    pendingSplits.unshift({ projectId: saved.projectId, url: saved.url })
    if (pendingSplits.length > 100) pendingSplits.length = 100
  }
  return !window.dispatchEvent(new CustomEvent<SavedAudio>(AUDIO_SAVED_EVENT, {
    detail: saved, cancelable: true,
  }))
}
