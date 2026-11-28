import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ entry: null as null | { hostExe: string; installDir: string }, install: vi.fn(), spawn: vi.fn() }));
vi.mock('./workerLaunch', () => ({ resolveAntigravityAgentEntry: () => fixture.entry, checkAntigravityLogin: vi.fn() }));
vi.mock('../nativeCliInstall', () => ({ ensureNativeCli: fixture.install }));
vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), spawn: fixture.spawn }));
import { configureAntigravityAgent, getAntigravityAgentStatus, openAntigravitySignIn, readAntigravityAgentSettings, refreshAntigravityAgentModels } from './service';
let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-agy-service-')); vi.stubEnv('OXLYC_SETTINGS_DIR', root);
  fixture.entry = null; vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
  if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture');
  fs.rmSync(root, { recursive: true, force: true });
});
it('never installs missing software when asked to open sign-in', async () => {
  expect(await openAntigravitySignIn()).toMatchObject({ ok: false, error: expect.stringContaining('官方渠道安装') });
  expect(fixture.install).not.toHaveBeenCalled(); expect(fixture.spawn).not.toHaveBeenCalled();
});
it('keeps native account model discovery and explicit preferences independent of bridge retirement', async () => {
  fixture.entry = { hostExe: root, installDir: root };
  const checkLogin = vi.fn(async () => ({ installed: true, loggedIn: true, checkState: 'ready' as const, message: '', models: ['fixture-model'], modelOptions: [{ id: 'fixture-model', name: 'Fixture' }] }));
  expect(await refreshAntigravityAgentModels(true, { checkLogin })).toMatchObject({ ok: true });
  expect(await configureAntigravityAgent({ model: 'fixture-model' }, { checkLogin })).toMatchObject({ ok: true });
  expect(readAntigravityAgentSettings().model).toBe('fixture-model');
  expect(await getAntigravityAgentStatus({ checkLogin }, false, true)).toMatchObject({ loggedIn: true, models: ['fixture-model'], enabled: false, running: false, baseUrl: '' });
  expect(await configureAntigravityAgent({ model: 'unavailable' }, { checkLogin })).toMatchObject({ ok: false });
  expect(fixture.install).not.toHaveBeenCalled(); expect(fixture.spawn).not.toHaveBeenCalled();
});
