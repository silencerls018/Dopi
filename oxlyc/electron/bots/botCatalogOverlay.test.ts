import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { defaultCatalog, writeCatalog } from '../catalog/catalogPersistence';
import type { CatalogState } from '../catalog/types';
import { BotCatalogOverlay, canvasBotCatalog } from './botCatalogOverlay';
import { botProviderKeyEnv, catalogProviderName } from './botCatalogProvider';

vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => false }));
let root: string;
let overlay: BotCatalogOverlay;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-bot-models-'));
  vi.stubEnv('OXLYC_SETTINGS_DIR', root);
  vi.stubEnv('HERMES_MANAGED_DIR', '');
  overlay = new BotCatalogOverlay(root);
});
afterEach(() => {
  overlay.close();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

function fixture(): CatalogState {
  const dates = { createdAt: '', updatedAt: '' };
  return { ...defaultCatalog(),
    vendors: ['a', 'b'].map(key => ({ key, name: 'OpenAI', enabled: true, baseUrlHint: 'https://api.openai.com/v1',
      authType: 'bearer', providerKind: 'openai-compatible', ...dates })),
    models: ['a', 'b'].flatMap(vendorKey => ['gpt-6.3-astra', 'gpt-6.3-astra-healthcare'].map(modelKey => ({
      vendorKey, modelKey, labelZh: modelKey, enabled: true, kind: 'text' as const, ...dates }))),
    defaultTextModel: { vendorKey: 'a', modelKey: 'gpt-6.3-astra-healthcare' },
    apiKeysByVendor: Object.fromEntries(['a', 'b'].map(vendorKey =>
      [vendorKey, { vendorKey, enabled: true, enc: 'plain', apiKey: 'fixture-' + vendorKey, ...dates }])),
  };
}

it('shares all configured text choices without conflating two accounts or setting a profile default', () => {
  const catalog = fixture();
  catalog.models.push({ ...catalog.models[0], modelKey: 'image', kind: 'image' },
    { ...catalog.models[0], modelKey: 'disabled', enabled: false },
    { ...catalog.models[0], modelKey: 'internal', modelAlias: 'gpt-6.3-astra' });
  const { providers, credentials } = canvasBotCatalog(catalog);
  expect(Object.keys(providers)).toHaveLength(2);
  const [a, b] = Object.values(providers);
  expect(a.name).not.toBe(b.name);
  expect(a.transport).toBe('codex_responses');
  expect(a.default_model).toBe('gpt-6.3-astra-healthcare');
  expect(a.discover_models).toBe(false);
  expect(Object.keys(a.models)).toEqual(['gpt-6.3-astra', 'gpt-6.3-astra-healthcare']);
  expect(credentials.get(a.key_env)).toBe('fixture-a');
  expect(credentials.get(b.key_env)).toBe('fixture-b');
  expect(JSON.stringify(providers)).not.toContain('fixture-');
});

it('keeps relay protocols separate and does not match an OpenAI-looking path or hostname', () => {
  const catalog = fixture();
  catalog.vendors[0].baseUrlHint = 'https://api.openai.com.example/api.openai.com/v1';
  catalog.models[1].modelAlias = 'gpt-6-astra';
  catalog.vendors[1].baseUrlHint = 'https://eu.api.openai.com/v1';
  const { providers } = canvasBotCatalog(catalog);
  const [chat, responses, official] = Object.values(providers);
  expect(chat.transport).toBe('chat_completions');
  expect(Object.keys(chat.models)).toEqual(['gpt-6.3-astra']);
  expect(responses.transport).toBe('codex_responses');
  expect(Object.keys(responses.models)).toEqual(['gpt-6-astra']);
  expect(chat.name).not.toBe(responses.name);
  expect(official.transport).toBe('codex_responses');
});

it('skips missing or disabled credentials, disabled vendors, native bridges and media-only APIs', () => {
  const catalog = fixture();
  delete catalog.apiKeysByVendor.a;
  catalog.apiKeysByVendor.b.enabled = false;
  expect(canvasBotCatalog(catalog).providers).toEqual({});
  catalog.vendors[0].authType = 'none';
  catalog.vendors[1].enabled = false;
  catalog.apiKeysByVendor.b.enabled = true;
  expect(Object.keys(canvasBotCatalog(catalog).providers)).toEqual([catalogProviderName('a')]);
  catalog.vendors[1].enabled = true;
  catalog.vendors[1].key = 'qoder-agent';
  catalog.apiKeysByVendor['qoder-agent'] = catalog.apiKeysByVendor.b;
  for (const item of catalog.models) {
    if (item.vendorKey === 'b') item.vendorKey = 'qoder-agent';
    else item.kind = 'image';
  }
  expect(canvasBotCatalog(catalog).providers).toEqual({});
});

it('refreshes after commit, masks retired staged providers, and never edits native profiles', async () => {
  const project = path.join(root, 'project');
  const profile = path.join(project, 'profiles', 'custom');
  fs.mkdirSync(profile, { recursive: true });
  const slug = catalogProviderName('a');
  const local = stringify({ model: { provider: 'custom:mine', default: 'own' }, providers: {
    [slug]: { key_env: botProviderKeyEnv(slug) }, mine: { base_url: 'https://mine.invalid' },
  } });
  fs.writeFileSync(path.join(profile, 'config.yaml'), local);
  const catalog = fixture();
  writeCatalog(catalog);
  const dir = overlay.environment(project).HERMES_MANAGED_DIR!;
  const read = (name: string) => fs.readFileSync(path.join(dir, name), 'utf8');
  expect(Object.keys(parse(read('config.yaml')))).toEqual(['providers']);
  expect(read('.env')).toContain('fixture-a');
  catalog.apiKeysByVendor.a.apiKey = 'rotated';
  catalog.models[1].enabled = false;
  writeCatalog(catalog);
  await vi.waitFor(() => expect(read('.env')).toContain('rotated'));
  expect(Object.keys(parse(read('config.yaml')).providers[slug].models)).toEqual(['gpt-6.3-astra']);
  writeCatalog(defaultCatalog());
  await vi.waitFor(() => expect(read('.env')).toBe(''));
  expect(parse(read('config.yaml'))).toEqual({ providers: { [slug]: { enabled: false } } });
  expect(fs.readFileSync(path.join(profile, 'config.yaml'), 'utf8')).toBe(local);
  expect(fs.existsSync(path.join(profile, '.env'))).toBe(false);
  overlay.close();
  expect(fs.readdirSync(dir)).toEqual([]);
});

it('respects an existing Hermes administrator policy', () => {
  vi.stubEnv('HERMES_MANAGED_DIR', path.join(root, 'admin'));
  expect(overlay.environment(root)).toEqual({});
  expect(fs.readdirSync(root)).toEqual([]);
});
