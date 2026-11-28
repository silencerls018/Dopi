import type { HttpOperation } from './types'
import { MEDIA_CLI_NAMES, type MediaCliProvider } from './mediaCliContract'
export const mediaCliVendor = (provider: MediaCliProvider) => ({ key: provider, name: MEDIA_CLI_NAMES[provider], baseUrl: `local://${provider}`, authType: 'bearer' as const, enabled: true })
export function mediaCliMappings(provider: MediaCliProvider) {
  const op = (query: boolean): HttpOperation => ({ method: 'PROCESS', path: `${provider}:generate`,
    process: { bin: provider, parser: 'media-cli', args: [query ? 'query' : 'create', provider] },
    response_mapping: { task_id: 'submit_id', status: 'gen_status', image_url: 'video_url', video_url: 'video_url', error_message: 'fail_reason' }, provider_meta_mapping: { task_id: 'submit_id' } })
  return (['text_to_image', 'image_edit', 'text_to_video', 'image_to_video'] as const).map(taskKind => ({ id: `seed-${provider}-${taskKind}`, taskKind, name: `${MEDIA_CLI_NAMES[provider]} · ${taskKind}`, create: op(false), query: op(true),
    statusMapping: { succeeded: ['succeeded'], failed: ['failed', 'cancelled'], running: ['running', 'submitting'], queued: ['queued'] } }))
}
