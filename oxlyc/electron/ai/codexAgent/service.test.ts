import { writeNativeTextCompatibility } from '../../settings/nativeTextCompatibility';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ writes: [] as Array<{ type: string; input: Record<string, unknown> }> }));
vi.mock('../../catalog/catalogStore', () => ({
  prepareCatalogApiKey: async (vendorKey: string, input: { apiKey: string; enabled: boolean }) => ({ vendorKey, apiKey: 'prepared-' + input.apiKey, enabled: input.enabled }),
  mutateCatalog: (fn: (tx: unknown) => void) => fn({
    upsertVendor: (input: Record<string, unknown>) => state.writes.push({ type: 'vendor', input }),
    upsertModel: (input: Record<string, unknown>) => state.writes.push({ type: 'model', input }),
    upsertApiKey: (input: Record<string, unknown>) => state.writes.push({ type: 'key', input }),
  }),
}));
vi.mock('../hermes/roleProfileSync', () => ({ syncGeneralApiRuntimeToMainProfile: () => undefined }));
import { configureCodexAgent, getCodexAgentStatus, invalidateCodexAccount, normalizeCodexSettings, readCodexAgentSettings, refreshCodexAgentModels, setCodexAgentEnabled } from './service';
const checkLogin = async () => ({ ok: true as const });
const listModels = async () => [{ id: 'recommended', name: 'Recommended', isDefault: true, defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low' }] },
  { id: 'selected', name: 'Selected', defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }] }];
