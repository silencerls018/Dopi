import { writeNativeTextCompatibility } from '../../settings/nativeTextCompatibility';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discoverWindowsClientPaths } from '../clientDiscovery/windowsClients';
import { writePeFixture } from '../clientDiscovery/peFixtures';
vi.mock('../clientDiscovery/windowsClients', async original => ({
  ...await original<typeof import('../clientDiscovery/windowsClients')>(), discoverWindowsClientPaths: vi.fn(async () => []),
}));

const state = vi.hoisted(() => ({ writes: [] as Array<{ type: string; input: Record<string, unknown> }>, sync: vi.fn() }));
vi.mock('../../catalog/catalogStore', () => ({
  prepareCatalogApiKey: async (vendorKey: string, input: { apiKey: string; enabled: boolean }) => ({ vendorKey, apiKey: 'prepared-' + input.apiKey, enabled: input.enabled }),
  mutateCatalog: (fn: (tx: unknown) => void) => fn({
    upsertVendor: (input: Record<string, unknown>) => state.writes.push({ type: 'vendor', input }),
    upsertModel: (input: Record<string, unknown>) => state.writes.push({ type: 'model', input }),
    upsertApiKey: (input: Record<string, unknown>) => state.writes.push({ type: 'key', input }),
  }),
}));
vi.mock('../hermes/roleProfileSync', () => ({ syncGeneralApiRuntimeToMainProfile: state.sync }));
import { configureWorkBuddyAgent, discoverConfiguredWorkBuddyEntry, getWorkBuddyAgentStatus, invalidateWorkBuddyAccount,
  refreshWorkBuddyAgentStatus, normalizeWorkBuddySettings, readWorkBuddySettings, resolveConfiguredWorkBuddyEntry,
  restoreWorkBuddyAgentBackend, saveWorkBuddyExecutablePath, setWorkBuddyAgentEnabled } from './service';
