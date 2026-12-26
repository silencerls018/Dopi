import { EventEmitter } from 'node:events';
import { beforeEach, expect, it, vi } from 'vitest';
const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  entry: null as null | { hostExe: string; installDir: string },
  install: vi.fn(), login: vi.fn(), spawn: vi.fn(),
}));
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: (...args: unknown[]) => unknown) => fixture.handlers.set(name, handler) },
  dialog: {}, shell: { openExternal: vi.fn() },
}));
vi.mock('node:child_process', () => ({ spawn: fixture.spawn }));
vi.mock('../i18n/uiText', () => ({ uiText: (key: string) => key }));
vi.mock('./qoderAgent/workerLaunch', () => ({ buildQoderAgentEnv: () => ({}), QODER_LOGIN_REQUIRED_MESSAGE: 'login required' }));
vi.mock('./workbuddyAgent/workerLaunch', () => ({ describeWorkBuddyFailure: (error: unknown) => String(error) }));
vi.mock('./workbuddyAgent/officialSdk', () => ({ loginOfficialCodeBuddy: fixture.login }));
vi.mock('../roles/codexLogin', () => ({ startCodexSignIn: fixture.login }));
vi.mock('./qoderAgent/service', () => ({
  discoverConfiguredQoderEntry: async () => fixture.entry, prepareQoderCli: fixture.install,
  getQoderAgentStatus: async () => ({}), configureQoderAgent: vi.fn(), setQoderAgentEnabled: vi.fn(),
}));
vi.mock('./workbuddyAgent/service', () => ({
  discoverConfiguredWorkBuddyEntry: async () => fixture.entry, prepareWorkBuddyCli: fixture.install,
  getWorkBuddyAgentStatus: async () => ({}), refreshWorkBuddyAgentStatus: async () => ({}), configureWorkBuddyAgent: vi.fn(), setWorkBuddyAgentEnabled: vi.fn(),
}));
vi.mock('./codexAgent/service', () => ({
  discoverCodexAgentEntry: async () => fixture.entry, prepareCodexCli: fixture.install,
  getCodexAgentStatus: async () => ({}), refreshCodexAgentModels: vi.fn(), configureCodexAgent: vi.fn(), setCodexAgentEnabled: vi.fn(),
}));
import { registerQoderAgentIpc } from './qoderAgent/ipc';
import { registerWorkBuddyAgentIpc } from './workbuddyAgent/ipc';
import { registerCodexAgentIpc } from './codexAgent/ipc';
beforeEach(() => {
  fixture.entry = null; vi.clearAllMocks(); fixture.handlers.clear();
  fixture.login.mockResolvedValue({ ok: true });
  fixture.spawn.mockImplementation(() => {
    const child = new EventEmitter(); queueMicrotask(() => child.emit('close', 0)); return child;
  });
  registerQoderAgentIpc(); registerWorkBuddyAgentIpc(); registerCodexAgentIpc();
});

it.each(['qoder', 'workbuddy', 'codex'])('%s old login IPC reports missing software without an implicit download', async agent => {
  expect(await fixture.handlers.get(`oxlyc:${agent}-agent:login`)?.()).toMatchObject({ ok: false, error: expect.any(String) });
  expect(fixture.install).not.toHaveBeenCalled(); expect(fixture.login).not.toHaveBeenCalled(); expect(fixture.spawn).not.toHaveBeenCalled();
});

it.each(['qoder', 'workbuddy', 'codex'])('%s old login IPC preserves explicit official sign-in for an existing installation', async agent => {
  fixture.entry = { hostExe: 'fixture-native.exe', installDir: 'fixture' };
  expect(await fixture.handlers.get(`oxlyc:${agent}-agent:login`)?.()).toMatchObject({ ok: true });
  expect(fixture.install).not.toHaveBeenCalled();
  if (agent === 'qoder') expect(fixture.spawn).toHaveBeenCalledWith('fixture-native.exe', ['login'], expect.any(Object));
  else expect(fixture.login).toHaveBeenCalledOnce();
});
