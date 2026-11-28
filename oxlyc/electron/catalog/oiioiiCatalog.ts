import type { HttpOperation } from './types'
export const OIIOII_VENDOR_SEED = { key: 'oiioii', name: 'OiiOii', baseUrl: 'local://oiioii', authType: 'bearer' as const, enabled: true }
const op = (query: boolean): HttpOperation => ({ method: 'PROCESS', path: 'oiioii:generate',
  process: { bin: 'oiioii', parser: 'oiioii-cli', args: [query ? 'query' : 'create'] },
  response_mapping: { task_id: 'submit_id', status: 'gen_status', image_url: 'video_url', video_url: 'video_url', audio_url: 'video_url', error_message: 'fail_reason' },
  provider_meta_mapping: { task_id: 'submit_id' } })
export const OIIOII_MAPPINGS = (['text_to_image', 'image_edit', 'text_to_video', 'image_to_video', 'text_to_audio'] as const).map(taskKind => ({
  id: `seed-oiioii-${taskKind}`, taskKind, name: `OiiOii · ${taskKind}`, create: op(false), query: op(true),
  statusMapping: { succeeded: ['succeeded'], failed: ['failed', 'cancelled'], running: ['running', 'submitting', 'processing'], queued: ['queued', 'pending'] },
}))
