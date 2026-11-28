import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const effects = vi.hoisted(() => ({ server: vi.fn(), install: vi.fn(), catalog: vi.fn(), sync: vi.fn() }));
vi.mock('./qoderAgent/chatServer', async original => ({ ...await original<typeof import('./qoderAgent/chatServer')>(), startQoderAgentServer: effects.server }));
vi.mock('./nativeCliInstall', () => ({ ensureNativeCli: effects.install }));
vi.mock('../catalog/catalogStore', () => ({ mutateCatalog: effects.catalog }));
vi.mock('./hermes/roleProfileSync', () => ({ syncGeneralApiRuntimeToMainProfile: effects.sync }));
import * as qoder from './qoderAgent/service';
import * as workbuddy from './workbuddyAgent/service';
import * as codex from './codexAgent/service';
import * as antigravity from './antigravityAgent/service';
import * as doubao from './doubaoAgent/service';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-retired-text-'));
  vi.stubEnv('OXLYC_SETTINGS_DIR', root);
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
  if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture');
  fs.rmSync(root, { recursive: true, force: true });
});

const accounts = [
  ['qoder', qoder.setQoderAgentEnabled, qoder.startQoderAgentBackendAtBoot, qoder.stopQoderAgentBackendOnQuit],
  ['workbuddy', workbuddy.setWorkBuddyAgentEnabled, workbuddy.startWorkBuddyAgentBackendAtBoot, workbuddy.stopWorkBuddyAgentBackendOnQuit],
  ['codex', codex.setCodexAgentEnabled, codex.startCodexAgentBackendAtBoot, codex.stopCodexAgentBackendOnQuit],
  ['antigravity', antigravity.setAntigravityAgentEnabled, antigravity.startAntigravityAgentBackendAtBoot, antigravity.stopAntigravityAgentBackendOnQuit],
  ['doubao', doubao.setDoubaoAgentEnabled, doubao.startDoubaoAgentBackendAtBoot, doubao.stopDoubaoAgentBackendOnQuit],
] as const;

it.each(accounts)('%s rejects stale enable requests and ignores saved boot switches without touching credentials or profiles', async (name, enable, boot, quit) => {
  const file = path.join(root, `${name}-agent.json`);
  const original = JSON.stringify({ enabled: true, token: 'fixture-preserved-credential-0123456789', model: 'saved-model', reasoningEffort: 'high', executablePath: 'saved-path', custom: 'retain unknown user fields' });
  fs.writeFileSync(file, original);
  expect(await enable(true)).toMatchObject({ ok: false, error: expect.stringContaining('兼容模式当前已关闭') });
  await boot(); quit();
  expect(fs.readFileSync(file, 'utf8')).toBe(original);
  for (const spy of Object.values(effects)) expect(spy).not.toHaveBeenCalled();
});

it('default-off WorkBuddy restore and Qoder direct start cannot revive a bridge', async () => {
  expect(await qoder.startQoderAgentBackend()).toMatchObject({ ok: false, error: expect.stringContaining('原账号') });
  await qoder.stopQoderAgentBackend();
  await workbuddy.restoreWorkBuddyAgentBackend(true);
  expect(qoder.isQoderAgentRunning()).toBe(false);
  expect(qoder.readQoderAgentCatalogState()).toEqual({ enabled: false, baseUrlHint: '' });
  expect(qoder.ensureQoderAgentToken()).toBe('');
  expect(fs.readdirSync(root)).toEqual([]);
  for (const spy of Object.values(effects)) expect(spy).not.toHaveBeenCalled();
});

it('WorkBuddy sign-in refresh still reads account models but cannot restore a saved enabled bridge', async () => {
  const file = path.join(root, 'workbuddy-agent.json');
  fs.writeFileSync(file, '{"enabled":true,"model":"saved-model"}');
  const before = fs.readFileSync(file, 'utf8');
  const probe = vi.fn(async () => ({ installed: true, loggedIn: true, checkState: 'ready' as const, message: '', models: ['saved-model'] }));
  const status = await workbuddy.refreshWorkBuddyAgentStatus({ resolveEntry: () => ({ hostExe: root, installDir: root }), probe });
  expect(status).toMatchObject({ loggedIn: true, models: ['saved-model'], enabled: false, running: false, baseUrl: '' });
  expect(probe).toHaveBeenCalledOnce();
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
  for (const spy of Object.values(effects)) expect(spy).not.toHaveBeenCalled();
});
