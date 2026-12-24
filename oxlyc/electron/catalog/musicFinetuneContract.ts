export type MusicFinetune = {
  id: string
  name: string
  genre: string
  tags: string[]
  model: string
  owner: 'self' | 'workspace' | 'elevenlabs'
  visibility: 'private' | 'workspace' | 'public'
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'blocked'
  progress: number
  failure?: 'audio_processing_failed' | 'copyright_violation' | 'training_failed'
}

export type MusicFinetuneFields = Pick<MusicFinetune, 'name' | 'genre' | 'tags'> & { visibility: 'private' | 'workspace' }
export type MusicTrainingSelection = { token: string; tracks: { name: string; seconds: number }[] }
export type MusicFinetuneRequest =
  | { action: 'list' }
  | { action: 'pick' }
  | { action: 'get'; id: string }
  | { action: 'create'; fields: MusicFinetuneFields; model: string; token: string; confirmed: true }
  | { action: 'update'; previous: MusicFinetune; fields: MusicFinetuneFields; confirmed: true }
  | { action: 'delete'; previous: MusicFinetune; confirmed: true }

export type MusicFinetuneIssue =
  | 'credentials' | 'permission' | 'missing' | 'quota' | 'busy' | 'remote' | 'unknownResult'
  | 'stale' | 'badInput' | 'invalidAudio' | 'totalDuration' | 'pickAgain' | 'copyright'
export type MusicFinetuneResult =
  | { ok: false; issue: MusicFinetuneIssue; track?: string }
  | { ok: true; rows: MusicFinetune[]; selection?: MusicTrainingSelection }

export type MusicFinetuneBridge = (request: MusicFinetuneRequest) => Promise<MusicFinetuneResult>
