import { execFile } from 'node:child_process';
import type { NativeMediaKind, NativeMediaModel, NativeMediaMode, NativeMediaProvider } from './contract';
import type { QoderAgentEntry } from '../qoderAgent/workerLaunch';
import { resolveConfiguredQoderEntry, getQoderAgentStatus } from '../qoderAgent/service';
import { resolveConfiguredWorkBuddyEntry, getWorkBuddyAgentStatus } from '../workbuddyAgent/service';
import { resolveCodexAgentEntry, getCodexAgentStatus } from '../codexAgent/service';
import { resolveAntigravityAgentEntrySafe, getAntigravityAgentStatus } from '../antigravityAgent/service';
import { defaultMediaModes } from '../../catalog/nativeMediaCatalog';
import { nativeImageParameters } from './parameterDiscovery';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { nodeRuntimeEnvironment } from '../../runtime/nodeRuntime';

export function mediaEntry(provider: NativeMediaProvider): QoderAgentEntry | null {
  return provider === 'qoder' ? resolveConfiguredQoderEntry() : provider === 'workbuddy' ? resolveConfiguredWorkBuddyEntry()
    : provider === 'codex' ? resolveCodexAgentEntry() : resolveAntigravityAgentEntrySafe();
}
export async function mediaLogin(provider: NativeMediaProvider, force = false) {
  return provider === 'qoder' ? getQoderAgentStatus(undefined, force) : provider === 'workbuddy' ? getWorkBuddyAgentStatus(force)
    : provider === 'codex' ? getCodexAgentStatus({}, force) : getAntigravityAgentStatus({}, force);
}
export function nativeVersion(entry: QoderAgentEntry, provider: NativeMediaProvider): Promise<string> {
  return new Promise(resolve => execFile(entry.hostExe, [...(entry.runtimeScript ? [entry.runtimeScript] : []), '--version'],
    { windowsHide: true, timeout: 12000, maxBuffer: 128 * 1024,
      env: buildNativeAccountEnv(provider, provider === 'workbuddy' ? nodeRuntimeEnvironment(process.env)
        : { ...process.env, ...(entry.runtimeScript ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }) },
    (error, stdout) => resolve(error ? '' : stdout.match(/\d+\.\d+\.\d+(?:-[\w.]+)?/)?.[0] || '')));
}
export function versionSupportsMedia(provider: NativeMediaProvider, kind: NativeMediaKind, version: string): boolean {
  if (!defaultMediaModes(provider, kind).length || !version) return false;
  const minimum = provider === 'qoder' ? (kind === 'video' ? [1, 1, 49] : [1, 1, 0])
    : provider === 'workbuddy' ? [2, 152, 0] : provider === 'antigravity' ? [1, 2, 0] : [0, 130, 0];
  const numbers = version.split(/[.-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) { if (numbers[i] !== minimum[i]) return numbers[i] > minimum[i]; }
  return true;
}
const tagModes: Record<string, NativeMediaMode> = { 'text-to-image': 'text_to_image', 'image-to-image': 'image_edit',
  'text-to-video': 'text_to_video', 'image-to-video': 'image_to_video' };
export function parseNativeMediaModels(value: unknown, kind: NativeMediaKind): NativeMediaModel[] {
  if (!Array.isArray(value)) return [];
  return [...new Map(value.flatMap(item => {
    if (!item || typeof item.id !== 'string' || !/^[\w./:-]{1,160}$/.test(item.id) || item.disabled === true || !Array.isArray(item.tags)) return [];
    const modes = [...new Set<NativeMediaMode>(item.tags.flatMap((tag: string) => tagModes[tag] &&
      (kind === 'image' ? ['text_to_image', 'image_edit'] : ['text_to_video', 'image_to_video']).includes(tagModes[tag]) ? [tagModes[tag]] : []))];
    return modes.length ? [[item.id, { id: item.id, name: typeof item.name === 'string' ? item.name : item.id, modes }] as const] : [];
  })).values()];
}
export async function nativeMediaModels(provider: NativeMediaProvider, kind: NativeMediaKind, entry: QoderAgentEntry | null): Promise<NativeMediaModel[]> {
  const modes = defaultMediaModes(provider, kind);
  if (!modes.length) return [];
  const models: NativeMediaModel[] = [{ id: 'default', name: '平台默认（跟随原生更新）', modes }];
  const finish = (items: NativeMediaModel[]) => kind === 'image' ? nativeImageParameters(provider, items, entry) : Promise.resolve(items);
  if (provider !== 'workbuddy' || !entry) return finish(models);
  // The public SDK returns language models, not a media-model catalog (2.171.0).
  // ImageGen/VideoGen are documented public tools. Let them use their account
  // default; never invent named media models from desktop/product cache files.
  models[0].name = '官方 CLI 默认媒体模型';
  return finish(models);
}
