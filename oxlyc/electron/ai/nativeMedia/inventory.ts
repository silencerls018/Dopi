import { execFile } from 'node:child_process';
import type { NativeMediaKind, NativeMediaModel, NativeMediaProvider } from './contract';
import type { QoderAgentEntry } from '../qoderAgent/workerLaunch';
import { discoverConfiguredQoderEntry, getQoderAgentStatus } from '../qoderAgent/service';
import { discoverConfiguredWorkBuddyEntry, getWorkBuddyAgentStatus } from '../workbuddyAgent/service';
import { resolveCodexAgentEntry, getCodexAgentStatus } from '../codexAgent/service';
import { resolveAntigravityAgentEntrySafe, getAntigravityAgentStatus } from '../antigravityAgent/service';
import { antigravityProbeEnv } from '../antigravityAgent/workerLaunch';
import { discoverDoubaoLocation, probeDoubaoMedia } from '../doubaoAgent/runtime';
import { defaultMediaModes } from '../../catalog/nativeMediaCatalog';
import { doubaoMediaModels, type DoubaoMediaOptions } from './doubaoModels';
import { nativeImageParameters } from './parameterDiscovery';
import { buildNativeAccountEnv } from '../nativeAccountNetwork';
import { nodeRuntimeEnvironment } from '../../runtime/nodeRuntime';

export async function mediaEntry(provider: NativeMediaProvider): Promise<QoderAgentEntry | null> {
  if (provider === 'doubao') return null; // Desktop bridge only, never launch a CLI.
  return provider === 'qoder' ? discoverConfiguredQoderEntry() : provider === 'workbuddy' ? discoverConfiguredWorkBuddyEntry()
    : provider === 'codex' ? resolveCodexAgentEntry() : resolveAntigravityAgentEntrySafe();
}
export async function mediaLogin(provider: NativeMediaProvider, force = false): Promise<{
  installed: boolean; loggedIn: boolean; message: string; desktopVersion?: string; doubaoOptions?: DoubaoMediaOptions; doubaoAccount?: string;
  menuUnavailable?: boolean;
}> {
  if (provider === 'doubao') {
    const location = await discoverDoubaoLocation(force);
    if (!location) return { installed: false, loggedIn: false, message: '请先安装豆包桌面客户端' };
    try {
      const { account, version, options } = await probeDoubaoMedia(location);
      if (!/^[a-f0-9]{64}$/.test(account)) throw new Error('请登录豆包桌面客户端后重新验证连接');
      return { installed: true, loggedIn: true, message: '', desktopVersion: version, doubaoOptions: options, doubaoAccount: account };
    } catch (error) {
      return { installed: true, loggedIn: false, message: error instanceof Error ? error.message : '请重新连接豆包桌面客户端',
        menuUnavailable: (error as { code?: string } | null)?.code === 'DOUBAO_MENU_UNAVAILABLE' };
    }
  }
  return provider === 'qoder' ? getQoderAgentStatus(undefined, force) : provider === 'workbuddy' ? getWorkBuddyAgentStatus(force)
    : provider === 'codex' ? getCodexAgentStatus({}, force) : getAntigravityAgentStatus({}, force);
}
export function nativeVersion(entry: QoderAgentEntry, provider: Exclude<NativeMediaProvider, 'doubao'>): Promise<string> {
  return new Promise(resolve => execFile(entry.hostExe, [...(entry.runtimeScript ? [entry.runtimeScript] : []), '--version'],
    { windowsHide: true, timeout: 12000, maxBuffer: 128 * 1024,
      env: provider === 'antigravity' ? antigravityProbeEnv() : buildNativeAccountEnv(provider, provider === 'workbuddy' ? nodeRuntimeEnvironment(process.env)
        : { ...process.env, ...(entry.runtimeScript ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }) },
    (error, stdout) => resolve(error ? '' : stdout.match(/\d+\.\d+\.\d+(?:-[\w.]+)?/)?.[0] || '')));
}
export function versionSupportsMedia(provider: NativeMediaProvider, kind: NativeMediaKind, version: string): boolean {
  if (provider === 'doubao') return defaultMediaModes(provider, kind).length > 0;
  if (!defaultMediaModes(provider, kind).length || !version) return false;
  const minimum = provider === 'qoder' ? (kind === 'video' ? [1, 1, 49] : [1, 1, 0])
    : provider === 'workbuddy' ? [2, 152, 0] : provider === 'antigravity' ? [1, 2, 0] : [0, 130, 0];
  const numbers = version.split(/[.-]/).slice(0, 3).map(Number);
  for (let i = 0; i < 3; i++) { if (numbers[i] !== minimum[i]) return numbers[i] > minimum[i]; }
  return true;
}
export async function nativeMediaModels(provider: NativeMediaProvider, kind: NativeMediaKind,
  entry: QoderAgentEntry | null, doubaoOptions?: DoubaoMediaOptions): Promise<NativeMediaModel[]> {
  if (provider === 'doubao') return doubaoOptions ? doubaoMediaModels(kind, doubaoOptions) : [];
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
