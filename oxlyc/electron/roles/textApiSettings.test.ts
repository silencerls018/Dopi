import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCatalog, setDefaultTextApi, migrateLegacyDefaultTextApi, upsertModelCatalogVendor, upsertModelCatalogModel, upsertModelCatalogVendorApiKey, deleteModelCatalogModel } from '../catalog/catalogStore';
import { migrateLegacyRoleTextApi, readRoleWorkspaceSettings, resolveRoleApiRuntime, saveRoleWorkspaceSettings, setRoleProfileDirResolverForTests } from './roleProfileStore';
import { syncCrewApiRuntimes, syncApiRuntimeToProfile, copyDirectorApiRuntimeToCrewProfiles } from '../ai/hermes/roleProfileSync';
import { ensureMainProfile } from '../ai/hermes/hermesHome';
import { parse } from 'yaml';

vi.mock('electron', async () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage,
}));

let root = '';
let hermes = '';
async function add(vendorKey: string) {
  upsertModelCatalogVendor({ key: vendorKey, name: vendorKey, enabled: true, authType: 'bearer', baseUrlHint: `https://${vendorKey}.example/v1` });
  await upsertModelCatalogVendorApiKey(vendorKey, { apiKey: `test-${vendorKey}`, enabled: true });
  upsertModelCatalogModel({ vendorKey, modelKey: 'same', labelZh: vendorKey, kind: 'text', enabled: true });
}
const ref = (vendorKey: string) => ({ vendorKey, modelKey: 'same' });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-api-'));
  hermes = path.join(root, '中文 space', 'hermes');
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'));
  vi.stubEnv('HERMES_HOME', hermes);
  for (const key of ['KEY', 'BASE_URL', 'MODEL', 'PROVIDER']) vi.stubEnv(`OXLYC_ONBOARDING_AGENT_${key}`, '');
  setRoleProfileDirResolverForTests(() => root);
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });

