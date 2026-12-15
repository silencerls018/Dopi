import { writeNativeTextCompatibility } from '../../settings/nativeTextCompatibility';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readCatalog, setDefaultTextApi, upsertModelCatalogVendor, upsertModelCatalogModel, upsertModelCatalogVendorApiKey } from '../../catalog/catalogStore';
import { resolveGeneralApiRuntimeWithCatalog } from '../../catalog/generalApiRuntime';
import { BOT_SELECTION_FILE, readBotSelection, syncSavedBotModel, writeBotSelection } from '../../bots/botModelConfig';
import { syncGeneralApiRuntimeToMainProfile } from '../hermes/roleProfileSync';
import { readQoderAgentSettings, startQoderAgentBackend, startQoderAgentBackendAtBoot, stopQoderAgentBackend, writeQoderAgentSettings } from './service';

const roles = ['film-director', 'screenwriter', 'storyboard-artist', 'cinematographer', 'gaffer', 'production-designer', 'custom-bot'];
const token = 'abcdefghij0123456789_-KLMNOPQRSTuvwx';
const options = { port: 0, resolveEntry: () => ({ hostExe: 'fixture', installDir: 'fixture' }), runAgent: async () => undefined };
vi.mock('electron', async original => ({
  ...await original<typeof import('electron')>(),
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async (value: string) => Buffer.from('fixture:' + value),
    decryptStringAsync: async (bytes: Buffer) => ({ result: bytes.toString().slice('fixture:'.length), shouldReEncrypt: false }),
  },
}));
let root: string, profiles: string;
async function add(vendorKey: string) {
  upsertModelCatalogVendor({ key: vendorKey, name: vendorKey, enabled: true, authType: 'bearer', baseUrlHint: `https://${vendorKey}.example/v1` });
  await upsertModelCatalogVendorApiKey(vendorKey, { apiKey: `test-${vendorKey}`, enabled: true });
  upsertModelCatalogModel({ vendorKey, modelKey: `${vendorKey}-model`, kind: 'text', enabled: true });
}
const ref = (vendorKey: string) => ({ vendorKey, modelKey: `${vendorKey}-model` });
function snapshot(directory: string): Record<string, string> {
  return Object.fromEntries(fs.readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => {
    const file = path.join(entry.parentPath, entry.name);
    return [path.relative(directory, file), fs.readFileSync(file).toString('base64')];
  }));
}
const departmentSnapshot = () => Object.fromEntries(roles.map(role => [role, snapshot(path.join(profiles, role))]));
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-account-isolation-'));
  const hermes = path.join(root, 'hermes'); profiles = path.join(hermes, 'profiles');
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings')); writeNativeTextCompatibility(true); vi.stubEnv('HERMES_HOME', hermes);
  vi.stubEnv('OXLYC_HERMES_PROFILE', 'oxlyc'); vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(root, 'projects'));
  await add('workbuddy-agent'); await add('codex-agent'); setDefaultTextApi(ref('workbuddy-agent'));
  writeQoderAgentSettings({ enabled: true, token, model: 'Qwen3.8-Flash', reasoningEffort: 'high' });
  for (const role of [...roles, 'oxlyc']) {
    const home = path.join(profiles, role); fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(home, 'config.yaml'), '# keep user settings\nmodel:\n  default: existing-model\n  provider: custom\n  base_url: https://saved.example/v1\n');
    fs.writeFileSync(path.join(home, '.env'), 'OPENAI_API_KEY=existing-fixture-key\nKEEP_ME=unchanged\n');
    fs.writeFileSync(path.join(home, 'state.db'), Buffer.from([0, 1, 2, 128, 255])); // Opaque existing history bytes must never be opened or rewritten.
    fs.writeFileSync(path.join(home, 'sessions', 'existing.jsonl'), '{"role":"user","content":"保留聊天原文"}\n');
  }
  fs.writeFileSync(path.join(profiles, 'film-director', '.oxlyc-runtime-source.json'), '{"mode":"general"}');
  fs.writeFileSync(path.join(profiles, 'gaffer', '.oxlyc-runtime-source.json'), '{"mode":"custom"}');
  writeBotSelection(path.join(profiles, 'screenwriter'), { version: 1, source: 'local', ...ref('codex-agent') });
  syncSavedBotModel(path.join(profiles, 'screenwriter'));
  fs.writeFileSync(path.join(profiles, 'custom-bot', BOT_SELECTION_FILE), '{"version":2,"source":"hermes","model":"native-choice"}');
});
afterEach(async () => {
  if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected isolation fixture');
  try { await stopQoderAgentBackend(); } finally {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('Qoder account isolation with real catalog and profile synchronization', () => {
  it.each(['enable', 'boot'])('%s preserves every department file, saved BOT choice, and history while main follows the existing global model', async action => {
    const before = departmentSnapshot(), catalog = readCatalog(), settings = readQoderAgentSettings();
    const mainHistory = fs.readFileSync(path.join(profiles, 'oxlyc', 'state.db'));
    if (action === 'boot') expect(await startQoderAgentBackendAtBoot(options)).toBeUndefined();
    else expect((await startQoderAgentBackend(options)).ok).toBe(true);
    expect(departmentSnapshot()).toEqual(before);
    expect(readQoderAgentSettings()).toEqual(settings);
    expect(readCatalog().defaultTextModel).toEqual(catalog.defaultTextModel);
    expect(readCatalog().botModelRevision).toBe(catalog.botModelRevision);
    const mainConfig = () => parse(fs.readFileSync(path.join(profiles, 'oxlyc', 'config.yaml'), 'utf8')).model;
    expect(mainConfig().default).toBe('workbuddy-agent-model');
    const vendor = readCatalog().vendors.find(item => item.key === 'qoder-agent')!;
    const key = readCatalog().apiKeysByVendor['qoder-agent'];
    expect(key.enc).toBe('safeStorage');
    expect(key.apiKey).not.toBe(token);
    expect((await fetch(vendor.baseUrlHint + '/models', { headers: { Authorization: `Bearer ${token}` } })).ok).toBe(true);
    await stopQoderAgentBackend();
    expect(departmentSnapshot()).toEqual(before);
    expect(readCatalog().defaultTextModel).toEqual(catalog.defaultTextModel);
    expect(readCatalog().botModelRevision).toBe(catalog.botModelRevision);
    expect(mainConfig().default).toBe('workbuddy-agent-model');
    expect(fs.readFileSync(path.join(profiles, 'oxlyc', 'state.db'))).toEqual(mainHistory);
    expect(readCatalog().vendors.filter(item => item.key !== 'qoder-agent')).toEqual(catalog.vendors);
    expect(readCatalog().models.filter(item => item.vendorKey !== 'qoder-agent')).toEqual(catalog.models);
    expect(readCatalog().apiKeysByVendor['codex-agent']).toEqual(catalog.apiKeysByVendor['codex-agent']);
    expect(readCatalog().apiKeysByVendor['workbuddy-agent']).toEqual(catalog.apiKeysByVendor['workbuddy-agent']);
  });

  it('keeps normal explicit global switching authoritative, and retains an unavailable Qoder selection after disabling', async () => {
    await startQoderAgentBackend(options);
    const bot = path.join(profiles, 'screenwriter'), history = fs.readFileSync(path.join(bot, 'state.db'));
    expect(readBotSelection(bot).vendorKey).toBe('codex-agent');
    const qoder = { vendorKey: 'qoder-agent', modelKey: 'qoder-agent' };
    setDefaultTextApi(qoder, true);
    expect(syncSavedBotModel(bot)).toBe(true);
    expect(readBotSelection(bot)).toMatchObject({ source: 'global', ...qoder });
    syncGeneralApiRuntimeToMainProfile();
    const before = departmentSnapshot(), revision = readCatalog().botModelRevision;
    await stopQoderAgentBackend();
    expect(readCatalog().defaultTextModel).toEqual(qoder);
    expect(readCatalog().botModelRevision).toBe(revision);
    expect(resolveGeneralApiRuntimeWithCatalog(readCatalog)).toBeNull();
    expect(departmentSnapshot()).toEqual(before);
    expect(fs.readFileSync(path.join(bot, 'state.db'))).toEqual(history);
  });

  it('does not touch departments or global defaults when the account backend fails to start', async () => {
    const before = departmentSnapshot(), catalog = readCatalog();
    expect((await startQoderAgentBackend({ ...options, resolveEntry: () => null })).ok).toBe(false);
    expect(departmentSnapshot()).toEqual(before);
    expect(readCatalog().defaultTextModel).toEqual(catalog.defaultTextModel);
    expect(readCatalog().botModelRevision).toBe(catalog.botModelRevision);
  });
});
