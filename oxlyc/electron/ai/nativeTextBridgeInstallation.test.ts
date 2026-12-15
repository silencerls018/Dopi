import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({ root: '', install: vi.fn(), server: vi.fn() }));
vi.mock('./nativeCliInstall', () => ({ ensureNativeCli: fixture.install }));
vi.mock('./qoderAgent/chatServer', async original => ({ ...await original<typeof import('./qoderAgent/chatServer')>(), startQoderAgentServer: fixture.server }));
vi.mock('../catalog/catalogStore', () => ({ mutateCatalog: vi.fn() }));
vi.mock('./hermes/roleProfileSync', () => ({ syncGeneralApiRuntimeToMainProfile: vi.fn() }));
vi.mock('./qoderAgent/workerLaunch', async original => ({ ...await original<typeof import('./qoderAgent/workerLaunch')>(), resolveQoderAgentEntry: () => null }));
vi.mock('./qoderAgent/installationDiscovery', () => ({ discoverQoderPaths: async () => [] }));
vi.mock('./workbuddyAgent/installationDiscovery', async original => ({
  ...await original<typeof import('./workbuddyAgent/installationDiscovery')>(),
  resolveWorkBuddyEntry: () => null, discoverWorkBuddyPaths: async () => [], discoveredWorkBuddyPaths: () => [],
  readWorkBuddyInstallationHint: () => null, rememberWorkBuddyInstallation: vi.fn(),
}));
vi.mock('../catalog/codexCli', async original => ({ ...await original<typeof import('../catalog/codexCli')>(), discoverCodexBin: async () => path.join(fixture.root, 'missing-codex.exe') }));
vi.mock('./antigravityAgent/workerLaunch', async original => ({ ...await original<typeof import('./antigravityAgent/workerLaunch')>(), resolveAntigravityAgentEntry: () => null }));
import { writeNativeTextCompatibility } from '../settings/nativeTextCompatibility';
import { startQoderAgentBackendAtBoot } from './qoderAgent/service';
import { startWorkBuddyAgentBackendAtBoot } from './workbuddyAgent/service';
import { startCodexAgentBackendAtBoot } from './codexAgent/service';
import { startAntigravityAgentBackendAtBoot } from './antigravityAgent/service';
beforeEach(() => {
  fixture.root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-compat-no-install-'));
  vi.stubEnv('OXLYC_SETTINGS_DIR', fixture.root); vi.clearAllMocks(); writeNativeTextCompatibility(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  if (path.dirname(path.resolve(fixture.root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture');
  fs.rmSync(fixture.root, { recursive: true, force: true });
});
it.each([
  ['qoder', startQoderAgentBackendAtBoot], ['workbuddy', startWorkBuddyAgentBackendAtBoot],
  ['codex', startCodexAgentBackendAtBoot], ['antigravity', startAntigravityAgentBackendAtBoot],
] as const)('%s compatibility opt-in reports a missing client without installing software or changing its saved preference', async (name, start) => {
  const file = path.join(fixture.root, `${name}-agent.json`), original = '{"enabled":true,"model":"saved-model","token":"fixture-retain-01234567890123456789"}';
  fs.writeFileSync(file, original);
  expect(await start()).toContain('官方');
  expect(fixture.install).not.toHaveBeenCalled(); expect(fixture.server).not.toHaveBeenCalled();
  expect(fs.readFileSync(file, 'utf8')).toBe(original);
});
