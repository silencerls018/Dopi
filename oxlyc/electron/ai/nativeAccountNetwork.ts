import path from 'node:path';
import { createHash } from 'node:crypto';
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile';
import { getSettingsRoot } from '../settings/settingsRoot';
import { readProxyPrefs, type ProxyPrefs } from '../proxySettings';
import { getProxyStatus, parseEnvProxy } from '../systemProxy';
import type { NativeNetworkProvider, NativeAccountNetworkState } from './nativeAccountNetworkTypes';
const providers: NativeNetworkProvider[] = ['qoder', 'workbuddy', 'codex', 'antigravity', 'trae', 'minimax', 'doubaocli'];
type Preferences = Record<NativeNetworkProvider, boolean>;
const prefsPath = () => path.join(getSettingsRoot(), 'native-account-network.json');
function globalPrefs(): ProxyPrefs {
  try { return readProxyPrefs(); } catch { return { mode: 'system', customUrl: '' }; }
}
export function normalizeNativeAccountNetwork(value: unknown, global: ProxyPrefs): Preferences {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  // WorkBuddy previously used a proxy only with an explicit custom preference.
  // Freeze that migration once, so a later global edit cannot flip this switch.
  return Object.fromEntries(providers.map(provider => [provider, typeof input[provider] === 'boolean'
    ? input[provider] : provider !== 'workbuddy' || global.mode === 'custom'])) as Preferences;
}
function readPreferences(): Preferences {
  let raw: unknown;
  try { raw = readJsonFile(prefsPath()); } catch { /* First launch or a standalone diagnostic. */ }
  return normalizeNativeAccountNetwork(raw, globalPrefs());
}
export function initializeNativeAccountNetwork(): void {
  const next = readPreferences();
  let previous: unknown;
  try { previous = readJsonFile(prefsPath()); } catch { /* Migrate missing preferences. */ }
  if (JSON.stringify(previous) !== JSON.stringify(next)) writeJsonFileAtomic(prefsPath(), next);
}
export function isNativeNetworkProvider(value: unknown): value is NativeNetworkProvider {
  return providers.includes(value as NativeNetworkProvider);
}
export function getNativeAccountNetwork(provider: NativeNetworkProvider): NativeAccountNetworkState {
  return { followGlobalProxy: readPreferences()[provider] };
}
export function setNativeAccountNetwork(provider: NativeNetworkProvider, followGlobalProxy: boolean): NativeAccountNetworkState {
  // No native process is restarted here. Running requests retain their route.
  writeJsonFileAtomic(prefsPath(), { ...readPreferences(), [provider]: followGlobalProxy });
  return { followGlobalProxy };
}
export function nativeAccountProxyUrl(provider: NativeNetworkProvider): string {
  if (!getNativeAccountNetwork(provider).followGlobalProxy) return '';
  const prefs = globalPrefs();
  if (prefs.mode === 'off') return '';
  if (prefs.mode === 'custom') {
    const proxy = parseEnvProxy({ HTTPS_PROXY: prefs.customUrl });
    return proxy.kind === 'http' || proxy.kind === 'socks' ? proxy.url : '';
  }
  const active = getProxyStatus(prefs);
  if (active.activeUrl) return active.activeUrl;
  if (active.unsupported) return '';
  // CLI diagnostics may run before Electron has resolved the system proxy.
  const inherited = parseEnvProxy(process.env);
  return inherited.kind === 'http' || inherited.kind === 'socks' ? inherited.url : '';
}
export function applyNativeAccountProxyEnv(base: NodeJS.ProcessEnv, proxyUrl: string): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const key of Object.keys(env)) {
    if (/^(?:(?:https?|all|ftp|no)_proxy|npm_config_(?:https?_proxy|proxy|noproxy)|global_agent_(?:https?_proxy|no_proxy))$/i.test(key)) delete env[key];
  }
  // Clear both cases and inherited wildcard bypasses; never mutate process.env.
  // Wildcard bypass also covers OS-proxy fallbacks in clients that support it.
  env.NO_PROXY = env.no_proxy = proxyUrl ? 'localhost,127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16' : '*';
  // Let the native client configure its own proxy agent, including SOCKS.
  // Forcing Node's separate env-proxy layer can double-wrap native agents.
  delete env.NODE_USE_ENV_PROXY;
  if (!proxyUrl) env.NODE_USE_ENV_PROXY = '0';
  if (proxyUrl) {
    for (const key of ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy']) env[key] = proxyUrl;
  }
  return env;
}
export function buildNativeAccountEnv(provider: NativeNetworkProvider, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return applyNativeAccountProxyEnv(base, nativeAccountProxyUrl(provider));
}
/** Include the route in probe/session identity without logging proxy credentials. */
export function nativeAccountNetworkKey(provider: NativeNetworkProvider): string {
  return createHash('sha256').update(JSON.stringify([getNativeAccountNetwork(provider), nativeAccountProxyUrl(provider)])).digest('hex');
}