describe('persisted API selections and profile synchronization', () => {
  it('pins the first usable model, supports three providers, and retains unavailable explicit choices', async () => {
    await add('a'); await add('b'); await add('c');
    expect(readCatalog().defaultTextModel).toEqual(ref('a'));
    setDefaultTextApi(ref('b'));
    expect((await resolveRoleApiRuntime('p', 'director'))?.apiKey).toBe('test-b');
    upsertModelCatalogModel({ vendorKey: 'a', modelKey: 'another', kind: 'text' });
    expect(readCatalog().defaultTextModel).toEqual(ref('b'));
    deleteModelCatalogModel('b', 'same');
    expect(readCatalog().defaultTextModel).toEqual(ref('b'));
    expect(await resolveRoleApiRuntime('p', 'director')).toBeNull();
    expect(() => setDefaultTextApi(ref('missing'))).toThrow('不可用');
  });
  it('linked role selections refresh credentials and never overwrite other roles or saved manual fields', async () => {
    await add('a'); await add('b'); setDefaultTextApi(ref('a'));
    await saveRoleWorkspaceSettings('p', 'director', { apiMode: 'custom', customApiKey: 'manual', customApiModel: 'manual', customApiBaseUrl: 'https://manual.example/v1' });
    await saveRoleWorkspaceSettings('p', 'director', { apiMode: 'catalog', catalogVendorKey: 'b', catalogModelKey: 'same' });
    await upsertModelCatalogVendorApiKey('b', { apiKey: 'rotated', enabled: true });
    expect((await resolveRoleApiRuntime('p', 'director', ref('a')))?.apiKey).toBe('rotated');
    expect((await resolveRoleApiRuntime('p', 'gaffer'))?.apiKey).toBe('test-a');
    const persisted = fs.readFileSync(path.join(root, '.oxlyc', 'roles', 'director', 'settings.json'), 'utf8');
    expect(persisted).not.toContain('rotated');
    await saveRoleWorkspaceSettings('p', 'director', { apiMode: 'custom' });
    expect((await resolveRoleApiRuntime('p', 'director'))?.apiKey).toBe('manual');
    await saveRoleWorkspaceSettings('p', 'director', { apiMode: 'general' });
    expect((await resolveRoleApiRuntime('p', 'director'))?.apiKey).toBe('test-a');
  });
  it('migrates legacy global/role preferences once without overriding new settings', async () => {
    await add('a'); await add('b');
    migrateLegacyDefaultTextApi(ref('b'));
    expect(readCatalog().defaultTextModel).toEqual(ref('b'));
    setDefaultTextApi(ref('a')); migrateLegacyDefaultTextApi(ref('b'));
    expect(readCatalog().defaultTextModel).toEqual(ref('a'));
    migrateLegacyRoleTextApi('p', 'director', ref('b'));
    expect(await readRoleWorkspaceSettings('p', 'director')).toMatchObject({ apiMode: 'catalog', catalogVendorKey: 'b' });
    await saveRoleWorkspaceSettings('p', 'director', { apiMode: 'general' });
    migrateLegacyRoleTextApi('p', 'director', ref('b'));
    expect((await readRoleWorkspaceSettings('p', 'director')).apiMode).toBe('general');
    await saveRoleWorkspaceSettings('p', 'gaffer', { apiMode: 'custom', customApiModel: 'manual' });
    migrateLegacyRoleTextApi('p', 'gaffer', ref('b'));
    expect((await readRoleWorkspaceSettings('p', 'gaffer')).apiMode).toBe('custom');
  });
  it('migrates old main config on startup and survives an arbitrary installation path', () => {
    const main = path.join(hermes, 'profiles', 'oxlyc'); fs.mkdirSync(main, { recursive: true });
    fs.writeFileSync(path.join(main, 'config.yaml'), '# preserve\r\nmodel:\r\n  default: ""\r\n  provider: custom\r\n  default: old\r\n');
    ensureMainProfile();
    expect(parse(fs.readFileSync(path.join(main, 'config.yaml'), 'utf8')).model.default).toBe('old');
    const runtime = { provider: 'custom' as const, model: 'next', baseUrl: 'https://next.example/v1', apiKey: 'new-key' };
    syncApiRuntimeToProfile(runtime, main); const once = fs.readFileSync(path.join(main, 'config.yaml'), 'utf8');
    syncApiRuntimeToProfile(runtime, main);
    expect(fs.readFileSync(path.join(main, 'config.yaml'), 'utf8')).toBe(once);
    expect(once).toContain('# preserve');
  });
  it('departments use their own choices and main failures do not masquerade as director failures', async () => {
    await add('a'); await add('b'); setDefaultTextApi(ref('a'));
    for (const name of ['film-director', 'gaffer', 'cinematographer', 'production-designer', 'screenwriter', 'oxlyc']) fs.mkdirSync(path.join(hermes, 'profiles', name), { recursive: true });
    await saveRoleWorkspaceSettings('p', 'director', { apiMode: 'catalog', catalogVendorKey: 'b', catalogModelKey: 'same' });
    await saveRoleWorkspaceSettings('p', 'gaffer', { apiMode: 'catalog', catalogVendorKey: 'b', catalogModelKey: 'same' });
    const mainFile = path.join(hermes, 'profiles', 'oxlyc', 'config.yaml');
    fs.writeFileSync(mainFile, 'unrelated:\n  secret: private\n  secret: do-not-print\n');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(syncCrewApiRuntimes('p')).resolves.toBeUndefined();
    expect(fs.readFileSync(mainFile, 'utf8')).toContain('do-not-print');
    expect(parse(fs.readFileSync(path.join(hermes, 'profiles', 'gaffer', 'config.yaml'), 'utf8')).model.base_url).toBe('https://b.example/v1');
    expect(parse(fs.readFileSync(path.join(hermes, 'profiles', 'cinematographer', 'config.yaml'), 'utf8')).model.base_url).toBe('https://a.example/v1');
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/private|do-not-print/);
    // Bootstrap/role-list refresh must also preserve catalog overrides.
    copyDirectorApiRuntimeToCrewProfiles();
    expect(parse(fs.readFileSync(path.join(hermes, 'profiles', 'gaffer', 'config.yaml'), 'utf8')).model.base_url).toBe('https://b.example/v1');
    warn.mockRestore();
  });
  it('reports the exact department with an invalid selection instead of using stale credentials', async () => {
    await add('a'); await add('b');
    fs.mkdirSync(path.join(hermes, 'profiles', 'gaffer'), { recursive: true });
    await saveRoleWorkspaceSettings('p', 'gaffer', { apiMode: 'catalog', catalogVendorKey: 'b', catalogModelKey: 'same' });
    deleteModelCatalogModel('b', 'same');
    await expect(syncCrewApiRuntimes('p')).rejects.toThrow('gaffer：部门模型同步，首选文本 API 不可用，请检查默认或角色 API 设置');
  });
});
