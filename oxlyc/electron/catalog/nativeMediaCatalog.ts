import type { HttpOperation, ProfileKind } from './types';
import { nativeMediaVendorKey, type NativeMediaKind, type NativeMediaMode, type NativeMediaProvider } from '../ai/nativeMedia/contract';

export const NATIVE_MEDIA_PROVIDERS: NativeMediaProvider[] = ['qoder', 'workbuddy', 'codex', 'antigravity', 'doubao'];
export const nativeMediaName = (id: NativeMediaProvider) => ({ qoder: 'Qoder', workbuddy: 'WorkBuddy', codex: 'Codex', antigravity: 'Antigravity', doubao: '豆包' })[id];
export function defaultMediaModes(provider: NativeMediaProvider, kind: NativeMediaKind): NativeMediaMode[] {
  if (provider === 'doubao') return kind === 'video' ? ['text_to_video', 'image_to_video'] : ['text_to_image', 'image_edit'];
  if (kind === 'video') return provider === 'qoder' || provider === 'workbuddy' ? ['text_to_video', 'image_to_video'] : [];
  return provider === 'qoder' ? ['text_to_image'] : ['text_to_image', 'image_edit'];
}

export function nativeMediaMappings(provider: NativeMediaProvider, kind: NativeMediaKind) {
  const key = nativeMediaVendorKey(provider, kind);
  const op = (query: boolean): HttpOperation => ({ method: 'PROCESS', path: `${provider}:${kind}`,
    process: { bin: provider, parser: 'native-media', args: [query ? 'query_result' : 'create', provider, kind] },
    response_mapping: { task_id: 'submit_id', status: 'gen_status', image_url: 'video_url', video_url: 'video_url', error_message: 'fail_reason' },
    provider_meta_mapping: { task_id: 'submit_id' },
  });
  return defaultMediaModes(provider, kind).map(taskKind => ({ id: `seed-${key}-${taskKind}`, taskKind: taskKind as ProfileKind,
    name: `${nativeMediaName(provider)} · ${taskKind}`, create: op(false), query: op(true),
    statusMapping: { succeeded: ['success'], failed: ['fail'], running: ['generating'], queued: ['queued'] },
  }));
}