let root: string, previous: string | undefined;
const options = () => ({ resolveEntry: () => ({ hostExe: root, installDir: root }), checkLogin, listModels });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-codex-service-'));
  previous = process.env.OXLYC_SETTINGS_DIR; process.env.OXLYC_SETTINGS_DIR = root; writeNativeTextCompatibility(true); state.writes.length = 0;
});
afterEach(async () => {
  await setCodexAgentEnabled(false, { ...options(), checkLogin: async () => ({ ok: false }) });
  if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture');
  fs.rmSync(root, { recursive: true, force: true });
  if (previous === undefined) delete process.env.OXLYC_SETTINGS_DIR; else process.env.OXLYC_SETTINGS_DIR = previous;
});
describe('Codex general text lifecycle', () => {
  it('forgets login, cached models and an unfinished catalog read when accounts change on the same client', async () => {
    const login = vi.fn(checkLogin);
    let release!: () => void;
    const list = vi.fn(listModels).mockImplementationOnce(listModels)
      .mockImplementationOnce(async () => {
        await new Promise<void>(resolve => { release = resolve; });
        return listModels();
      }).mockResolvedValueOnce([]);
    const injected = { ...options(), checkLogin: login, listModels: list };
    expect((await refreshCodexAgentModels(false, injected)).status.models).toContain('selected');
    const pending = refreshCodexAgentModels(true, injected);
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    invalidateCodexAccount();
    expect((await getCodexAgentStatus(injected, false, true)).models).toEqual([]);
    expect(login).toHaveBeenCalledTimes(2);
    expect((await refreshCodexAgentModels(false, injected)).status.models).toEqual([]);
    release();
    await expect(pending).rejects.toThrow('账号状态已变化');
    expect((await getCodexAgentStatus(injected, false, true)).models).toEqual([]);
    expect(list).toHaveBeenCalledTimes(3);
    expect(state.writes).toEqual([]);
  });
  it('lists models from the executable whose login was verified even if discovery changes concurrently', async () => {
    const resolveEntry = vi.fn().mockReturnValueOnce({ hostExe: root, installDir: root })
      .mockReturnValue({ hostExe: 'different', installDir: '' });
    const login = vi.fn(checkLogin), list = vi.fn(listModels);
    const result = await refreshCodexAgentModels(true, { resolveEntry, checkLogin: login, listModels: list });
    expect(result.status.resolvedPath).toBe(root);
    expect(login).toHaveBeenCalledWith(root);
    expect(list).toHaveBeenCalledWith(root);
  });
  it('saves against the visible native inventory without repeating login or model reads', async () => {
    const login = vi.fn(checkLogin), list = vi.fn(listModels);
    const injected = { ...options(), checkLogin: login, listModels: list };
    await refreshCodexAgentModels(true, injected);
    expect((await configureCodexAgent({ model: 'selected' }, injected)).ok).toBe(true);
    expect((await configureCodexAgent({ reasoningEffort: 'high' }, injected)).ok).toBe(true);
    expect(await getCodexAgentStatus(injected, false, true)).toMatchObject({ model: 'selected', reasoningEffort: 'high' });
    expect(login).toHaveBeenCalledTimes(1); expect(list).toHaveBeenCalledTimes(1);
    await getCodexAgentStatus(injected, true);
    await refreshCodexAgentModels(true, injected);
    expect(login).toHaveBeenCalledTimes(2); expect(list).toHaveBeenCalledTimes(2);
  });
  it('publishes login first and deduplicates model reads without writing config or default selections', async () => {
    const list = vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 30)); return listModels(); });
    expect((await getCodexAgentStatus(options())).loggedIn).toBe(true);
    expect(list).not.toHaveBeenCalled();
    await Promise.all([refreshCodexAgentModels(true, { ...options(), listModels: list }), refreshCodexAgentModels(true, { ...options(), listModels: list })]);
    expect(list).toHaveBeenCalledTimes(1); expect(state.writes).toEqual([]);
    expect(fs.existsSync(path.join(root, 'codex-agent.json'))).toBe(false);
  });
  it('routes the native model through the authenticated endpoint, streams text, and reuses the local endpoint key', async () => {
    expect((await configureCodexAgent({ model: 'selected', reasoningEffort: 'high' }, options())).ok).toBe(true);
    const run = vi.fn(async (_entry, _prompt, _system, onText, _signal, _timeout, _selection, model, _messages, effort) => { expect(model).toBe('selected'); expect(effort).toBe('high'); onText('native text'); });
    const result = await setCodexAgentEnabled(true, { ...options(), port: 0, runAgent: run });
    if (!result.ok) throw new Error(result.error);
    const token = readCodexAgentSettings().token;
    const baseUrl = result.status.baseUrl;
    expect((await fetch(baseUrl + '/models')).status).toBe(401);
    expect((await fetch(baseUrl + '/models', { headers: { Authorization: 'Bearer no-key-required' } })).status).toBe(401);
    const response = await fetch(baseUrl + '/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'codex-agent', stream: true, messages: [{ role: 'user', content: 'test' }] }) });
    expect(await response.text()).toContain('native text'); expect(run).toHaveBeenCalledTimes(1);
    expect(Object.keys(readCodexAgentSettings()).sort()).toEqual(['enabled', 'model', 'reasoningEffort', 'token']);
    expect(state.writes.find(write => write.type === 'vendor')?.input).toMatchObject({ key: 'codex-agent', providerKind: 'openai-compatible', enabled: true });
    expect(state.writes.find(write => write.type === 'key')?.input).toEqual({ vendorKey: 'codex-agent', apiKey: 'prepared-' + token, enabled: true });
    await setCodexAgentEnabled(false, options()); await expect(fetch(baseUrl + '/models')).rejects.toThrow();
    await setCodexAgentEnabled(true, { ...options(), port: 0, runAgent: run }); expect(readCodexAgentSettings().token).toBe(token);
  });
  it('preserves a selected model on a rejected change and refuses enable without ChatGPT login', async () => {
    await configureCodexAgent({ model: 'selected' }, options());
    expect((await configureCodexAgent({ model: 'unknown' }, options())).ok).toBe(false);
    expect(readCodexAgentSettings().model).toBe('selected');
    const result = await setCodexAgentEnabled(true, { ...options(), checkLogin: async () => ({ ok: false, error: 'login required' }) });
    expect(result.ok).toBe(false); expect(readCodexAgentSettings().enabled).toBe(false);
  });
  it('starts off with automatic model choice and never stores ChatGPT credentials', () => {
    expect(normalizeCodexSettings({ access_token: 'must-discard', refresh_token: 'must-discard' })).toEqual({ enabled: false, token: '', model: '', reasoningEffort: '' });
  });
  it('validates efforts against native model metadata and reports automatic reset on an incompatible model change', async () => {
    expect((await configureCodexAgent({ model: 'selected', reasoningEffort: 'high' }, options())).ok).toBe(true);
    expect((await configureCodexAgent({ reasoningEffort: 'ultra' }, options())).ok).toBe(false);
    expect(readCodexAgentSettings().reasoningEffort).toBe('high');
    expect(await configureCodexAgent({ model: '' }, options())).toMatchObject({ ok: true, reasoningReset: true });
    expect(readCodexAgentSettings()).toMatchObject({ model: '', reasoningEffort: '' });
    expect((await configureCodexAgent({ reasoningEffort: 'low' }, options())).ok).toBe(true);
  });
});
