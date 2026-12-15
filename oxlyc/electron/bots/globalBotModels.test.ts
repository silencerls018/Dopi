import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('electron', async () => ({ safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage }))
import { parse } from 'yaml';
const state = vi.hoisted(() => ({ roots: [] as string[], routes: [] as Array<{ home: string; profile: string }>, rpc: vi.fn(), native: false, accountEffort: 'high', compatibility: false }));
vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => state.compatibility }));
vi.mock('../ai/hermes/runtimeManager', () => ({ hermesRuntimeManager: {
  startedDesktopRoutes: () => state.routes,
  requestProfileDesktopRpc: (...args: unknown[]) => state.rpc(...args),
  requestHomeDesktopRpc: (...args: unknown[]) => state.rpc(...args),
} }));
vi.mock('../workspace/workspaceRegistry', () => ({ listRecentWorkspaces: () => state.roots.map((rootPath, i) => ({ id: `p${i}`, name: `Project ${i}`, rootPath })) }));
vi.mock('../ai/workbuddyAgent/service', () => ({ restoreWorkBuddyAgentBackend: vi.fn(async () => undefined) }));
vi.mock('./desktopBotModelCapabilities', async importOriginal => ({ ...await importOriginal<typeof import('./desktopBotModelCapabilities')>(), isNativeBotVendor: (key: string) => state.native && key === 'a', nativeBotModelCapabilities: vi.fn(async () => state.native ? { available: true, actualModel: 'native-a', reasoning: true, efforts: ['low', 'high'], accountReasoningEffort: state.accountEffort } : null) }));
import { upsertModelCatalogVendor, upsertModelCatalogVendorApiKey, upsertModelCatalogModel, readCatalog, setDefaultTextApi } from '../catalog/catalogStore';
import { applyGlobalBotModel, botModelSync, reconcileBotSession, switchIndividualBotModel, switchIndividualBotReasoning } from './globalBotModels';
import { catalogProviderName, desiredBotModel, readBotSelection, stageBotProvider, syncSavedBotModel } from './botModelConfig';
import { resolveCatalogTextApi } from '../catalog/generalApiRuntime';
import { LEGACY_NATIVE_TEXT_VENDORS } from '../shared/legacyNativeTextBridge';
let root = '';
const config = (home: string) => parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8'));
const ref = (vendorKey: string) => ({ vendorKey, modelKey: 'text' });
const target = (vendor: string) => ({ model: `${vendor}-model`, provider: `custom:${catalogProviderName(vendor)}` });
it.each(LEGACY_NATIVE_TEXT_VENDORS)('rejects a switch to disabled %s before dispatching to the gateway', async vendor => {
  const home = path.join(state.roots[0], '.oxlyc/hermes-bots-native');
  state.rpc.mockClear();
  await expect(switchIndividualBotModel({ home, profile: 'director' }, 'live', target(vendor), true)).rejects.toThrow('兼容模式当前已关闭');
  expect(state.rpc).not.toHaveBeenCalled();
  expect(config(path.join(home, 'profiles/director')).model.default).toBe('legacy');
});
it.each(['openai-codex', ...LEGACY_NATIVE_TEXT_VENDORS.map(catalogProviderName)])('blocks an old session override %s even without a saved selection marker', async provider => {
  const home = path.join(state.roots[0], '.oxlyc/hermes-bots-native');
  const own = path.join(home, 'profiles/director');
  const before = fs.readFileSync(path.join(own, 'config.yaml'), 'utf8');
  state.rpc.mockResolvedValue({ info: { model: 'old-session-model', provider, profile_name: 'director' } });
  await expect(reconcileBotSession({ home, profile: 'director' }, 'old')).rejects.toThrow('兼容模式当前已关闭');
  expect(state.rpc).toHaveBeenCalledTimes(1);
  expect(state.rpc.mock.calls[0][2]).toBe('session.activate');
  expect(fs.readFileSync(path.join(own, 'config.yaml'), 'utf8')).toBe(before);
  state.compatibility = true;
  state.rpc.mockClear();
  await reconcileBotSession({ home, profile: 'director' }, 'old');
  expect(state.rpc).not.toHaveBeenCalled();
});
it('leaves an ordinary API session override intact when compatibility is disabled', async () => {
  const home = path.join(state.roots[0], '.oxlyc/hermes-bots-native');
  state.rpc.mockResolvedValue({ info: { model: 'ordinary-api', provider: 'openai-api', profile_name: 'director' } });
  await reconcileBotSession({ home, profile: 'director' }, 'ordinary');
  expect(state.rpc).toHaveBeenCalledTimes(1);
  expect(state.rpc.mock.calls[0][2]).toBe('session.activate');
});
beforeEach(async () => {
  state.native = false; state.accountEffort = 'high'; state.compatibility = false;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-global-bots-'));
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings')); vi.stubEnv('HERMES_HOME', path.join(root, 'shared'));
  for (const vendor of ['a', 'b']) {
    upsertModelCatalogVendor({ key: vendor, name: vendor, enabled: true, authType: 'bearer', baseUrlHint: `https://${vendor}.example/v1` });
    await upsertModelCatalogVendorApiKey(vendor, { apiKey: `test-${vendor}`, enabled: true });
    upsertModelCatalogModel({ vendorKey: vendor, modelKey: 'text', modelAlias: `${vendor}-model`, kind: 'text', enabled: true, meta: { supports_reasoning: true, reasoning: { supported_efforts: ['low', 'high', 'adaptive-next'], mandatory: true } } });
  }
  state.roots = [path.join(root, 'project0'), path.join(root, 'project1')]; state.routes = [];
  for (const [i, dir] of state.roots.entries()) {
    const home = path.join(dir, '.oxlyc/hermes-bots-native');
    for (const profile of ['director', 'custom-bot']) {
      const folder = path.join(home, 'profiles', profile); fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'config.yaml'), 'model:\n  default: legacy\n  provider: custom:legacy\napproval:\n  mode: ask\n');
      fs.writeFileSync(path.join(folder, 'state.db'), 'history-must-stay');
      fs.writeFileSync(path.join(folder, '.env'), 'UNRELATED=keep\n');
    }
    fs.writeFileSync(path.join(home, 'oxlyc-project.json'), JSON.stringify({ projectId: `p${i}`, directory: dir }));
    fs.writeFileSync(path.join(home, 'draft.json'), 'draft/attachment/queue');
  }
  state.rpc.mockReset().mockImplementation(async (_home, _profile, method) => method === 'session.active_list' ? { sessions: [{ id: 'live' }] }
    : method === 'session.activate' ? { info: { model: 'legacy', provider: 'custom:legacy', profile_name: 'director', running: true, turn_started_at: 1 } }
      : { deferred: true });
});
it('uses the account card effort on every global apply, including reselecting the same account', async () => {
  state.native = true;
  const first = await applyGlobalBotModel(ref('a'));
  expect(first.reasoning).toMatchObject({ selected: 'high', managedByAccount: true });
  const own = path.join(state.roots[0], '.oxlyc/hermes-bots-native/profiles/director');
  expect(config(own).agent.reasoning_effort).toBe('high');
  state.accountEffort = 'low';
  await applyGlobalBotModel(ref('a'));
  expect(config(own).agent.reasoning_effort).toBe('low');
  expect(readCatalog().defaultTextReasoningEffort).toBe('low');
  state.accountEffort = 'unsupported';
  await expect(applyGlobalBotModel(ref('a'))).rejects.toThrow('不支持此推理强度');
  expect(readCatalog().defaultTextReasoningEffort).toBe('low');
});
it('keeps an unavailable selection and history readable but blocks a new turn until the same model recovers', async () => {
  await applyGlobalBotModel(ref('a'));
  const home = path.join(state.roots[0], '.oxlyc/hermes-bots-native');
  const own = path.join(home, 'profiles/director');
  const files = ['config.yaml', '.env', '.oxlyc-bot-model-selection.json', 'state.db'];
  const before = files.map(name => fs.readFileSync(path.join(own, name), 'utf8'));
  upsertModelCatalogModel({vendorKey:'a',modelKey:'text',kind:'text',enabled:false});
  expect(syncSavedBotModel(own, {allowUnavailable:true})).toBe(true);
  expect(files.map(name => fs.readFileSync(path.join(own,name),'utf8'))).toEqual(before);
  expect(() => desiredBotModel(own)).toThrow('机器人默认模型当前不可用');
  state.rpc.mockClear();
  await expect(reconcileBotSession({home,profile:'director'},'live')).rejects.toThrow('机器人默认模型当前不可用');
  expect(state.rpc).not.toHaveBeenCalled();
  upsertModelCatalogModel({vendorKey:'a',modelKey:'text',modelAlias:'a-model',kind:'text',enabled:true});
  expect(desiredBotModel(own)).toMatchObject(target('a'));
  expect(fs.readFileSync(path.join(own,'state.db'),'utf8')).toBe('history-must-stay');
});
it('does not fall back to the old model when a newer global choice is offline during bootstrap', async () => {
  await applyGlobalBotModel(ref('b'));
  const own = path.join(state.roots[0], '.oxlyc/hermes-bots-native/profiles/director');
  const before = fs.readFileSync(path.join(own,'.oxlyc-bot-model-selection.json'),'utf8');
  setDefaultTextApi(ref('a'),true);
  upsertModelCatalogModel({vendorKey:'a',modelKey:'text',kind:'text',enabled:false});
  expect(syncSavedBotModel(own,{allowUnavailable:true})).toBe(true);
  expect(fs.readFileSync(path.join(own,'.oxlyc-bot-model-selection.json'),'utf8')).toBe(before);
  expect(() => desiredBotModel(own)).toThrow('全局 BOT 模型不可用');
  upsertModelCatalogModel({vendorKey:'a',modelKey:'text',modelAlias:'a-model',kind:'text',enabled:true});
  expect(desiredBotModel(own)).toMatchObject(target('a'));
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });
it('global, individual, then even the same global selection wins across projects and unopened custom BOTs', async () => {
  const home = path.join(state.roots[0], '.oxlyc/hermes-bots-native');
  const own = path.join(home, 'profiles/director');
  state.routes = [{ home, profile: 'director' }];
  await applyGlobalBotModel(ref('b'));
  stageBotProvider(own, 'a', resolveCatalogTextApi(readCatalog(), ref('a'))!);
  await switchIndividualBotModel(state.routes[0], 'live', target('a'), true);
  expect(config(own).model.default).toBe('a-model');
  expect(config(path.join(state.roots[1], '.oxlyc/hermes-bots-native/profiles/director')).model.default).toBe('b-model');
  const result = await applyGlobalBotModel(ref('b'));
  expect(readCatalog().botModelRevision).toBe(2); expect(result.botSync.errors).toEqual([]);
  for (const dir of state.roots) {
    const botHome = path.join(dir, '.oxlyc/hermes-bots-native');
    for (const name of ['director', 'custom-bot']) {
      const folder = path.join(botHome, 'profiles', name);
      expect(config(folder).model.default).toBe('b-model'); expect(config(folder).approval.mode).toBe('ask');
      expect(fs.readFileSync(path.join(folder, 'state.db'), 'utf8')).toBe('history-must-stay');
      expect(fs.readFileSync(path.join(folder, '.env'), 'utf8')).toContain('UNRELATED=keep');
      expect(readBotSelection(folder).globalRevision).toBe(2);
    }
    expect(fs.readFileSync(path.join(botHome, 'draft.json'), 'utf8')).toBe('draft/attachment/queue');
  }
  expect(botModelSync.status(state.routes[0], 'live')).toMatchObject({ actual: { model: 'legacy' }, pending: target('b') });
  expect(state.rpc.mock.calls.every(row => !['prompt.submit', 'session.interrupt', 'session.delete'].includes(row[2]))).toBe(true);
});
it('reconciles a cold/restored session to the durable selection without deleting history', async () => {
  await applyGlobalBotModel(ref('b'));
  const route = { home: path.join(state.roots[1], '.oxlyc/hermes-bots-native'), profile: 'director' };
  await reconcileBotSession(route, 'cold-session', { model: 'old-stored-model', provider: 'old' });
  expect(state.rpc).toHaveBeenCalledWith(route.home, route.profile, 'config.set', expect.objectContaining({ session_id: 'cold-session', value: 'b-model --provider ' + target('b').provider + ' --session' }), 65_000);
});
it('does not resurrect deleted BOTs and reports partial live failures while keeping a retryable desired model', async () => {
  const home = path.join(state.roots[0], '.oxlyc/hermes-bots-native');
  fs.mkdirSync(path.join(home, 'profiles/.deleted')); fs.writeFileSync(path.join(home, 'profiles/.deleted/custom-bot'), '');
  state.routes = [{ home, profile: 'director' }];
  state.rpc.mockRejectedValue(new Error('offline'));
  const result = await applyGlobalBotModel(ref('a'));
  expect(result.botSync.errors).toContain('offline');
  expect(config(path.join(home, 'profiles/custom-bot')).model.default).toBe('legacy');
  expect(desiredBotModel(path.join(home, 'profiles/director'))).toMatchObject(target('a'));
});
it('keeps later local choices on bootstrap, but replaces legacy pinned defaults on a new global action', async () => {
  const home = path.join(state.roots[0], '.oxlyc/hermes-bots-native');
  const own = path.join(home, 'profiles/director');
  fs.writeFileSync(path.join(own, '.oxlyc-bot-model-selection.json'), JSON.stringify({ version: 2, source: 'hermes' }));
  await applyGlobalBotModel(ref('a'));
  stageBotProvider(own, 'b', resolveCatalogTextApi(readCatalog(), ref('b'))!);
  await switchIndividualBotModel({ home, profile: 'director' }, 's', target('b'), true);
  syncSavedBotModel(own); expect(config(own).model.default).toBe('b-model');
  await applyGlobalBotModel(ref('a')); expect(config(own).model.default).toBe('a-model');
});
it('applies global effort, isolates a later BOT effort, then overwrites it on the next global action', async () => {
  const home = path.join(state.roots[0], '.oxlyc/hermes-bots-native');
  const route = { home, profile: 'director' }, own = path.join(home, 'profiles/director');
  state.routes = [route];
  state.rpc.mockImplementation(async (_home, _profile, method) => method === 'session.active_list' ? { sessions: [{ id: 'reasoning' }] }
    : method === 'session.activate' ? { info: { ...target('a'), reasoning_effort: 'low', profile_name: 'director', running: true } }
      : method === 'model.options' ? { providers: [] } : { deferred: true });
  const first = await applyGlobalBotModel({ ...ref('a'), reasoningEffort: 'high' });
  expect(first.reasoning).toMatchObject({ selected: 'high', options: ['default', 'low', 'high', 'adaptive-next'] });
  expect(botModelSync.status(route, 'reasoning')).toMatchObject({ actual: { reasoningEffort: 'low' }, pending: { reasoningEffort: 'high' } });
  await switchIndividualBotReasoning(route, 'reasoning', 'low', 'a-model');
  expect(config(own).agent.reasoning_effort).toBe('low');
  expect(config(path.join(home, 'profiles/custom-bot')).agent.reasoning_effort).toBe('high');
  expect(readCatalog().defaultTextReasoningEffort).toBe('high');
  await applyGlobalBotModel(ref('a'));
  expect(config(own).agent.reasoning_effort).toBe('high');
  expect(state.rpc.mock.calls.some(row => row[2] === 'config.set' && String(row[3].value).endsWith('--reasoning high'))).toBe(true);
  const before = fs.readFileSync(path.join(own, 'config.yaml'), 'utf8');
  state.rpc.mockImplementation(async (_home, _profile, method) => {
    if (method === 'config.set') throw new Error('native rejected');
    return method === 'session.activate' ? { info: { ...target('a'), reasoning_effort: 'high' } } : { providers: [] };
  });
  await expect(switchIndividualBotReasoning(route, 'reasoning', 'low', 'a-model')).rejects.toThrow('native rejected');
  expect(fs.readFileSync(path.join(own, 'config.yaml'), 'utf8')).toBe(before);
});
it('rejects unsupported tiers before mutation and default clears only this model override', async () => {
  const own = path.join(state.roots[0], '.oxlyc/hermes-bots-native/profiles/director');
  const before = readCatalog().botModelRevision;
  await expect(applyGlobalBotModel({ ...ref('a'), reasoningEffort: 'none' })).rejects.toThrow('不支持');
  expect(readCatalog().botModelRevision).toBe(before);
  fs.appendFileSync(path.join(own, 'config.yaml'), 'agent:\n  reasoning_effort: high\n  reasoning_overrides:\n    openai/a-model: high\n    unrelated-model: low\n');
  await applyGlobalBotModel({ ...ref('a'), reasoningEffort: 'default' });
  expect(config(own).agent).toEqual({ reasoning_overrides: { 'unrelated-model': 'low' } });
});
