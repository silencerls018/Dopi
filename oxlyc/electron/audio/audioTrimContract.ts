export const DEFAULT_TRIM_AUDIO_TAG = 'voice'

export type AudioTrimInput = {
  requestId: string
  projectId: string
  sourceUrl: string
  name: string
  startSeconds: number
  endSeconds: number
  /** Explicit destination for callers that offer a choice. The editor defaults to voice. */
  audioTag?: 'music' | 'voice' | 'sound'
}

export type AudioJoinInput = {
  projectId: string
  sourceUrls: string[]
  name: string
  sceneName?: string
}

export type AudioTrimResult = { url: string; name: string; durationSeconds: number }
export type AudioTrimBridge = {
  models: import('./cleanup/manageContract').AudioModelBridge
  join: (input: AudioJoinInput) => Promise<AudioTrimResult>
  trim: (input: AudioTrimInput) => Promise<AudioTrimResult>
  cancelTrim: (requestId: string) => Promise<void>
}
