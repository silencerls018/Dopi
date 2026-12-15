import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
type CatalogFixture = {
  vendors: { key: string; name: string }[];
  models: { kind: 'text' | 'image'; enabled: boolean; vendorKey: string; modelKey: string; modelAlias?: string; meta?: Record<string, unknown> }[];
  defaultTextModel?: { vendorKey: string; modelKey: string };
};
const { state, catalog, resolveRuntime, sync, roles, saveRole, nativeCapabilities, restoreWorkBuddy } = vi.hoisted(() => ({
  state: { root: '', compatibility: false }, catalog: { current: { vendors: [], models: [] } as CatalogFixture },
  resolveRuntime: vi.fn(), sync: vi.fn(), roles: vi.fn((): { id: string }[] => []), saveRole: vi.fn(),
  nativeCapabilities: vi.fn(), restoreWorkBuddy: vi.fn(),
}));
vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => state.compatibility }));
vi.mock('../ai/hermes/hermesHome', () => ({ hermesProfileHome: (profile: string) => path.join(state.root, profile) }));
vi.mock('../catalog/catalogStore', () => ({ readCatalog: () => catalog.current }));
vi.mock('../catalog/generalApiRuntime', () => ({ resolveCatalogTextApi: resolveRuntime }));
vi.mock('../ai/hermes/roleProfileSync', () => ({ syncApiRuntimeToProfile: sync, profileNameForRole: (value: string) => value === 'director' ? 'film-director' : value }));
vi.mock('../roles/roleProfileStore', () => ({ listProjectRoleProfiles: roles, saveRoleCatalogSelection: saveRole }));
vi.mock('../ai/workbuddyAgent/service', () => ({ restoreWorkBuddyAgentBackend: restoreWorkBuddy }));
vi.mock('./desktopBotModelCapabilities', async importOriginal => ({
  ...await importOriginal<typeof import('./desktopBotModelCapabilities')>(), nativeBotModelCapabilities: nativeCapabilities,
}));
import { botModelOptions, catalogProviderName, catalogProviderSlug, handleBotModelRequest } from './desktopBotModels';
import { desiredBotModel, saveBotModelTarget, syncSavedBotModel } from './botModelConfig';
import { LEGACY_NATIVE_TEXT_VENDORS } from '../shared/legacyNativeTextBridge';
let root: string;
const profile = 'film-director';
const config = () => path.join(root, profile, 'config.yaml');
const rpc = vi.fn<Parameters<typeof botModelOptions>[2]>();
beforeEach(() => {
  state.compatibility = false;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-models-')); state.root = root;
  fs.mkdirSync(path.dirname(config()), { recursive: true });
  fs.writeFileSync(config(), '# preserved\nmodel:\n  default: original\n  provider: custom:original\n  base_url: https://original.example/v1\nagent:\n  reasoning_effort: high\napproval:\n  mode: ask\n');
  fs.writeFileSync(path.join(root, profile, '.env'), 'OPENAI_API_KEY=existing-generic\nUNRELATED=keep\n');
  catalog.current = { vendors: [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }], models: [
    { kind: 'text', enabled: true, vendorKey: 'a', modelKey: 'internal-a', modelAlias: 'same', meta: { supports_reasoning: true, reasoning: { supported_efforts: ['high'] } } },
    { kind: 'text', enabled: true, vendorKey: 'b', modelKey: 'internal-b', modelAlias: 'same', meta: {} },
    { kind: 'image', enabled: true, vendorKey: 'a', modelKey: 'image' },
  ], defaultTextModel: { vendorKey: 'a', modelKey: 'internal-a' } };
  resolveRuntime.mockReset(); resolveRuntime.mockImplementation((_catalog, ref) => ({ provider: 'custom', model: 'same', baseUrl: `https://${ref.vendorKey}.example/v1`, apiKey: 'isolated-provider-key' }));
  sync.mockReset(); roles.mockReset(); roles.mockReturnValue([]); saveRole.mockReset(); rpc.mockReset(); rpc.mockResolvedValue({ providers: [], model: 'same', provider: 'custom:original' });
  nativeCapabilities.mockReset(); nativeCapabilities.mockResolvedValue(null); restoreWorkBuddy.mockReset(); restoreWorkBuddy.mockResolvedValue(undefined);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('keeps the picker usage read scoped to the selected BOT without rebuilding the catalog', async () => {
  const usage = { providers: [{ slug: 'example', usage: { unavailable: true } }] };
  rpc.mockResolvedValueOnce(usage);
  const result = await handleBotModelRequest(profile, { kind: 'catalog-models', picker_usage: true,
    profile: 'other', session_id: 'unrelated', refresh: true }, rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(profile, 'model.options',
    { profile, explicit_only: true, picker_usage: true }, 30_000);
  expect(result).toEqual(usage);
  expect(resolveRuntime).not.toHaveBeenCalled();
});

it('stages a dedicated endpoint and credential without replacing defaults, generic auth, comments, or approval settings', async () => {
  const result = await handleBotModelRequest(profile, { kind: 'prepare-catalog-model', vendorKey: 'a', modelKey: 'same' }, rpc);
  expect(result).toEqual({ model: 'same', provider: `custom:${catalogProviderName('a')}` });
  const written = fs.readFileSync(config(), 'utf8');
  expect(written).toContain('# preserved'); expect(written).not.toContain('isolated-provider-key');
  expect(parse(written)).toMatchObject({ model: { default: 'original', provider: 'custom:original' }, approval: { mode: 'ask' }, agent: { reasoning_effort: 'high' } });
  const env = fs.readFileSync(path.join(root, profile, '.env'), 'utf8');
  expect(env).toContain('OPENAI_API_KEY=existing-generic'); expect(env).toContain('UNRELATED=keep'); expect(env).toContain('isolated-provider-key');
  expect(sync).not.toHaveBeenCalled(); expect(rpc).not.toHaveBeenCalled();
});
it('isolates two accounts with the same model id and maps only the live account as current', async () => {
  await handleBotModelRequest(profile, { kind: 'prepare-catalog-model', vendorKey: 'a', modelKey: 'same' }, rpc);
  await handleBotModelRequest(profile, { kind: 'prepare-catalog-model', vendorKey: 'b', modelKey: 'same' }, rpc);
  rpc.mockResolvedValue({ providers: [{ slug: `custom:${catalogProviderName('a')}`, models: ['same'], name: 'Own' }], model: 'same', provider: `custom:${catalogProviderName('b')}` });
  const options = await botModelOptions(profile, { session_id: 'runtime' }, rpc);
  expect(options.providers).toHaveLength(2); expect(options.currentCatalogProvider).toBe(catalogProviderSlug('b'));
  expect(options.providers[0].aliases).not.toContain(`custom:${catalogProviderName('b')}`);
  const providers = parse(fs.readFileSync(config(), 'utf8')).providers;
  expect(Object.keys(providers)).toHaveLength(2);
  expect(providers[catalogProviderName('a')].key_env).not.toBe(providers[catalogProviderName('b')].key_env);
});
it('keeps the running session selection when the settings directory already follows a newer default', async () => {
  rpc.mockResolvedValue({ providers: [], model: 'next', provider: 'custom:next' });
  const options = await botModelOptions(profile, { session_id: 'runtime', model: 'actual', provider: 'custom:actual' }, rpc);
  expect(options).toMatchObject({ model: 'actual', provider: 'custom:actual' });
});
it('keeps all official providers and follows changed runtime capabilities and future effort names', async () => {
  rpc.mockResolvedValue({ providers: [
    { slug: 'oauth-provider', name: 'Official OAuth', models: ['official'], unavailable_models: ['locked'], pricing: { official: { input: '1' } } },
    { slug: `custom:${catalogProviderName('a')}`, name: 'A', models: ['same', 'runtime-only'], pricing: { same: { input: '2' } }, unavailable_models: ['same'], capabilities: { same: { reasoning: true, efforts: ['adaptive-next'], can_disable_reasoning: false } } },
  ], model: 'same', provider: `custom:${catalogProviderName('a')}` });
  const before = await botModelOptions(profile, {}, rpc);
  expect(before.providers.find(value => value.slug === 'oauth-provider')).toMatchObject({ unavailable_models: ['locked'], pricing: { official: { input: '1' } } });
  expect(before.providers[0].capabilities?.same).toEqual({ reasoning: true, efforts: ['adaptive-next'], can_disable_reasoning: false });
  expect(before.providers[0]).toMatchObject({ pricing: { same: { input: '2' } }, unavailable_models: ['same'] });
  expect(before.providers.find(value => value.slug === `custom:${catalogProviderName('a')}`)?.models).toEqual(['runtime-only']);
  rpc.mockResolvedValue({ providers: [{ slug: `custom:${catalogProviderName('a')}`, models: ['same'], capabilities: { same: { reasoning: false } } }] });
  expect((await botModelOptions(profile, { refresh: true }, rpc)).providers[0].capabilities?.same.reasoning).toBe(false);
  expect(rpc).toHaveBeenLastCalledWith(profile, 'model.options', expect.objectContaining({ refresh: true }), 60000);
});
it('leaves configuration byte-for-byte intact when a selected model becomes unavailable', async () => {
  const oldConfig = fs.readFileSync(config()); const oldEnv = fs.readFileSync(path.join(root, profile, '.env'));
  resolveRuntime.mockReturnValue(null);
  await expect(handleBotModelRequest(profile, { kind: 'prepare-catalog-model', vendorKey: 'a', modelKey: 'same' }, rpc)).rejects.toThrow('不可用');
  expect(fs.readFileSync(config()).equals(oldConfig)).toBe(true); expect(fs.readFileSync(path.join(root, profile, '.env')).equals(oldEnv)).toBe(true);
});
it('persists defaults only on the explicit action and updates the role selection authority without changing general text', async () => {
  roles.mockReturnValue([{ id: 'director' }]);
  await handleBotModelRequest(profile, { kind: 'save-bot-model-default', projectId: 'project', vendorKey: 'b', modelKey: 'same' }, rpc);
  expect(sync).not.toHaveBeenCalled(); expect(saveRole).toHaveBeenCalledWith('project', 'director', { vendorKey: 'b', modelKey: 'internal-b' });
  expect(parse(fs.readFileSync(config(), 'utf8')).model).toMatchObject({ default: 'same', provider: `custom:${catalogProviderName('b')}` });
  expect(catalog.current.defaultTextModel).toEqual({ vendorKey: 'a', modelKey: 'internal-a' });
});
it('keeps a newer model and provider saved directly by the official BOT Webapp', async () => {
  await handleBotModelRequest(profile, { kind: 'save-bot-model-default', vendorKey: 'b', modelKey: 'same' }, rpc);
  const home = path.dirname(config());
  const local = parse(fs.readFileSync(config(), 'utf8'));
  local.model = { default: 'native-choice', provider: 'native-provider' };
  fs.writeFileSync(config(), JSON.stringify(local));
  expect(syncSavedBotModel(home, { officialWebapp: true })).toBe(true);
  expect(parse(fs.readFileSync(config(), 'utf8')).model).toEqual(local.model);
  expect(desiredBotModel(home)).toMatchObject({ model: 'native-choice', provider: 'native-provider' });
});

it('does not persist reasoning when the live gateway rejects it', async () => {
  const old = fs.readFileSync(config());
  rpc.mockImplementation(async (_profile?: unknown, method?: unknown) => { if (method === 'config.set') throw new Error('unsupported by current runtime'); return { providers: [] }; });
  await expect(handleBotModelRequest(profile, { kind: 'set-bot-reasoning', provider: catalogProviderSlug('a'), model: 'same', effort: 'high', session_id: 'runtime' }, rpc)).rejects.toThrow('unsupported');
  expect(fs.readFileSync(config()).equals(old)).toBe(true);
});
it('keeps an explicit BOT default across bootstrap and refreshes only its own credentials', async () => {
  await handleBotModelRequest(profile, { kind: 'save-bot-model-default', vendorKey: 'b', modelKey: 'same' }, rpc);
  resolveRuntime.mockReturnValue({ provider: 'custom', model: 'same-updated', baseUrl: 'https://b-new.example/v1', apiKey: 'updated-isolated-key' });
  expect(syncSavedBotModel(path.join(root, profile))).toBe(true);
  const saved = parse(fs.readFileSync(config(), 'utf8'));
  expect(saved.model).toMatchObject({ default: 'same-updated', provider: `custom:${catalogProviderName('b')}` });
  const env = fs.readFileSync(path.join(root, profile, '.env'), 'utf8');
  expect(env).toContain('OPENAI_API_KEY=existing-generic'); expect(env).toContain('updated-isolated-key');
  const previous = fs.readFileSync(config());
  resolveRuntime.mockReturnValue(null);
  expect(() => syncSavedBotModel(path.join(root, profile))).toThrow('不可用');
  expect(fs.readFileSync(config()).equals(previous)).toBe(true);
});
it('preserves confirmation and native Hermes default authority when switching away from a saved catalog default', async () => {
  await handleBotModelRequest(profile, { kind: 'save-bot-model-default', vendorKey: 'b', modelKey: 'same' }, rpc);
  const marker = path.join(root, profile, '.oxlyc-bot-model-selection.json');
  rpc.mockImplementation(async (_profile, method, params) => method === 'model.options'
    ? { providers: [{ slug: 'oauth-provider', name: 'OAuth', models: ['official'] }] }
    : { confirm_required: params.confirm_expensive_model !== true });
  const payload = { kind: 'save-bot-model-default', provider: 'oauth-provider', modelKey: 'official', session_id: 'runtime' };
  expect(await handleBotModelRequest(profile, payload, rpc)).toMatchObject({ confirm_required: true });
  expect(JSON.parse(fs.readFileSync(marker, 'utf8')).version).toBe(1);
  expect(await handleBotModelRequest(profile, { ...payload, confirm_expensive_model: true }, rpc)).toMatchObject({ confirm_required: false });
  expect(JSON.parse(fs.readFileSync(marker, 'utf8'))).toMatchObject({ version: 2, source: 'hermes', globalRevision: 0 });
  const previous = fs.readFileSync(config());
  resolveRuntime.mockClear();
  expect(syncSavedBotModel(path.join(root, profile))).toBe(true);
  expect(resolveRuntime).not.toHaveBeenCalled();
  expect(fs.readFileSync(config()).equals(previous)).toBe(true);
});
it('rejects a capability-declared unsupported effort and ambiguous identity before writes', async () => {
  const old = fs.readFileSync(config());
  await expect(handleBotModelRequest(profile, { kind: 'set-bot-reasoning', provider: catalogProviderSlug('a'), model: 'same', effort: 'ultra' }, rpc)).rejects.toThrow('不支持');
  await expect(handleBotModelRequest(profile, { kind: 'set-bot-reasoning', provider: 'unknown', model: 'same', effort: 'high' }, rpc)).rejects.toThrow('来源');
  expect(fs.readFileSync(config()).equals(old)).toBe(true);
});
it('surfaces an incompatible updated RPC schema without inventing a fallback catalog or altering settings', async () => {
  rpc.mockResolvedValue({ changed_schema: [] });
  await expect(botModelOptions(profile, {}, rpc)).rejects.toThrow('兼容');
  expect(sync).not.toHaveBeenCalled();
});
it('does not infer a second current account from endpoint metadata after a catalog endpoint changes', async () => {
  const named = catalogProviderName('a');
  fs.appendFileSync(config(), `providers:\n  ${named}:\n    base_url: https://b.example/v1\n`);
  rpc.mockResolvedValue({ providers: [], model: 'same', provider: `custom:${named}` });
  const options = await botModelOptions(profile, {}, rpc);
  expect(options.currentCatalogProvider).toBe(catalogProviderSlug('a'));
  expect(options.providers.find(row => row.slug === catalogProviderSlug('b'))?.aliases).not.toContain(`custom:${named}`);
});
it('merges both bare and custom-prefixed gateway rows of a staged account without duplicate models or losing runtime-only models', async () => {
  const named = catalogProviderName('a');
  rpc.mockResolvedValue({ providers: [
    { slug: `custom:${named}`, name: 'A', models: ['same', 'runtime-only'], capabilities: { same: { reasoning: true } } },
    { slug: named, name: named, models: ['same', 'runtime-only'], aliases: [`custom:${named}`, named] },
  ], model: 'same', provider: `custom:${named}` });
  const options = await botModelOptions(profile, {}, rpc);
  expect(options.providers.filter(row => row.models.includes('same'))).toHaveLength(2);
  expect(options.providers.filter(row => row.models.includes('runtime-only'))).toHaveLength(1);
  expect(options.providers.find(row => row.models.includes('runtime-only'))?.models).toEqual(['runtime-only']);
  expect(options.providers.find(row => row.slug === catalogProviderSlug('a'))?.aliases).toContain(named);
  rpc.mockImplementation(async (_profile, method) => method === 'model.options' ? { providers: [
    { slug: named, name: named, models: ['same', 'runtime-only'] },
  ], model: 'runtime-only', provider: `custom:${named}` } : { confirm_required: false });
  await expect(handleBotModelRequest(profile, { kind: 'save-bot-model-default', provider: `custom:${named}`, modelKey: 'runtime-only', session_id: 'runtime' }, rpc)).resolves.toMatchObject({ confirm_required: false });
});
it.each([false, true])('gates Qoder aliases according to compatibility=%s while retaining the current identity', async enabled => {
  state.compatibility = enabled;
  catalog.current.vendors.push({ key: 'qoder-agent', name: 'Qoder（本机登录额度）' });
  catalog.current.models.push({ kind: 'text', enabled: true, vendorKey: 'qoder-agent', modelKey: 'qoder-agent' });
  resolveRuntime.mockImplementation((_catalog, ref) => ({ provider: 'custom', model: ref.vendorKey === 'qoder-agent' ? 'qoder-agent' : 'same', baseUrl: ref.vendorKey === 'qoder-agent' ? 'http://127.0.0.1:49253/v1' : `https://${ref.vendorKey}.example/v1`, apiKey: 'isolated-provider-key' }));
  nativeCapabilities.mockImplementation(async key => key === 'qoder-agent' ? { available: true, actualModel: 'Qwen-live' } : null);
  fs.appendFileSync(config(), 'providers:\n  oxlyc-loopback:\n    base_url: http://127.0.0.1:49253/v1\n    default_model: qoder-agent\n');
  rpc.mockResolvedValue({ providers: [
    { slug: 'openai-api', name: 'OpenAI API', models: ['qoder-agent', 'gpt-real'] },
    { slug: 'oxlyc-loopback', name: 'oxlyc-loopback', models: ['qoder-agent'] },
  ], model: 'qoder-agent', provider: 'oxlyc-loopback' });
  const options = await botModelOptions(profile, {}, rpc);
  expect(options.providers.filter(row => row.models.includes('qoder-agent'))).toHaveLength(enabled ? 1 : 0);
  expect(options.currentCatalogProvider).toBe(enabled ? catalogProviderSlug('qoder-agent') : undefined);
  expect(options).toMatchObject({ model: 'qoder-agent', provider: 'oxlyc-loopback' });
  if (enabled) {
    expect(options.nativeAccountWarnings).toBeUndefined();
    expect(await handleBotModelRequest(profile, { kind: 'prepare-catalog-model', vendorKey: 'qoder-agent', modelKey: 'qoder-agent' }, rpc))
      .toEqual({ model: 'qoder-agent', provider: `custom:${catalogProviderName('qoder-agent')}` });
    await handleBotModelRequest(profile, { kind: 'save-bot-model-default', vendorKey: 'qoder-agent', modelKey: 'qoder-agent' }, rpc);
    expect(desiredBotModel(path.join(root, profile))).toMatchObject({ model: 'qoder-agent', provider: `custom:${catalogProviderName('qoder-agent')}` });
  } else expect(options.nativeAccountWarnings).toEqual([expect.stringContaining('兼容模式当前已关闭')]);
  expect(options.providers.find(row => row.slug === 'openai-api')?.models).toEqual(['gpt-real']);
});
it('hides disabled native accounts and removed managed API accounts even if Hermes retained their credentials', async () => {
  catalog.current.vendors.push({ key: 'qoder-agent', name: 'Qoder' });
  catalog.current.models.push({ kind: 'text', enabled: true, vendorKey: 'qoder-agent', modelKey: 'qoder-agent' });
  nativeCapabilities.mockImplementation(async key => key === 'qoder-agent' ? { available: false } : null);
  fs.appendFileSync(config(), 'providers:\n  oxlyc-loopback:\n    base_url: http://127.0.0.1:49253/v1\n    default_model: qoder-agent\n');
  rpc.mockResolvedValue({ providers: [
    { slug: 'openai-api', name: 'OpenAI API', models: ['qoder-agent'] },
    { slug: 'custom:oxlyc-loopback', name: 'Local', models: ['qoder-agent'] },
    { slug: `custom:${catalogProviderName('qoder-agent')}`, name: 'Qoder', models: ['qoder-agent'] },
    { slug: `custom:${catalogProviderName('removed-api')}`, name: 'Removed API', models: ['Atria-Dawn-Preview'] },
    { slug: 'official', name: 'Official', models: ['official-model'] },
  ] });
  const options = await botModelOptions(profile, {}, rpc);
  expect(options.providers).toHaveLength(3);
  expect(options.providers.flatMap(row => row.models)).not.toContain('qoder-agent');
  expect(options.providers.flatMap(row => row.models)).not.toContain('Atria-Dawn-Preview');
  const before = fs.readFileSync(config());
  await expect(handleBotModelRequest(profile, { kind: 'prepare-catalog-model', vendorKey: 'qoder-agent', modelKey: 'qoder-agent' }, rpc)).rejects.toThrow('本机账号');
  expect(fs.readFileSync(config()).equals(before)).toBe(true);
});
it('keeps a configured external API model without requiring a local installation and filters an orphaned generic bridge row', async () => {
  catalog.current.vendors.push({ key: 'api-atria-asi-ai', name: 'Atria' });
  catalog.current.models.push({ kind: 'text', enabled: true, vendorKey: 'api-atria-asi-ai', modelKey: 'Atria-Dawn-Preview' });
  resolveRuntime.mockImplementation((_catalog, ref) => ({ provider: 'custom', model: ref.vendorKey === 'api-atria-asi-ai' ? 'Atria-Dawn-Preview' : 'same', baseUrl: `https://${ref.vendorKey}.example/v1`, apiKey: 'isolated-provider-key' }));
  rpc.mockResolvedValue({ providers: [{ slug: 'openai-api', name: 'OpenAI API', models: ['qoder-agent', 'gpt-real'] }] });
  const options = await botModelOptions(profile, {}, rpc);
  expect(options.providers.find(row => row.slug === catalogProviderSlug('api-atria-asi-ai'))).toMatchObject({ name: 'Atria（API）', models: ['Atria-Dawn-Preview'] });
  expect(options.providers.find(row => row.slug === 'openai-api')?.models).toEqual(['gpt-real']);
});
it.each([false, true])('only restores WorkBuddy with compatibility=%s when refreshing model choices', async enabled => {
  state.compatibility = enabled;
  restoreWorkBuddy.mockImplementation(async () => {
    catalog.current.vendors.push({ key: 'workbuddy-agent', name: 'WorkBuddy（本机登录额度）' });
    catalog.current.models.push({ kind: 'text', enabled: true, vendorKey: 'workbuddy-agent', modelKey: 'workbuddy-agent' });
  });
  nativeCapabilities.mockImplementation(async key => key === 'workbuddy-agent' ? { available: true } : null);
  const options = await botModelOptions(profile, { refresh: true }, rpc);
  expect(restoreWorkBuddy).toHaveBeenCalledTimes(enabled ? 1 : 0);
  expect(!!options.providers.find(row => row.slug === catalogProviderSlug('workbuddy-agent'))).toBe(enabled);
  expect(options.providers.find(row => row.slug === catalogProviderSlug('a'))?.name).toBe('A（API）');
});

it.each(LEGACY_NATIVE_TEXT_VENDORS)('keeps disabled %s history intact while rejecting saves and new turns', async vendorKey => {
  const home = path.join(root, profile);
  const marker = path.join(home, '.oxlyc-bot-model-selection.json');
  const target = { model: vendorKey, provider: `custom:${catalogProviderName(vendorKey)}` };
  fs.writeFileSync(marker, JSON.stringify({ version: 1, vendorKey, modelKey: vendorKey, selectionId: 'original', ...target }));
  const files = [config(), path.join(home, '.env'), marker];
  const before = files.map(file => fs.readFileSync(file, 'utf8'));
  expect(syncSavedBotModel(home, { allowUnavailable: true })).toBe(true);
  expect(() => desiredBotModel(home)).toThrow('兼容模式当前已关闭');
  expect(() => saveBotModelTarget(home, { ...target, reasoningEffort: 'low' })).toThrow('兼容模式当前已关闭');
  await expect(handleBotModelRequest(profile, { kind: 'prepare-catalog-model', vendorKey, modelKey: vendorKey }, rpc)).rejects.toThrow('兼容模式当前已关闭');
  await expect(handleBotModelRequest(profile, { kind: 'save-bot-model-default', modelKey: vendorKey, provider: target.provider }, rpc)).rejects.toThrow('兼容模式当前已关闭');
  expect(rpc).not.toHaveBeenCalled();
  expect(files.map(file => fs.readFileSync(file, 'utf8'))).toEqual(before);
  // Older Hermes-saved named-provider choices and pre-marker YAML remain guarded.
  fs.writeFileSync(marker, JSON.stringify({ version: 2, source: 'hermes', selectionId: 'original', ...target }));
  expect(syncSavedBotModel(home, { allowUnavailable: true })).toBe(true);
  expect(() => desiredBotModel(home)).toThrow('兼容模式当前已关闭');
  fs.rmSync(marker);
  fs.writeFileSync(config(), `model:\n  default: ${vendorKey}\n  provider: ${target.provider}\n`);
  expect(() => desiredBotModel(home)).toThrow('兼容模式当前已关闭');
});

it('gates direct official Codex OAuth without hiding other official providers or rewriting saved choices', async () => {
  const home = path.join(root, profile);
  const target = { model: 'gpt-real', provider: 'openai-codex' };
  rpc.mockResolvedValue({ providers: [{ slug: 'openai-codex', name: 'Codex OAuth', models: ['gpt-real'] }] });
  expect((await botModelOptions(profile, {}, rpc)).providers.find(row => row.slug === 'openai-codex')).toBeUndefined();
  const before = fs.readFileSync(config(), 'utf8');
  expect(() => saveBotModelTarget(home, target)).toThrow('兼容模式当前已关闭');
  expect(fs.readFileSync(config(), 'utf8')).toBe(before);
  state.compatibility = true;
  rpc.mockResolvedValue({ providers: [{ slug: 'openai-codex', name: 'Codex OAuth', models: ['gpt-real'] }] });
  expect((await botModelOptions(profile, {}, rpc)).providers.find(row => row.slug === 'openai-codex')?.models).toEqual(['gpt-real']);
  saveBotModelTarget(home, target);
  expect(desiredBotModel(home)).toMatchObject(target);
  const saved = fs.readFileSync(config(), 'utf8');
  state.compatibility = false;
  expect(syncSavedBotModel(home, { allowUnavailable: true })).toBe(true);
  expect(() => desiredBotModel(home)).toThrow('兼容模式当前已关闭');
  expect(fs.readFileSync(config(), 'utf8')).toBe(saved);
});
it('removes obsolete shared bridge providers when explicitly saving a staged account', async () => {
  fs.appendFileSync(config(), 'providers:\n  oxlyc-loopback:\n    base_url: http://127.0.0.1:49253/v1\n    default_model: qoder-agent\n  oxlyc-bot-text:\n    base_url: https://old.example/v1\n  user-owned:\n    base_url: https://keep.example/v1\n');
  await handleBotModelRequest(profile, { kind: 'save-bot-model-default', vendorKey: 'b', modelKey: 'same' }, rpc);
  const providers = parse(fs.readFileSync(config(), 'utf8')).providers;
  expect(providers['oxlyc-loopback']).toBeUndefined(); expect(providers['oxlyc-bot-text']).toBeUndefined();
  expect(providers['user-owned']).toMatchObject({ base_url: 'https://keep.example/v1' });
  expect(providers[catalogProviderName('b')]).toMatchObject({ key_env: expect.any(String) });
});
