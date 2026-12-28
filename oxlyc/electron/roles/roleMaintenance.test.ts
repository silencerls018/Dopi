import { ipcMain } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { roleProfileHome, roleWikiHome } from '../ai/hermes/roleProfileSync';
import * as projects from '../projects/repository';
import { testSafeStorage } from '../testSupport/testSafeStorage';
import { registerRoleProfileIpc } from './roleProfileIpc';
import { setRoleProfileDirResolverForTests } from './roleProfileStore';

vi.mock('electron', async () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage,
  ipcMain: { handle: vi.fn() },
}));

let root: string;
const settingsPath = (role = 'director') => path.join(root, '.oxlyc', 'roles', role, 'settings.json');
const ciphertext = { apiKey: Buffer.from('fixture-key').toString('base64'), enc: 'safeStorage', enabled: false };

function write(file: string, value: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
}

async function invoke(action: string, payload: Record<string, unknown> = {}) {
  const handler = vi.mocked(ipcMain.handle).mock.calls.find(([channel]) => channel === 'oxlyc:role-profiles:' + action)?.[1];
  if (!handler) throw new Error('Missing handler ' + action);
  return handler({} as Electron.IpcMainInvokeEvent, { projectId: 'project', roleId: 'director', ...payload });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-role-maintenance-'));
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'));
  vi.stubEnv('HERMES_HOME', path.join(root, 'hermes'));
  setRoleProfileDirResolverForTests(() => root);
  vi.mocked(ipcMain.handle).mockClear();
  registerRoleProfileIpc();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('role maintenance IPC', () => {
  it('lists new projects without creating settings, personas or skill templates', async () => {
    await invoke('migrate-text-apis', { roles: {} });
    const { roles } = await invoke('maintenance');
    expect(roles).toContainEqual({
      id: 'director', name: '导演', defaultsAvailable: true, apiMode: 'general',
      hasCustomApi: false, wikiReadEnabled: false, wikiHasContent: false,
    });
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('migrates valid choices independently of a damaged role and skips Wiki reads on the API tab', async () => {
    write(settingsPath(), '{broken');
    const choice = { vendorKey: 'text', modelKey: 'old' };
    await invoke('migrate-text-apis', { roles: { director: choice, gaffer: choice } });
    expect(fs.readFileSync(settingsPath(), 'utf8')).toBe('{broken');
    expect(JSON.parse(fs.readFileSync(settingsPath('gaffer'), 'utf8'))).toMatchObject({ apiMode: 'catalog', catalogModelKey: 'old' });
    expect(fs.existsSync(roleProfileHome('director'))).toBe(false);
    write(path.join(roleWikiHome('director'), 'pages', 'page.md'), 'fixture');
    const reads = vi.spyOn(fs, 'readdirSync');
    const { roles } = await invoke('maintenance', { scope: 'connections' });
    expect(reads).not.toHaveBeenCalled();
    expect(roles).toContainEqual({ id: 'director', name: '导演', apiMode: 'general', hasCustomApi: false, settingsUnavailable: true });
    expect(roles).toContainEqual(expect.objectContaining({ id: 'gaffer', apiMode: 'catalog' }));
  });

  it('reports dormant keys, manual modes and real Wiki content without opening any key or returning files', async () => {
    write(settingsPath(), JSON.stringify({ apiMode: 'general', customApiKeyRecord: ciphertext, customApiBaseUrl: 'private-host' }));
    write(settingsPath('screenwriter'), JSON.stringify({ apiMode: 'custom', wikiReadEnabled: true }));
    write(settingsPath('gaffer'), JSON.stringify({ apiMode: 'catalog', customApiKeyRecord: { apiKey: '' } }));
    write(path.join(root, '.oxlyc', 'roles', 'index.json'), JSON.stringify({ roles: [{ id: 'mine', name: '自定义' }] }));
    write(path.join(roleWikiHome('director'), 'index.md'), 'index');
    write(path.join(roleWikiHome('screenwriter'), 'pages', 'script.md'), 'knowledge');
    const decrypt = vi.spyOn(testSafeStorage, 'decryptStringAsync');
    const { roles } = await invoke('maintenance');
    expect(roles).toContainEqual({
      id: 'director', name: '导演', defaultsAvailable: true, apiMode: 'general',
      hasCustomApi: true, wikiReadEnabled: false, wikiHasContent: false,
    });
    expect(roles).toContainEqual(expect.objectContaining({ id: 'screenwriter', hasCustomApi: true, wikiReadEnabled: true, wikiHasContent: true }));
    expect(roles).toContainEqual(expect.objectContaining({ id: 'gaffer', apiMode: 'catalog', hasCustomApi: false }));
    expect(roles).toContainEqual(expect.objectContaining({ id: 'mine', defaultsAvailable: false }));
    expect(decrypt).not.toHaveBeenCalled();
    await expect(invoke('get-api-settings', { roleId: 'missing' })).rejects.toThrow();
    const { settings } = await invoke('get-api-settings');
    expect(settings).toMatchObject({ roleId: 'director', customApiKey: 'fixture-key', customApiBaseUrl: 'private-host' });
    for (const field of ['soul', 'skills', 'wikiReadEnabled', 'customApiKeyRecord']) expect(settings).not.toHaveProperty(field);
    expect(decrypt).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(roleProfileHome('director'))).toBe(false);
  });

  it('recognizes keyless manual URLs or models while excluding dormant empty defaults', async () => {
    write(settingsPath(), JSON.stringify({ apiMode: 'general', customApiBaseUrl: 'http://intranet.test/v1' }));
    write(settingsPath('screenwriter'), JSON.stringify({ apiMode: 'catalog', customApiModel: 'on-device' }));
    write(settingsPath('gaffer'), JSON.stringify({ apiMode: 'general', customApiBaseUrl: ' ', customApiModel: '', customApiType: 'openai-compatible' }));
    const { roles } = await invoke('maintenance');
    expect(roles).toContainEqual(expect.objectContaining({ id: 'director', hasCustomApi: true }));
    expect(roles).toContainEqual(expect.objectContaining({ id: 'screenwriter', hasCustomApi: true }));
    expect(roles).toContainEqual(expect.objectContaining({ id: 'gaffer', hasCustomApi: false }));
    expect(JSON.stringify(roles)).not.toMatch(/intranet|on-device/);
  });

  it.each(['private-key-invalid-json', '[]', '{"customApiKeyRecord":{"apiKey":123}}'])(
    'isolates an unreadable role, redacts parse errors and refuses to overwrite it (%#)', async bad => {
      write(settingsPath(), bad);
      write(settingsPath('gaffer'), JSON.stringify({ apiMode: 'custom', customApiModel: 'other' }));
      const result = await invoke('maintenance');
      expect(result.roles).toContainEqual(expect.objectContaining({ id: 'director', settingsUnavailable: true }));
      expect(result.roles).toContainEqual(expect.objectContaining({ id: 'gaffer', apiMode: 'custom', hasCustomApi: true }));
      expect(JSON.stringify(result)).not.toContain('private-key');
      expect((await invoke('get-api-settings', { roleId: 'gaffer' })).settings.customApiModel).toBe('other');
      const message = /^角色设置文件损坏或无法读取，已保留原文件。$/;
      await expect(invoke('get-api-settings')).rejects.toThrow(message);
      await expect(invoke('save-settings', { patch: { wikiReadEnabled: false } })).rejects.toThrow(message);
      await expect(invoke('save-settings', { patch: { apiMode: 'general' } })).rejects.toThrow(message);
      expect(fs.readFileSync(settingsPath(), 'utf8')).toBe(bad);
    },
  );

  it('toggles Wiki even for a missing catalog model without syncing profiles, opening keys or clearing saved choices', async () => {
    const before = { version: 3, apiMode: 'catalog', catalogModelKey: 'removed', customApiKeyRecord: ciphertext, extension: 'keep' };
    write(settingsPath(), JSON.stringify(before));
    const decrypt = vi.spyOn(testSafeStorage, 'decryptStringAsync');
    const { settings } = await invoke('save-settings', { patch: { wikiReadEnabled: true } });
    expect(settings.customApiKey).toBe('');
    expect(decrypt).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(settingsPath(), 'utf8'))).toEqual({ ...before, wikiReadEnabled: true });
    expect(fs.existsSync(roleProfileHome('director'))).toBe(false);
  });

  it('backs up and restores only the selected role in the shared and project profiles without opening saved keys', async () => {
    vi.spyOn(projects, 'projectDirById').mockReturnValue(root);
    const home = roleProfileHome('director');
    const bot = path.join(root, '.oxlyc', 'hermes-bots-native', 'profiles', 'film-director');
    write(path.join(home, 'SOUL.md'), 'shared edit');
    write(path.join(bot, 'SOUL.md'), 'project edit');
    write(path.join(bot, 'config.yaml'), 'user_flag: keep\n');
    const before = JSON.stringify({ apiMode: 'custom', customApiKeyRecord: ciphertext, wikiReadEnabled: true });
    write(settingsPath(), before);
    const decrypt = vi.spyOn(testSafeStorage, 'decryptStringAsync');
    const { settings, backupPath, projectBackupPath } = await invoke('restore-defaults');
    expect(fs.readFileSync(path.join(backupPath, 'SOUL.md'), 'utf8')).toBe('shared edit');
    expect(fs.readFileSync(path.join(projectBackupPath, 'SOUL.md'), 'utf8')).toBe('project edit');
    expect(settings.soul).toBe(fs.readFileSync(path.join(bot, 'SOUL.md'), 'utf8'));
    expect(settings).toMatchObject({ customApiKey: '', customApiKeyUnavailable: true, wikiReadEnabled: true });
    expect(decrypt).not.toHaveBeenCalled();
    expect(fs.readFileSync(settingsPath(), 'utf8')).toBe(before);
    expect(fs.existsSync(roleProfileHome('gaffer'))).toBe(false);
  });

  it('updates only the selected shared model and preserves native edits, the project BOT and dormant credentials', async () => {
    const home = roleProfileHome('director');
    const bot = path.join(root, '.oxlyc', 'hermes-bots-native', 'profiles', 'film-director');
    const old = { version: 3, apiMode: 'general', customApiKeyRecord: ciphertext, wikiReadEnabled: true, futureFlag: 'keep' };
    write(settingsPath(), JSON.stringify(old));
    write(path.join(home, 'config.yaml'), 'user_flag: keep\n');
    write(path.join(home, '.env'), 'USER_OPTION=keep\n');
    const untouched = [
      path.join(home, 'SOUL.md'), path.join(home, 'skills', 'native', 'SKILL.md'),
      path.join(home, 'skills', 'oxlyc-roles', 'native', 'SKILL.md'),
      path.join(bot, 'SOUL.md'), path.join(bot, 'config.yaml'), path.join(bot, '.env'),
    ];
    for (const [index, file] of untouched.entries()) {
      write(file, 'native edit ' + index);
      fs.utimesSync(file, 1000000000, 1000000000);
    }
    const result = await invoke('save-settings', { patch: {
      apiMode: 'custom', customApiBaseUrl: 'https://example.test/v1', customApiModel: 'fixture-model',
    } });
    expect(result.syncWarning).toBeUndefined();
    expect(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).toContain('fixture-model');
    expect(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).toContain('user_flag: keep');
    expect(fs.readFileSync(path.join(home, '.env'), 'utf8')).toContain('USER_OPTION=keep');
    const decrypt = vi.spyOn(testSafeStorage, 'decryptStringAsync');
    const { settings } = await invoke('save-settings', { patch: { apiMode: 'general' } });
    expect(settings.customApiKey).toBe('');
    expect(decrypt).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(settingsPath(), 'utf8'))).toMatchObject(old);
    for (const [index, file] of untouched.entries()) {
      expect(fs.readFileSync(file, 'utf8')).toBe('native edit ' + index);
      expect(fs.statSync(file).mtimeMs).toBe(1000000000000);
    }
    expect(fs.existsSync(roleProfileHome('gaffer'))).toBe(false);
  });
});
