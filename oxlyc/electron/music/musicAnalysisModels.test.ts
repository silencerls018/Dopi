import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const mocks = vi.hoisted(() => ({ inventory: vi.fn(), main: vi.fn(), general: vi.fn() }));
vi.mock('../catalog/generalApiRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../catalog/generalApiRuntime')>(), resolveGeneralApiRuntimeWithCatalog: mocks.general,
}));
vi.mock('../ai/nativeCanvas/modelInventory', () => ({ createNativeCanvasModelInventory: () => mocks.inventory }));
vi.mock('../roles/roleProfileStore', () => ({ resolveGeneralApiRuntime: mocks.main }));
vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => process.env.MUSIC_MODELS_TEST_ROOT }));
vi.mock('electron', () => ({ safeStorage: { isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() } }));
vi.mock('./musicCatalogBridge', async () => ({ musicCatalogSettingsView: (await import('./musicSettings')).musicSettingsView }));
import { musicAnalysisCredentials, musicAnalysisSettingsView, saveMusicAnalysisSelection } from './musicAnalysisModels';
import { musicCredentials, readMusicSettings, saveMusicSettings } from './musicSettings';
import { musicExecutionSelection } from './musicExecutionSelection';

describe('music execution through shared native runtimes or Hermes', () => {
  let root: string;
  beforeEach(() => {
    vi.clearAllMocks(); root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-execution-'));
    vi.stubEnv('MUSIC_MODELS_TEST_ROOT', root);
    mocks.main.mockReturnValue({ model: 'main-a' });
    mocks.general.mockReturnValue(null);
    mocks.inventory.mockResolvedValue({ installed: true, loggedIn: true, message: '', models: [
      { id: 'default', name: 'Default', isDefault: true, reasoningEfforts: ['medium'], defaultReasoningEffort: 'medium' },
      { id: 'other', name: 'Other' }] });
  });
  afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });
  it('follows the current Hermes main model and never probes a native account', async () => {
    expect(await musicAnalysisCredentials()).toMatchObject({ execution: { mode: 'hermes' }, model: 'main-a' });
    mocks.main.mockReturnValue({ model: 'main-b' });
    expect((await musicAnalysisCredentials()).model).toBe('main-b');
    await musicAnalysisSettingsView(); expect(mocks.inventory).not.toHaveBeenCalled();
  });
  it('uses the canvas inventory only for the selected native agent without requiring a text API endpoint', async () => {
    await saveMusicAnalysisSelection({ analysisExecution: { mode: 'native', agent: 'workbuddy', model: 'other' } });
    expect(await musicAnalysisCredentials()).toMatchObject({ execution: { mode: 'native', agent: 'workbuddy', model: 'other' } });
    expect(mocks.inventory.mock.calls.every(([, agent]) => agent === 'workbuddy')).toBe(true);
    expect(fs.readdirSync(root)).toEqual(['music-settings.json']);
    await musicAnalysisSettingsView('workbuddy'); expect(mocks.inventory).toHaveBeenLastCalledWith(true, 'workbuddy');
  });
  it('keeps native settings and execution available when the saved Hermes default is blocked', async () => {
    mocks.main.mockImplementation(() => { throw new Error('兼容模式当前已关闭'); });
    mocks.general.mockImplementation(() => { throw new Error('兼容模式当前已关闭'); });
    await saveMusicAnalysisSelection({ analysisExecution: { mode: 'native', agent: 'codex', model: 'other' } });
    expect(await musicAnalysisSettingsView()).toMatchObject({ settings: { analysisExecution: { mode: 'native', agent: 'codex' } } });
    expect(await musicAnalysisCredentials()).toMatchObject({ execution: { mode: 'native', agent: 'codex', model: 'other' } });
    expect(mocks.main).not.toHaveBeenCalled();
    expect(mocks.general).not.toHaveBeenCalled();
  });
  it('exposes a blocked Hermes default as a settings status so the user can select a native agent', async () => {
    mocks.main.mockImplementation(() => { throw new Error('兼容模式当前已关闭'); });
    mocks.general.mockImplementation(() => { throw new Error('兼容模式当前已关闭'); });
    expect(await musicAnalysisSettingsView()).toMatchObject({ analysisStatus: '兼容模式当前已关闭' });
    await expect(musicAnalysisCredentials()).rejects.toThrow('兼容模式当前已关闭');
    await saveMusicAnalysisSelection({ analysisExecution: { mode: 'native', agent: 'codex' } });
    expect(await musicAnalysisCredentials()).toMatchObject({ execution: { mode: 'native', agent: 'codex' } });
  });
  it('migrates explicit old native selection without modifying old saved credentials', async () => {
    expect(musicExecutionSelection({ analysisApiMode: 'catalog', analysisSource: { vendorKey: 'antigravity-agent', modelKey: 'antigravity-agent', nativeModel: 'gemini' } })).toEqual({ mode: 'native', agent: 'gemini', model: 'gemini' });
    saveMusicSettings({ ...readMusicSettings(), analysisBaseUrl: 'https://saved.invalid/v1', analysisModel: 'old', analysisApiKey: 'keep-private', elevenLabsApiKey: 'eleven-private' });
    const before = JSON.parse(fs.readFileSync(path.join(root, 'music-settings.json'), 'utf8'));
    await saveMusicAnalysisSelection({ analysisExecution: { mode: 'native', agent: 'codex' } });
    const after = JSON.parse(fs.readFileSync(path.join(root, 'music-settings.json'), 'utf8'));
    expect(after.analysisKeyRecord).toEqual(before.analysisKeyRecord);
    expect(after.analysisBaseUrl).toEqual(before.analysisBaseUrl);
    expect(musicCredentials('music').apiKey).toBe('eleven-private');
    expect(JSON.stringify(await musicAnalysisSettingsView())).not.toContain('private');
  });
  it('fails on a removed model or expired login without switching providers', async () => {
    await saveMusicAnalysisSelection({ analysisExecution: { mode: 'native', agent: 'qoder', model: 'removed' } });
    await expect(musicAnalysisCredentials()).rejects.toThrow('选定模型');
    mocks.inventory.mockResolvedValue({ installed: true, loggedIn: false, message: '登录过期', models: [] });
    await expect(musicAnalysisCredentials()).rejects.toThrow('登录过期');
    expect(readMusicSettings().analysisExecution).toMatchObject({ agent: 'qoder', model: 'removed' });
  });
});
