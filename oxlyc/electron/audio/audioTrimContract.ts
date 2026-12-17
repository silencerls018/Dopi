export type AudioTrimInput = {
  requestId: string
  projectId: string
  sourceUrl: string
  name: string
  startSeconds: number
  endSeconds: number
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