import type { WorkBuddyLoginState } from './workerLaunch';
import { resolveWorkBuddyEntry } from './installationDiscovery';
const entry = { hostExe: 'fixture', runtimeScript: 'fixture', installDir: 'fixture' };
const ready: WorkBuddyLoginState = { installed: true, loggedIn: true, checkState: 'ready', message: '', models: ['auto'] };
const absent: WorkBuddyLoginState = { installed: false, loggedIn: false, checkState: 'unavailable', message: 'fixture missing' };
let root: string, previous: string | undefined;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-workbuddy-service-'));
  previous = process.env.OXLYC_SETTINGS_DIR; process.env.OXLYC_SETTINGS_DIR = root; writeNativeTextCompatibility(true);
  state.writes.length = 0; state.sync.mockClear();
});
afterEach(async () => {
  await setWorkBuddyAgentEnabled(false, { resolveEntry: () => null, probe: async () => absent });
  if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected settings fixture');
  fs.rmSync(root, { recursive: true, force: true });
  if (previous === undefined) delete process.env.OXLYC_SETTINGS_DIR; else process.env.OXLYC_SETTINGS_DIR = previous;
});
async function enable() {
  const result = await setWorkBuddyAgentEnabled(true, { port: 0, resolveEntry: () => entry, probe: async () => ready,
    runAgent: async (_entry, _prompt, _system, onText) => { onText('fixture response'); } });
  if (!result.ok) throw new Error(result.error);
  return result;
}
describe('WorkBuddy backend lifecycle', () => {
  it('pins only an official CLI, preserves account preferences and rediscovers on reset without probing', async () => {
    const saved = normalizeWorkBuddySettings({ enabled: true, model: 'existing', reasoningEffort: 'high' });
    fs.writeFileSync(path.join(root, 'workbuddy-agent.json'), JSON.stringify(saved));
    const automatic = writePeFixture(path.join(root, '已发现', 'bin', 'codebuddy.exe'));
    const manual = writePeFixture(path.join(root, '手选', 'codebuddy-code.exe'));
    const query = vi.mocked(discoverWindowsClientPaths).mockClear().mockResolvedValueOnce([path.join(root, '已发现')]);
    expect((await discoverConfiguredWorkBuddyEntry(true))?.hostExe).toBe(automatic);
    expect(query).toHaveBeenCalledWith('workbuddy', true);
    expect(resolveConfiguredWorkBuddyEntry()?.hostExe).toBe(automatic);
    expect(await saveWorkBuddyExecutablePath(manual)).toEqual({ ok: true });
    expect((await saveWorkBuddyExecutablePath(writePeFixture(path.join(root, 'WorkBuddy.exe'), 2))).ok).toBe(false);
    expect((await discoverConfiguredWorkBuddyEntry(true))?.hostExe).toBe(manual);
    fs.unlinkSync(manual);
    expect(await discoverConfiguredWorkBuddyEntry(true)).toBeNull();
    expect(query).toHaveBeenCalledOnce();
    expect(readWorkBuddySettings()).toEqual({ ...saved, executablePath: manual });
    expect(await saveWorkBuddyExecutablePath('')).toEqual({ ok: true });
    expect(readWorkBuddySettings()).toEqual(saved);
    query.mockResolvedValueOnce([automatic]);
    expect((await discoverConfiguredWorkBuddyEntry())?.hostExe).toBe(automatic);
    expect(fs.existsSync(path.join(root, 'workbuddy-installation.json'))).toBe(false);
    expect(state.writes).toEqual([]);
  });
  it('forgets the previous login and model snapshot on the same client without changing preferences', async () => {
    const probe = vi.fn(async () => ready);
    const options = { resolveEntry: () => entry, probe };
    expect((await getWorkBuddyAgentStatus(false, options, true)).models).toEqual(['auto']);
    probe.mockResolvedValue({ ...ready, loggedIn: false, checkState: 'needs-login', models: [] });
    invalidateWorkBuddyAccount();
    expect(await getWorkBuddyAgentStatus(false, options, true)).toMatchObject({ loggedIn: false, models: [] });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(state.writes).toEqual([]);
  });
  it('uses the verified model snapshot for new jobs after TTL expiry; only refresh probes again', async () => {
    const probe = vi.fn(async () => ({ ...ready, models: ['auto', 'music-model'] }));
    const options = { port: 0, resolveEntry: () => entry, probe,
      runAgent: async (_e: unknown, _p: string, _s: string, onText: (text: string) => void) => { onText('result'); } };
    expect((await setWorkBuddyAgentEnabled(true, options)).ok).toBe(true);
    const status = await getWorkBuddyAgentStatus(false, options, true);
    const now = Date.now(), clock = vi.spyOn(Date, 'now').mockReturnValue(now + 60000);
    try {
      const result = await fetch(status.baseUrl + '/chat/completions', { method: 'POST',
        headers: { Authorization: `Bearer ${readWorkBuddySettings().token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ oxlyc_model: 'music-model', messages: [{ role: 'user', content: 'music' }] }) });
      expect(result.status).toBe(200); await result.text();
      expect(probe).toHaveBeenCalledOnce();
      await getWorkBuddyAgentStatus(true, options);
      expect(probe).toHaveBeenCalledTimes(2);
    } finally { clock.mockRestore(); }
  });
  it('detects the local official CLI without installing software or changing preferences', async () => {
    const probe = vi.fn(async () => ready), before = readWorkBuddySettings();
    const status = await getWorkBuddyAgentStatus(false, { probe });
    const official = resolveWorkBuddyEntry();
    expect(status.resolvedPath).toBe(official?.runtimeScript || official?.hostExe || '');
    expect(status.executablePath).toBe('');
    expect(status.loggedIn).toBe(true);
    expect(readWorkBuddySettings()).toEqual(before);
    expect(probe).toHaveBeenCalledWith(official);
    expect(state.writes).toEqual([]);
  });
  it('saves visible model and effort choices without launching another native probe and refreshes only on request', async () => {
    const probe = vi.fn(async () => ({ ...ready, reasoningEfforts: ['low', 'high'] }));
    const options = { resolveEntry: () => entry, probe };
    await getWorkBuddyAgentStatus(true, options);
    expect((await configureWorkBuddyAgent({ model: 'auto' }, options)).ok).toBe(true);
    expect((await configureWorkBuddyAgent({ reasoningEffort: 'high' }, options)).ok).toBe(true);
    expect(await getWorkBuddyAgentStatus(false, options, true)).toMatchObject({ model: 'auto', reasoningEffort: 'high' });
    expect(probe).toHaveBeenCalledTimes(1);
    probe.mockResolvedValue({ ...ready, reasoningEfforts: ['low'] });
    await getWorkBuddyAgentStatus(true, options);
    expect((await configureWorkBuddyAgent({ reasoningEffort: 'high' }, options)).ok).toBe(false);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(readWorkBuddySettings().reasoningEffort).toBe('high');
  });
  it('validates choices against the target model and clears only incompatible inherited preferences on switch', async () => {
    const probe = vi.fn(async () => ({ ...ready, models: ['auto', 'fast', 'fixed'], reasoningEfforts: ['high'],
      modelOptions: [{ id: 'fast', name: 'Fast', reasoningEfforts: ['low', 'high'] }, { id: 'fixed', name: 'Fixed' }] }));
    const options = { resolveEntry: () => entry, probe };
    await getWorkBuddyAgentStatus(true, options);
    expect((await configureWorkBuddyAgent({ reasoningEffort: 'low' }, options)).ok).toBe(false);
    expect((await configureWorkBuddyAgent({ model: 'fast', reasoningEffort: 'low' }, options)).ok).toBe(true);
    expect(await getWorkBuddyAgentStatus(false, options, true)).toMatchObject({ model: 'fast', reasoningEfforts: ['low', 'high'], reasoningEffort: 'low' });
    expect((await configureWorkBuddyAgent({ model: 'fixed', reasoningEffort: 'high' }, options)).ok).toBe(false);
    expect((await configureWorkBuddyAgent({ model: 'fixed' }, options)).ok).toBe(true);
    expect(await getWorkBuddyAgentStatus(false, options, true)).toMatchObject({ model: 'fixed', reasoningEfforts: [], reasoningEffort: '' });
    expect(probe).toHaveBeenCalledOnce();
  });
  it('registers its own authenticated endpoint and does not persist account credentials or default selections', async () => {
    const result = await enable(); expect(result.ok).toBe(true);
    expect(result.status.running).toBe(true);
    expect(state.writes.find(w => w.type === 'vendor')?.input).toMatchObject({ key: 'workbuddy-agent', enabled: true, authType: 'bearer' });
    const settings = readWorkBuddySettings();
    expect(settings.token.length).toBeGreaterThan(30);
    expect(state.writes.find(w => w.type === 'key')?.input).toEqual({ vendorKey: 'workbuddy-agent', apiKey: 'prepared-' + settings.token, enabled: true });
    expect(Object.keys(settings).sort()).toEqual(['enabled', 'executablePath', 'model', 'reasoningEffort', 'token']);
    const baseUrl = result.status.baseUrl;
    expect((await fetch(baseUrl + '/models')).status).toBe(401);
    expect((await fetch(baseUrl + '/models', { headers: { Authorization: 'Bearer no-key-required' } })).status).toBe(401);
    const headers = { Authorization: `Bearer ${settings.token}`, 'Content-Type': 'application/json' };
    const models = await (await fetch(baseUrl + '/models', { headers })).json();
    expect(models.data[0].id).toBe('workbuddy-agent');
    const response = await (await fetch(baseUrl + '/chat/completions', { method: 'POST', headers, body: JSON.stringify({ messages: [{ role: 'user', content: 'fixture' }] }) })).json();
    expect(response.model).toBe('workbuddy-agent');
    expect(response.choices[0].message.content).toBe('fixture response');
  });
  it('retains the local endpoint token over disable/re-enable and closes the old port', async () => {
    const first = await enable(), token = readWorkBuddySettings().token;
    await setWorkBuddyAgentEnabled(false, { resolveEntry: () => null, probe: async () => absent });
    await expect(fetch(first.status.baseUrl + '/models')).rejects.toThrow();
    await enable(); expect(readWorkBuddySettings().token).toBe(token);
  });
  it('refuses to expose a backend when login cannot be restored', async () => {
    const result = await setWorkBuddyAgentEnabled(true, { resolveEntry: () => entry,
      probe: async () => ({ ...ready, loggedIn: false, checkState: 'needs-login', message: 'need login' }) });
    expect(result.ok).toBe(false);
    expect(readWorkBuddySettings().enabled).toBe(false);
    expect(state.writes.filter(w => w.type === 'vendor').every(w => w.input.enabled === false)).toBe(true);
  });
  it('shares simultaneous status probes instead of spawning a process for every request', async () => {
    const probe = vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 30)); return ready; });
    const options = { resolveEntry: () => entry, probe };
    await Promise.all([getWorkBuddyAgentStatus(true, options), getWorkBuddyAgentStatus(true, options)]);
    expect(probe).toHaveBeenCalledTimes(1);
  });
  it('defaults to off and automatic model selection', () => {
    expect(normalizeWorkBuddySettings(null)).toEqual({ enabled: false, token: '', executablePath: '', model: 'auto', reasoningEffort: '' });
  });
  it('recovers an enabled account after boot failure, throttles passive retries and shares concurrent starts', async () => {
    fs.writeFileSync(path.join(root, 'workbuddy-agent.json'), JSON.stringify({ enabled: true, model: 'auto' }));
    const probe = vi.fn(async () => absent);
    const options = { port: 0, resolveEntry: () => entry, probe, runAgent: async () => {} };
    expect(await restoreWorkBuddyAgentBackend(false, options)).toBe('fixture missing');
    expect(readWorkBuddySettings().enabled).toBe(true);
    expect(await restoreWorkBuddyAgentBackend(false, options)).toBe('fixture missing');
    expect(probe).toHaveBeenCalledTimes(1);
    probe.mockResolvedValue(ready);
    await Promise.all([restoreWorkBuddyAgentBackend(true, options), restoreWorkBuddyAgentBackend(true, options)]);
    expect(probe).toHaveBeenCalledTimes(2);
    expect((await getWorkBuddyAgentStatus(false, options, true)).running).toBe(true);
    expect(state.writes.filter(w => w.type === 'key')).toHaveLength(1);
  });
  it('never enables an account just because it is installed and logged in', async () => {
    const probe = vi.fn(async () => ready);
    await restoreWorkBuddyAgentBackend(true, { resolveEntry: () => entry, probe });
    expect(probe).not.toHaveBeenCalled(); expect(state.writes).toEqual([]);
    expect(readWorkBuddySettings().enabled).toBe(false);
  });
  it('native account refresh never starts a bridge; compatibility restore remains an explicit separate operation', async () => {
    fs.writeFileSync(path.join(root, 'workbuddy-agent.json'), JSON.stringify({ enabled: true, model: 'auto' }));
    const probe = vi.fn(async () => absent);
    const options = { port: 0, resolveEntry: () => entry, probe, runAgent: async () => {} };
    await restoreWorkBuddyAgentBackend(true, options);
    probe.mockResolvedValue(ready);
    const recovered = await refreshWorkBuddyAgentStatus(options);
    expect(recovered).toMatchObject({ enabled: true, loggedIn: true, running: false, baseUrl: '' });
    expect(probe).toHaveBeenCalledTimes(2);
    await restoreWorkBuddyAgentBackend(true, options);
    const restored = await getWorkBuddyAgentStatus(false, options, true);
    expect(restored.running).toBe(true);
    expect((await fetch(restored.baseUrl + '/models', { headers: { Authorization: `Bearer ${readWorkBuddySettings().token}` } })).status).toBe(200);
  });
});
