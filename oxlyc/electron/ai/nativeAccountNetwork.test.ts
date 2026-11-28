import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeProxyPrefs } from '../proxySettings';
import { applySystemProxy } from '../systemProxy';
import { applyNativeAccountProxyEnv, buildNativeAccountEnv, getNativeAccountNetwork, initializeNativeAccountNetwork,
  nativeAccountNetworkKey, normalizeNativeAccountNetwork, setNativeAccountNetwork } from './nativeAccountNetwork';
import { buildQoderAgentEnv } from './qoderAgent/workerLaunch';
import { buildCodexSpawnEnv } from '../catalog/codexCli';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-account-network-'));
  vi.stubEnv('OXLYC_SETTINGS_DIR', root);
  vi.stubEnv('HTTPS_PROXY', 'http://inherited.test:1234');
});
afterEach(() => {
  vi.unstubAllEnvs();
  if (path.dirname(root) !== path.resolve(os.tmpdir())) throw new Error('Unexpected test root');
  fs.rmSync(root, { recursive: true, force: true });
});
describe('per-account native proxy policy', () => {
  it('migrates the existing WorkBuddy direct/custom behavior once and preserves every explicit choice', () => {
    expect(normalizeNativeAccountNetwork(null, { mode: 'system', customUrl: '' })).toEqual({ qoder: true, workbuddy: false, codex: true, antigravity: true, trae: true, minimax: true, doubaocli: true });
    expect(normalizeNativeAccountNetwork(null, { mode: 'custom', customUrl: 'proxy:1' }).workbuddy).toBe(true);
    writeProxyPrefs({ mode: 'system', customUrl: '' }); initializeNativeAccountNetwork();
    writeProxyPrefs({ mode: 'custom', customUrl: 'proxy:2' }); initializeNativeAccountNetwork();
    expect(getNativeAccountNetwork('workbuddy').followGlobalProxy).toBe(false);
    setNativeAccountNetwork('workbuddy', true);
    writeProxyPrefs({ mode: 'off', customUrl: '' }); initializeNativeAccountNetwork();
    expect(getNativeAccountNetwork('workbuddy').followGlobalProxy).toBe(true);
  });
  it('direct removes all proxy aliases and prevents inherited bypass or credential settings leaking between accounts', () => {
    const base = { HTTP_PROXY: 'http://upper:1', https_proxy: 'http://lower:2', All_Proxy: 'socks5://all:3',
      FTP_PROXY: 'ftp://old', npm_config_proxy: 'http://npm:4', GLOBAL_AGENT_HTTP_PROXY: 'http://agent:5',
      NO_PROXY: 'private.test', no_proxy: 'other.test', PATH: 'keep', CLIENT_MARKER: 'keep' };
    const env = applyNativeAccountProxyEnv(base, '');
    expect(Object.keys(env).filter(key => /proxy/i.test(key) && !/^(no_proxy|node_use_env_proxy)$/i.test(key))).toEqual([]);
    expect(env).toMatchObject({ NO_PROXY: '*', no_proxy: '*', NODE_USE_ENV_PROXY: '0', PATH: 'keep', CLIENT_MARKER: 'keep' });
    expect(base.HTTP_PROXY).toBe('http://upper:1');
  });
  it.each(['qoder', 'workbuddy', 'codex', 'antigravity', 'trae', 'minimax', 'doubaocli'] as const)('%s obeys direct even when the global proxy changes', provider => {
    writeProxyPrefs({ mode: 'custom', customUrl: '127.0.0.1:9999' });
    setNativeAccountNetwork(provider, false);
    const key = nativeAccountNetworkKey(provider);
    expect(buildNativeAccountEnv(provider)).toMatchObject({ NO_PROXY: '*' });
    expect(buildNativeAccountEnv(provider).HTTPS_PROXY).toBeUndefined();
    writeProxyPrefs({ mode: 'custom', customUrl: '127.0.0.1:8888' });
    expect(nativeAccountNetworkKey(provider)).toBe(key);
    setNativeAccountNetwork(provider, true);
    expect(buildNativeAccountEnv(provider).HTTPS_PROXY).toBe('http://127.0.0.1:8888');
    expect(nativeAccountNetworkKey(provider)).not.toBe(key);
    writeProxyPrefs({ mode: 'off', customUrl: '127.0.0.1:8888' });
    expect(buildNativeAccountEnv(provider).HTTPS_PROXY).toBeUndefined();
  });
  it('follows the resolved system proxy and replaces stale inherited environment values', async () => {
    for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) vi.stubEnv(key, '');
    writeProxyPrefs({ mode: 'system', customUrl: '' });
    await applySystemProxy({ resolveProxy: async () => 'PROXY system.test:9090', setProxy: async () => {} } as never);
    setNativeAccountNetwork('qoder', true);
    expect(buildNativeAccountEnv('qoder', { HTTPS_PROXY: 'http://stale:1', NO_PROXY: '*' })).toMatchObject({
      HTTPS_PROXY: 'http://system.test:9090', http_proxy: 'http://system.test:9090',
    });
    expect(buildNativeAccountEnv('qoder').NO_PROXY).not.toBe('*');
  });
  it('does not expose proxy credentials in cache/session identity and refreshes on global route edits', () => {
    setNativeAccountNetwork('codex', true);
    writeProxyPrefs({ mode: 'custom', customUrl: 'http://user:secret@proxy:1234' });
    const key = nativeAccountNetworkKey('codex');
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    writeProxyPrefs({ mode: 'custom', customUrl: 'socks5://proxy:4321' });
    expect(nativeAccountNetworkKey('codex')).not.toBe(key);
    expect(buildNativeAccountEnv('codex').ALL_PROXY).toBe('socks5://proxy:4321');
    expect(buildNativeAccountEnv('codex').NODE_USE_ENV_PROXY).toBeUndefined();
  });
  it('wires Qoder text/probes and Codex text/media through their existing environment builders without changing global settings', () => {
    writeProxyPrefs({ mode: 'custom', customUrl: '127.0.0.1:9999' });
    initializeNativeAccountNetwork();
    const globalBefore = fs.readFileSync(path.join(root, 'proxy-prefs.json'), 'utf8');
    setNativeAccountNetwork('qoder', false); setNativeAccountNetwork('codex', false);
    expect(buildQoderAgentEnv({ hostExe: 'Qoder.exe', runtimeScript: 'entry.js', installDir: '.' }, 'auth.json')).toMatchObject({
      NO_PROXY: '*', ELECTRON_RUN_AS_NODE: '1', QODER_SDK_AUTH_PAYLOAD_FILE: 'auth.json',
    });
    expect(buildCodexSpawnEnv({ PATH: 'original', HTTPS_PROXY: 'http://stale:1' }).HTTPS_PROXY).toBeUndefined();
    expect(getNativeAccountNetwork('workbuddy').followGlobalProxy).toBe(true);
    expect(getNativeAccountNetwork('antigravity').followGlobalProxy).toBe(true);
    expect(fs.readFileSync(path.join(root, 'proxy-prefs.json'), 'utf8')).toBe(globalBefore);
    expect(fs.readdirSync(root).sort()).toEqual(['native-account-network.json', 'proxy-prefs.json']);
  });
});
