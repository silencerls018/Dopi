import type { AudioCleanup, AudioProgress } from '../shared/audioCleanup'

export type SplitAudioTrack = {
  index: number
  codec: string
  channels?: number
  sampleRate?: number
  language?: string
  title?: string
  startTime?: number
  durationSeconds?: number
}

export type VideoAudioSplitInput = {
  requestId: string
  projectId: string
  canvasId: string
  sceneName: string
  sourceNodeId: string
  sourceResultId: string
  sourceUrl: string
  /** Omitted for video extraction. All derived audio uses the same durable delivery queue. */
  cleanup?: AudioCleanup
}

export type SplitAsset = {
  url: string
  contentType: string
  durationSeconds: number
  width?: number
  height?: number
}

export type VideoAudioSplitJob = VideoAudioSplitInput & {
  state: 'running' | 'choosing' | 'success' | 'failed' | 'cancelled'
  startedAt: number
  progress?: AudioProgress
  tracks?: SplitAudioTrack[]
  audioTrackIndex?: number
  /** Present only on receipts saved before audio-only extraction. */
  video?: SplitAsset
  audio?: SplitAsset
  acknowledged?: boolean
  errorCode?: 'no_audio' | 'unsupported_video' | 'interrupted' | 'processing_failed'
  error?: string
}

export type VideoAudioSplitKey = { requestId: string; projectId: string }
export type VideoAudioSplitChange = Pick<VideoAudioSplitInput, 'projectId' | 'canvasId'>
export type VideoAudioSplitBridge = {
  onChanged?: (callback: (change: VideoAudioSplitChange) => void) => () => void
  start: (input: VideoAudioSplitInput) => Promise<VideoAudioSplitJob>
  chooseTrack: (input: VideoAudioSplitKey & { audioTrackIndex: number }) => Promise<VideoAudioSplitJob>
  list: (input: { projectId: string; canvasId: string }) => Promise<VideoAudioSplitJob[]>
  cancel: (input: VideoAudioSplitKey) => Promise<VideoAudioSplitJob>
  acknowledge: (input: VideoAudioSplitKey) => Promise<void>
}
