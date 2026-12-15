import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { shotBlockingChoicesForModel } from '../shared/shotBlockingModelChoice';
import * as shotCatalog from '../capabilityCore/availableModels';
import * as shotSettings from '../settings/shotBlockingModelPreferences';
const readiness = vi.hoisted(() => ({ desktop: vi.fn(async () => {}), portable: vi.fn(async () => {}) }));
vi.mock('../desktopStartupReadiness', () => ({ waitForDesktopStartup: readiness.desktop }));
vi.mock('../ai/hermes/portableRuntimeBinding', () => ({ waitForPortableRuntimeReady: readiness.portable }));
vi.mock('./globalBotModels', () => ({
  botModelSync: { onChange: vi.fn(), event: (_route: unknown, event: unknown) => event, decorate: (_route: unknown, _session: string, info: unknown) => info },
  reconcileBotSession: vi.fn(async () => {}), switchIndividualBotModel: vi.fn(async () => ({ ok: true })), switchIndividualBotReasoning: vi.fn(async () => ({ ok: true })),
}));
const { restoreDefaults, modelRequest, handlers, roots, requestRpc, requestHomeRpc, requestHomeSettingsRpc, requestApi, bridge, state, send } = vi.hoisted(() => ({
  restoreDefaults: vi.fn(() => ({ profile: 'oxlyc-bot-jingzai', backupPath: 'backup', restoredSkills: ['ai-visual-director'] })),
  requestHomeRpc: vi.fn(), requestHomeSettingsRpc: vi.fn(),
  modelRequest: vi.fn(async () => ({ ok: true })),
  handlers: new Map<string, (event: unknown, payload: Record<string, unknown>) => Promise<unknown>>(),
  roots: new Map<string, string>(), requestRpc: vi.fn(async () => ({})), requestApi: vi.fn(async () => ({ cwd: null as string | null })), bridge: vi.fn(async () => ({ ok: true, taskId: 't', boardId: 'board' })),
  state: { root: '', emit: (_profile: string, _event: Record<string, unknown>, _home?: string) => {} }, send: vi.fn(),
}));
vi.mock('../roles/roleDefaults', () => ({ hasBundledRoleDefaults: (profile: string) => profile === 'oxlyc-bot-jingzai', restoreBundledRoleDefaults: restoreDefaults }));
vi.mock('./desktopBotProjectScope', async importOriginal => ({ ...(await importOriginal<typeof import('./desktopBotProjectScope')>()), ensureDesktopProjectScopePlugin: vi.fn() }));
vi.mock('./projectBotHome', () => ({
  ensureProjectBotCanvasServer: vi.fn(),
  ensureBotDramaServer: vi.fn(),
  projectBotHome: (scope: { dir: string }) => path.join(scope.dir, 'native'),
  projectBotProfileHome: (scope: { dir: string }, profile: string) => path.join(scope.dir, 'native', 'profiles', profile),
  ensureProjectBotHome: vi.fn(async (scope: { dir: string }) => path.join(scope.dir, 'native')),
}));
vi.mock('./desktopBotModels', () => ({ handleBotModelRequest: modelRequest }));
vi.mock('electron', () => ({ ipcMain: { handle: (key: string, handler: typeof handlers extends Map<string, infer T> ? T : never) => handlers.set(key, handler) } }));
vi.mock('../projects/repository', () => ({ projectDirById: (id: string) => roots.get(id), readProject: () => ({ name: 'Test' }) }));
vi.mock('../ai/hermes/runtimeManager', () => ({ hermesRuntimeManager: { onDesktopEvent: (callback: typeof state.emit) => { state.emit = callback; }, requestProfileDesktopRpc: requestRpc, requestProfileDesktopApi: requestApi, requestHomeDesktopRpc: requestHomeRpc, requestHomeProfileDesktopRpc: requestHomeSettingsRpc, requestHomeDesktopApi: async (_home: string, ...args: Parameters<typeof requestApi>) => requestApi(...args), createClient: vi.fn(async () => ({})) } }));
vi.mock('../ai/hermes/roleProfileSync', () => ({ ensureAllRoleProfiles: vi.fn() }));
vi.mock('../ai/hermes/hermesHome', () => ({
  hermesActiveProfile: () => 'oxlyc',
  hermesRoot: () => state.root,
  hermesProfileHome: (profile: string) => path.join(state.root, profile),
}));
vi.mock('../kanban/projectBoard', async importOriginal => ({ ...(await importOriginal<typeof import('../kanban/projectBoard')>()), projectBoardContext: () => ({ boardId: 'board', projectName: 'Test' }) }));
vi.mock('./hermesProfileBridge', () => ({ callHermesProfile: bridge }));
import { registerDesktopBotIpc } from './desktopBotIpc';
import { hasPendingProjectOperations } from '../projects/projectResetGuard';
import { ensureProjectBotHome } from './projectBotHome';
import { ensureAllRoleProfiles } from '../ai/hermes/roleProfileSync';
vi.mock('../ai/hermes/providerActivityPlugin', () => ({ ensureProviderActivityPlugin: vi.fn() }));
import { ensureProviderActivityPlugin } from '../ai/hermes/providerActivityPlugin';
import { providerActivities } from '../ai/providerActivity';
import { hasProjectDesktopBotWork, listDesktopBotSessionWork, resetDesktopBotWorkStateForTests, trackDesktopBotSession } from './desktopBotWorkState';
let root: string;
const invoke = (kind: string, request: Record<string, unknown> = {}) => handlers.get('oxlyc:bots:desktop')!({ sender: { id: 1, once: vi.fn(), isDestroyed: () => false, send } }, { projectId: 'a', kind, ...request });
beforeEach(() => {
  readiness.desktop.mockReset().mockResolvedValue(undefined);
  readiness.portable.mockReset().mockResolvedValue(undefined);
  resetDesktopBotWorkStateForTests();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-bots-'));
  state.root = root;
  vi.mocked(ensureProjectBotHome).mockReset().mockImplementation(async scope => path.join(scope.dir, 'native'));
  vi.mocked(ensureAllRoleProfiles).mockClear();
  roots.set('a', path.join(root, 'a')); roots.set('b', path.join(root, 'b'));
  modelRequest.mockClear();
  restoreDefaults.mockClear();
  requestRpc.mockReset(); requestApi.mockReset(); bridge.mockClear();
  requestRpc.mockResolvedValue({}); requestHomeSettingsRpc.mockReset().mockResolvedValue({ available: true, connectors: [] });
  requestHomeRpc.mockReset().mockImplementation(async (_home: string, ...args: Parameters<typeof requestRpc>) => requestRpc(...args));
  requestApi.mockImplementation(async () => ({ cwd: roots.get('a')! }));
  send.mockClear();
  registerDesktopBotIpc();
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
it('routes native connector configuration to the exact project settings backend', async () => {
  for (const projectId of ['a', 'b']) {
    await expect(invoke('rpc', { projectId, profile: 'production-designer', method: 'connectors.list', params: { owner: { type: 'account' } } }))
      .resolves.toEqual({ available: true, connectors: [] });
    expect(requestHomeSettingsRpc).toHaveBeenLastCalledWith(path.join(roots.get(projectId)!, 'native'), 'production-designer',
      'connectors.list', { profile: 'production-designer', owner: { type: 'account' } }, 45_000);
  }
  expect(requestHomeRpc).not.toHaveBeenCalled();
  expect(requestRpc).not.toHaveBeenCalled();
  await expect(invoke('rpc', { profile: 'production-designer', method: 'connectors.list', params: { profile: 'film-director' } })).rejects.toThrow('其他 BOT');
  await expect(invoke('rpc', { method: 'connectors.unknown' })).rejects.toThrow('Unsupported BOT RPC');
  expect(requestHomeSettingsRpc).toHaveBeenCalledTimes(2);
});
it('preserves connector sign-in and conflict reasons without replaying settings writes', async () => {
  for (const [method, code, reason] of [['connectors.list', 4032, 'NEEDS_NOUS_AUTH'], ['connectors.policy.set', 4090, 'POLICY_CONFLICT']] as const) {
    requestHomeSettingsRpc.mockRejectedValueOnce(Object.assign(new Error(reason), { code, data: { reason } }));
    await expect(invoke('rpc', { profile: 'production-designer', method })).resolves.toEqual({ __oxlycRpcError: { message: reason, code, data: { reason } } });
  }
  expect(requestHomeSettingsRpc).toHaveBeenCalledTimes(2);
  expect(requestHomeRpc).not.toHaveBeenCalled();
});
it('loads advanced plugin settings from the edited BOT in each project without using chat RPC', async () => {
  const nativeResult = { plugins: [{ key: 'test-plugin', enabled: false }], user_count: 1, bundled_count: 0 };
  requestHomeSettingsRpc.mockResolvedValue(nativeResult);
  for (const projectId of ['a', 'b']) {
    await expect(invoke('rpc', { projectId, profile: 'production-designer', method: 'plugins.manage', params: { action: 'list' } }))
      .resolves.toEqual(nativeResult);
    expect(requestHomeSettingsRpc).toHaveBeenLastCalledWith(path.join(roots.get(projectId)!, 'native'), 'production-designer',
      'plugins.manage', { action: 'list', profile: 'production-designer' }, 45_000);
  }
  await expect(invoke('rpc', { profile: 'production-designer', method: 'plugins.manage', params: { action: 'list', profile: 'film-director' } }))
    .rejects.toThrow('其他 BOT');
  expect(requestHomeSettingsRpc).toHaveBeenCalledTimes(2);
  expect(requestHomeRpc).not.toHaveBeenCalled();
  expect(requestRpc).not.toHaveBeenCalled();
});
it('hydrates the shell without provisioning, and gates concurrent backend requests behind one project preparation', async () => {
  let release: (home: string) => void = () => {};
  vi.mocked(ensureProjectBotHome).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await expect(invoke('prepare')).resolves.toMatchObject({ projectId: 'a', profile: 'oxlyc' });
  expect(ensureAllRoleProfiles).not.toHaveBeenCalled();
  expect(ensureProjectBotHome).not.toHaveBeenCalled();
  const first = invoke('rpc', { method: 'profiles.list' });
  const second = invoke('rpc', { method: 'profiles.list' });
  await vi.waitFor(() => expect(ensureProjectBotHome).toHaveBeenCalledTimes(1));
  expect(requestHomeRpc).not.toHaveBeenCalled();
  release(path.join(roots.get('a')!, 'native'));
  await Promise.all([first, second]);
  expect(ensureAllRoleProfiles).toHaveBeenCalledTimes(1);
  expect(requestHomeRpc.mock.calls.every(call => call[0] === path.join(roots.get('a')!, 'native'))).toBe(true);
  await invoke('rpc', { projectId: 'b', method: 'profiles.list' });
  expect(ensureAllRoleProfiles).toHaveBeenLastCalledWith('b');
  expect(requestHomeRpc.mock.lastCall![0]).toBe(path.join(roots.get('b')!, 'native'));
});
it('never admits a backend request after failed preparation and permits a later retry', async () => {
  vi.mocked(ensureProjectBotHome).mockRejectedValueOnce(new Error('project binding mismatch'));
  await expect(invoke('rpc', { method: 'profiles.list' })).rejects.toThrow('project binding mismatch');
  expect(requestHomeRpc).not.toHaveBeenCalled();
  await expect(invoke('rpc', { method: 'profiles.list' })).resolves.toEqual({});
  expect(ensureAllRoleProfiles).toHaveBeenCalledTimes(2);
});
it('resuming an explicitly idle session with a retained turn does not register a new task', async () => {
  requestRpc.mockResolvedValue({ session_id: 'runtime', running: false, inflight: { assistant: 'last reply' }, info: { cwd: roots.get('a') } });
  await invoke('rpc', { profile: 'gaffer', method: 'session.resume', params: { session_id: 'runtime' } });
  expect(hasProjectDesktopBotWork('a')).toBe(false);
});
it('prepares activity transport for native user-created profiles before they send model requests', async () => {
  await invoke('rpc', { profile: 'film-director', method: 'profiles.create', params: { name: 'user-bot' } });
  expect(ensureProviderActivityPlugin).toHaveBeenCalledWith(path.join(roots.get('a')!, 'native/profiles/user-bot'));
  expect((await import('./projectBotHome')).ensureProjectBotCanvasServer).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'user-bot');
  expect((await import('./projectBotHome')).ensureBotDramaServer).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), 'user-bot');
});
it('routes provider activity by exact project/profile/session and restores it in a busy snapshot', async () => {
  requestRpc.mockResolvedValue({ session_id: 'runtime', stored_session_id: 'physical', running: true, info: { cwd: roots.get('a') } });
  await invoke('rpc', { profile: 'gaffer', method: 'session.resume', params: { session_id: 'physical' } });
  const route = (project: string) => Buffer.from(JSON.stringify({ home: path.join(roots.get(project)!, 'native/profiles/gaffer'), session: 'physical' })).toString('base64url');
  const other = providerActivities.begin(route('b'), 'other')!;
  send.mockClear();
  other.update({ phase: 'queued' });
  expect(send).not.toHaveBeenCalled();
  const active = providerActivities.begin(route('a'), 'active')!;
  active.update({ phase: 'queued', queueCount: 7 });
  expect(send).toHaveBeenLastCalledWith('oxlyc:bots:desktop-event', expect.objectContaining({ projectId: 'a', profile: 'gaffer',
    event: expect.objectContaining({ session_id: 'physical', payload: { activity: expect.objectContaining({ phase: 'queued', queueCount: 7 }) } }) }));
  const snapshot = await invoke('rpc', { profile: 'gaffer', method: 'session.resume', params: { session_id: 'physical' } });
  expect(snapshot.oxlyc_provider_activity).toMatchObject({ phase: 'queued' });
  const successor = providerActivities.begin(Buffer.from(JSON.stringify({ home: path.join(roots.get('a')!, 'native/profiles/gaffer'), session: 'compressed' })).toString('base64url'), 'successor')!;
  successor.update({ phase: 'retrying' });
  state.emit('gaffer', { type: 'session.info', session_id: 'runtime', payload: { stored_session_id: 'compressed' } }, path.join(roots.get('a')!, 'native'));
  expect(send).toHaveBeenLastCalledWith('oxlyc:bots:desktop-event', expect.objectContaining({
    event: expect.objectContaining({ session_id: 'runtime', payload: expect.objectContaining({
      stored_session_id: 'compressed', oxlyc_provider_activity: expect.objectContaining({ phase: 'retrying' }) }) }) }));
  successor.end();
  active.end(); other.end();
});
it('restores only the selected project BOT and never recreates a deleted profile', async () => {
  const profile = 'oxlyc-bot-jingzai';
  expect(await invoke('defaults-available', { profile })).toEqual({ available: true });
  expect(await invoke('defaults-available', { profile: 'custom' })).toEqual({ available: false });
  await expect(invoke('restore-defaults', { profile })).rejects.toThrow('已不存在');
  expect(restoreDefaults).not.toHaveBeenCalled();
  const profileHome = path.join(roots.get('a')!, 'native', 'profiles', profile);
  fs.mkdirSync(profileHome, { recursive: true }); fs.writeFileSync(path.join(profileHome, 'config.yaml'), '');
  await invoke('restore-defaults', { profile });
  expect(restoreDefaults).toHaveBeenCalledExactlyOnceWith(profile, { profileHome });
  expect(requestRpc).not.toHaveBeenCalled();
});
it('creates the three-role room once and preserves deletion and other projects', async () => {
  const first = await invoke('prepare') as { storage: Record<string, unknown> };
  expect(first.storage['group-chats']).toHaveProperty('虚拟剧组');
  await invoke('storage', { key: 'group-chats', value: {} });
  expect((await invoke('prepare') as typeof first).storage['group-chats']).toEqual({});
  expect((await invoke('prepare', { projectId: 'b' }) as typeof first).storage['group-chats']).toHaveProperty('虚拟剧组');
});
it('rejects invalid routing and managed profile deletion before calling Hermes', async () => {
  await expect(invoke('rpc', { projectId: 'missing', method: 'profiles.list' })).rejects.toThrow('保存');
  await expect(invoke('rpc', { method: 'terminal.execute' })).rejects.toThrow('Unsupported');
  await expect(invoke('rpc', { profile: '../escape', method: 'profiles.list' })).rejects.toThrow('profile');
  await expect(invoke('rpc', { method: 'profiles.delete', params: { name: 'film-director' } })).rejects.toThrow('不能删除');
  expect(requestRpc).not.toHaveBeenCalled();
});
it('reads native screen capability in the owning project and keeps unsupported screen mutations gated', async () => {
  const status = { supported: false, installed: false, running: false, profile_key: 'native-profile-key' };
  requestRpc.mockResolvedValue(status);
  for (const projectId of ['a', 'b']) {
    await expect(invoke('rpc', { projectId, profile: 'gaffer', method: 'display.status', params: { profile: 'gaffer' } })).resolves.toEqual(status);
    expect(requestHomeRpc).toHaveBeenLastCalledWith(path.join(roots.get(projectId)!, 'native'), 'gaffer', 'display.status', { profile: 'gaffer' }, undefined);
  }
  await invoke('rpc', { profile: 'gaffer', method: 'display.thumbnail', params: { profile: 'gaffer' } });
  expect(requestHomeRpc).toHaveBeenLastCalledWith(path.join(roots.get('a')!, 'native'), 'gaffer', 'display.thumbnail', { profile: 'gaffer' }, undefined);
  requestHomeRpc.mockClear();
  for (const method of ['display.observe', 'display.start', 'display.install', 'display.lease.acquire', 'display.arbitrary']) {
    await expect(invoke('rpc', { profile: 'gaffer', method })).rejects.toThrow('Unsupported BOT RPC');
  }
  expect(requestHomeRpc).not.toHaveBeenCalled();
});
it('allows the BOT model picker to set the profile model and keeps the rest gated', async () => {
  const request = { path: '/api/model/set', method: 'POST', body: { scope: 'main', provider: 'custom', model: 'antigravity-agent' } };
  await invoke('api', { profile: 'oxlyc-bot-jubao', request });
  expect(requestApi).toHaveBeenCalledWith('oxlyc-bot-jubao', request);
  await expect(invoke('api', { request: { path: '/api/terminal/exec', method: 'POST' } })).rejects.toThrow('Unsupported BOT Desktop API');
});
it('passes the live-session model switch through to the profile gateway', async () => {
  await invoke('rpc', { profile: 'oxlyc-bot-jubao', method: 'config.set', params: { session_id: 'runtime', key: 'model', value: 'deepseek-flash --provider api-deepseek-com --session' } });
  expect(requestRpc).toHaveBeenCalledWith('oxlyc-bot-jubao', 'config.set', { session_id: 'runtime', key: 'model', value: 'deepseek-flash --provider api-deepseek-com --session' }, undefined);
});
it('forwards a background stop through the owning project home and preserves the native result', async () => {
  const params = { session_id: 'runtime', process_id: 'proc_123' };
  const result = { status: 'killed', session_id: 'proc_123', output: 'partial output' };
  requestRpc.mockResolvedValueOnce(result);
  await expect(invoke('rpc', { profile: 'gaffer', method: 'process.kill', params })).resolves.toEqual(result);
  expect(requestApi).toHaveBeenCalledExactlyOnceWith('gaffer', { path: '/api/sessions/runtime?profile=gaffer' });
  expect(requestHomeRpc).toHaveBeenCalledExactlyOnceWith(path.join(roots.get('a')!, 'native'), 'gaffer', 'process.kill', params, undefined);
});
it('records a composer interrupt as stopped only for the acknowledged owning session', async () => {
  const home = path.join(roots.get('a')!, 'native');
  trackDesktopBotSession('a', 'gaffer', 'runtime', true, home);
  trackDesktopBotSession('a', 'gaffer', 'sibling', true, home);
  trackDesktopBotSession('b', 'gaffer', 'runtime', true, path.join(roots.get('b')!, 'native'));
  requestRpc.mockImplementationOnce(async () => {
    state.emit('gaffer', { type: 'message.complete', session_id: 'runtime', payload: {} }, home);
    return { status: 'interrupted' };
  });
  await invoke('rpc', { profile: 'gaffer', method: 'session.interrupt', params: { session_id: 'runtime' } });
  expect(listDesktopBotSessionWork('a').find(row => row.sessionId === 'runtime')).toMatchObject({ busy: false, outcome: 'stopped', phase: 'done' });
  expect(listDesktopBotSessionWork('a').find(row => row.sessionId === 'sibling')?.busy).toBe(true);
  expect(listDesktopBotSessionWork('b')[0].busy).toBe(true);
});
it('keeps a failed or declined composer interrupt running and preserves the error', async () => {
  trackDesktopBotSession('a', 'gaffer', 'runtime', true, path.join(roots.get('a')!, 'native'));
  const request = { profile: 'gaffer', method: 'session.interrupt', params: { session_id: 'runtime' } };
  requestRpc.mockRejectedValueOnce(new Error('interrupt unavailable'));
  await expect(invoke('rpc', request)).rejects.toThrow('interrupt unavailable');
  expect(listDesktopBotSessionWork('a')[0]).toMatchObject({ busy: true, outcome: 'none' });
  requestRpc.mockResolvedValueOnce({ status: 'not_interrupted' });
  await invoke('rpc', request);
  expect(listDesktopBotSessionWork('a')[0]).toMatchObject({ busy: true, outcome: 'none' });
});
it.each([
  {}, { process_id: 'proc_123' }, { session_id: 'runtime' },
  { session_id: '', process_id: 'proc_123' }, { session_id: '  ', process_id: 'proc_123' },
  { session_id: 123, process_id: 'proc_123' }, { session_id: 'runtime', process_id: 123 },
  { session_id: 'runtime', process_id: '  ' },
])('rejects a background stop without explicit session and process identities: %j', async params => {
  await expect(invoke('rpc', { method: 'process.kill', params })).rejects.toThrow('required');
  expect(requestRpc).not.toHaveBeenCalled();
});
it('rejects a background stop belonging to another project before reaching Hermes', async () => {
  requestApi.mockResolvedValueOnce({ cwd: roots.get('b')! });
  await expect(invoke('rpc', { profile: 'gaffer', method: 'process.kill', params: { session_id: 'foreign', process_id: 'proc_123' } })).rejects.toThrow('其他项目');
  expect(requestRpc).not.toHaveBeenCalled();
});
it('rejects a background stop when session ownership cannot be established', async () => {
  requestApi.mockResolvedValueOnce({ cwd: null });
  await expect(invoke('rpc', { method: 'process.kill', params: { session_id: 'unknown', process_id: 'proc_123' } })).rejects.toThrow('归属');
  expect(requestRpc).not.toHaveBeenCalled();
});
it('preserves native process ownership errors for the official stop notification', async () => {
  requestRpc.mockRejectedValueOnce(Object.assign(new Error('no such process: foreign'), { code: 4044 }));
  await expect(invoke('rpc', { method: 'process.kill', params: { session_id: 'runtime', process_id: 'foreign' } })).resolves.toEqual({
    __oxlycRpcError: { message: 'no such process: foreign', code: 4044 },
  });
});
it.each(['process.stop', 'process.kill_all', 'process.execute'])('keeps unrelated process RPCs blocked: %s', async method => {
  await expect(invoke('rpc', { method, params: { session_id: 'runtime', process_id: 'proc_123' } })).rejects.toThrow('Unsupported BOT RPC');
  expect(requestRpc).not.toHaveBeenCalled();
});
it.each(['groups.capabilities', 'groups.list', 'groups.create', 'groups.state', 'groups.send',
  'groups.rename', 'groups.log', 'groups.stop', 'groups.retry', 'groups.discard',
  'groups.approve', 'groups.attachment.upload', 'groups.attachment.download', 'config.get'])(
  'routes official %s through each trusted project home without changing the native payload', async method => {
    const params = method === 'config.get' ? { profile: 'gaffer', key: 'busy' } : { profile: 'gaffer', room_id: 'same-room-id' };
    const result = { driver: false, rooms: [], value: 'queue' };
    requestRpc.mockResolvedValue(result);
    for (const projectId of ['a', 'b']) {
      expect(await invoke('rpc', { projectId, profile: 'gaffer', method, params })).toEqual(result);
      expect(requestHomeRpc).toHaveBeenLastCalledWith(path.join(roots.get(projectId)!, 'native'), 'gaffer', method, params, undefined);
    }
    expect(modelRequest).not.toHaveBeenCalled();
  });
it.each([
  ['groups.context', { room_id: 'same-room', event_id: 'settings-1', purpose: 'purpose', notes: 'notes', routing: 'lead', lead_member_id: 'gaffer' }],
  ['groups.continue', { room_id: 'same-room', discussion_event_id: 'discussion-1' }],
] as const)('forwards %s exactly once to the selected project authority', async (method, params) => {
  requestRpc.mockResolvedValue({ accepted: true });
  for (const projectId of ['a', 'b']) {
    await expect(invoke('rpc', { projectId, profile: 'gaffer', method, params })).resolves.toEqual({ accepted: true });
    expect(requestHomeRpc).toHaveBeenLastCalledWith(path.join(roots.get(projectId)!, 'native'), 'gaffer', method, params, undefined);
  }
  expect(requestHomeRpc).toHaveBeenCalledTimes(2);
});
const sessionUiMethods = ['prompt.cancel', 'prompt.resolve_unknown', 'prompt.steer_queued', 'prompt.replace_queued',
  'approval.received', 'session.events.since', 'message.react', 'subagent.tail'];
it.each(sessionUiMethods)('keeps %s session-owned and preserves native outcomes', async method => {
  const params = { session_id: 'owned', admission_id: 'queued', execution_generation: 4,
    submission_id: 'edit', request_id: 'approval', subagent_id: 'child', text: 'edited', emoji: '👍', last_seen: 12 };
  const result = { status: 'refused', reason: 'session_idle' };
  requestRpc.mockResolvedValue(result);
  await expect(invoke('rpc', { profile: 'gaffer', method, params })).resolves.toEqual(result);
  expect(requestHomeRpc).toHaveBeenLastCalledWith(path.join(roots.get('a')!, 'native'), 'gaffer', method, params, undefined);
  requestHomeRpc.mockClear();
  await expect(invoke('rpc', { projectId: 'b', profile: 'gaffer', method, params })).rejects.toThrow('其他项目');
  for (const session_id of [undefined, '', '  ', 42, {}]) {
    await expect(invoke('rpc', { profile: 'gaffer', method, params: { ...params, session_id } })).rejects.toThrow('session_id required');
  }
  expect(requestHomeRpc).not.toHaveBeenCalled();
});
it('keeps profile-editor CLI calls narrow and bound to their target BOT', async () => {
  for (const argv of [['profile', 'describe', 'gaffer', '--text', 'A new description'], ['--profile', 'gaffer', 'config', 'unset', 'model']]) {
    await invoke('rpc', { profile: 'gaffer', method: 'cli.exec', params: { argv } });
    expect(requestHomeRpc).toHaveBeenLastCalledWith(path.join(roots.get('a')!, 'native'), 'gaffer', 'cli.exec', { argv }, undefined);
  }
  requestHomeRpc.mockClear();
  for (const argv of [['profile', 'delete', 'gaffer', '--yes'], ['profile', 'describe', 'other', '--text', 'wrong'],
    ['--profile', 'other', 'config', 'unset', 'model'], ['--profile', 'gaffer', 'config', 'unset', 'api_key'],
    ['profile', 'describe', 'gaffer', '--text', 'description', '--home', '../other'], ['run', 'anything']]) {
    await expect(invoke('rpc', { profile: 'gaffer', method: 'cli.exec', params: { argv } })).rejects.toThrow('仅支持');
  }
  expect(requestHomeRpc).not.toHaveBeenCalled();
});
it('routes MCP reload and runtime readiness without granting unrelated operations', async () => {
  for (const method of ['reload.mcp', 'setup.runtime_check']) {
    await invoke('rpc', { profile: 'gaffer', method, params: { profile: 'gaffer' } });
    expect(requestHomeRpc).toHaveBeenLastCalledWith(path.join(roots.get('a')!, 'native'), 'gaffer', method, { profile: 'gaffer' }, undefined);
  }
  requestHomeRpc.mockClear();
  requestApi.mockResolvedValueOnce({ cwd: roots.get('b')! });
  await expect(invoke('rpc', { method: 'reload.mcp', params: { session_id: 'foreign' } })).rejects.toThrow('其他项目');
  for (const method of ['reload.env', 'setup.run', 'prompt.execute', 'subagent.execute', 'groups.peer.register']) {
    await expect(invoke('rpc', { method })).rejects.toThrow('Unsupported BOT RPC');
  }
  expect(requestHomeRpc).not.toHaveBeenCalled();
});
it('looks up plugin catalog entries on the selected BOT settings backend', async () => {
  await invoke('rpc', { profile: 'gaffer', method: 'plugins.catalog.lookup', params: { name: 'example' } });
  expect(requestHomeSettingsRpc).toHaveBeenLastCalledWith(path.join(roots.get('a')!, 'native'), 'gaffer',
    'plugins.catalog.lookup', { name: 'example', profile: 'gaffer' }, 45_000);
  expect(requestHomeRpc).not.toHaveBeenCalled();
});
it('backs up the exact project room before native disband without deleting profiles or sessions', async () => {
  const params = { profile: 'gaffer', room_id: 'same-room-id', cancel_id: 'click' };
  const events = [{ seq: 1, kind: 'message.user', payload: { text: 'keep this history' } }];
  requestRpc.mockImplementation(async (_profile, method, args) => {
    if (method === 'groups.state') return { room: { room_id: params.room_id, name: 'Test group' } };
    if (method === 'groups.log') return args.since_seq === 0 ? { events, has_more: true } : { events: [], has_more: false };
    const dir = path.join(roots.get('a')!, '.oxlyc/backups/hermes-groups');
    const backup = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8'));
    expect(backup).toMatchObject({ profile: 'gaffer', roomId: params.room_id, events });
    return { tombstone: { room_id: params.room_id } };
  });
  await expect(invoke('rpc', { profile: 'gaffer', method: 'groups.disband', params })).resolves.toMatchObject({ tombstone: { room_id: params.room_id } });
  expect(requestRpc.mock.calls.map(call => call[1])).toEqual(['groups.state', 'groups.log', 'groups.log', 'groups.disband']);
  expect(requestHomeRpc.mock.calls.every(call => call[0] === path.join(roots.get('a')!, 'native'))).toBe(true);
  expect(requestHomeRpc).toHaveBeenLastCalledWith(path.join(roots.get('a')!, 'native'), 'gaffer', 'groups.disband', params, undefined);
  expect(fs.existsSync(path.join(roots.get('b')!, '.oxlyc/backups/hermes-groups'))).toBe(false);
});
it.each(['wrong-room', 'broken-log', 'write-error'])('refuses disband when its backup is unsafe: %s', async failure => {
  requestRpc.mockImplementation(async (_profile, method) => method === 'groups.state'
    ? { room: { room_id: failure === 'wrong-room' ? 'other-room' : 'room' } }
    : failure === 'broken-log' ? { events: [{ seq: 0 }], has_more: true } : { events: [] });
  if (failure === 'write-error') {
    fs.mkdirSync(path.join(roots.get('a')!, '.oxlyc'), { recursive: true });
    fs.writeFileSync(path.join(roots.get('a')!, '.oxlyc/backups'), 'blocks backup directory');
  }
  await expect(invoke('rpc', { method: 'groups.disband', params: { room_id: 'room' } })).rejects.toThrow();
  expect(requestRpc.mock.calls.some(call => call[1] === 'groups.disband')).toBe(false);
});
it('preserves official group errors and rejects unknown group operations', async () => {
  requestRpc.mockRejectedValueOnce(Object.assign(new Error('Group Chat worker is unavailable'), { code: 4123 }));
  await expect(invoke('rpc', { method: 'groups.create' })).resolves.toEqual({
    __oxlycRpcError: { message: 'Group Chat worker is unavailable', code: 4123 },
  });
  requestRpc.mockClear();
  await expect(invoke('rpc', { method: 'groups.arbitrary_execute' })).rejects.toThrow('Unsupported BOT RPC');
  expect(requestRpc).not.toHaveBeenCalled();
});
it('routes model inventory, preparation, defaults and reasoning to the owning BOT and trusted project', async () => {
  for (const kind of ['catalog-models', 'prepare-catalog-model', 'save-bot-model-default']) {
    await expect(invoke(kind, { profile: 'film-director', vendorKey: 'a', modelKey: 'same' })).resolves.toEqual({ ok: true });
    expect(modelRequest).toHaveBeenLastCalledWith('film-director', expect.objectContaining({ kind, projectId: 'a' }), expect.any(Function), expect.any(Function));
  }
});
it('requires an owned session before an individual reasoning change', async () => {
  const { switchIndividualBotReasoning } = await import('./globalBotModels');
  await expect(invoke('set-bot-reasoning', { profile: 'film-director', effort: 'high' })).rejects.toThrow('打开 BOT');
  requestApi.mockResolvedValueOnce({ cwd: roots.get('a')! });
  await expect(invoke('set-bot-reasoning', { profile: 'film-director', session_id: 'owned', model: 'model', effort: 'high' })).resolves.toEqual({ ok: true });
  expect(switchIndividualBotReasoning).toHaveBeenCalledWith({ home: path.join(roots.get('a')!, 'native'), profile: 'film-director' }, 'owned', 'high', 'model');
});
it('does not expose app-owned production dispatch', () => {
  expect(handlers.has('oxlyc:bots:production')).toBe(false);
  expect(bridge).not.toHaveBeenCalled();
});
it('preserves native missing-session error codes across Electron IPC', async () => {
  requestRpc.mockRejectedValueOnce(Object.assign(new Error('Session not found'), { code: 4007 }));
  await expect(invoke('rpc', { profile: 'gaffer', method: 'session.resume', params: { session_id: 'missing' } }))
    .resolves.toEqual({ __oxlycRpcError: { message: 'Session not found', code: 4007 } });
  requestRpc.mockRejectedValueOnce(new Error('Transport disconnected'));
  await expect(invoke('rpc', { method: 'profiles.list' })).rejects.toThrow('Transport disconnected');
});
it('preserves exact native Bot Chat identity and native roster metadata', async () => {
  await invoke('rpc', { profile: 'gaffer', method: 'session.create', params: { title: 'Bot Chat' } });
  expect(requestRpc.mock.calls[0].slice(0, 3)).toMatchObject(['gaffer', 'session.create', { cwd: roots.get('a'), source: 'desktop', title: 'Bot Chat' }]);
  const source = { profiles: [{ name: 'gaffer', canonical_session: { id: 'native', title: 'Bot Chat', preview: 'current project reply' } }] };
  requestRpc.mockResolvedValueOnce(source);
  expect(await invoke('rpc', { method: 'profiles.list' })).toEqual(source);
});
it('binds an old explicitly opened room session to the project before subsequent work', async () => {
  requestApi.mockResolvedValue({ cwd: null });
  requestRpc.mockResolvedValueOnce({ session_id: 'runtime', info: { cwd: 'gateway-launch-directory' } });
  await invoke('rpc', { profile: 'gaffer', method: 'session.resume', params: { session_id: 'old-room' } });
  expect(requestRpc).toHaveBeenNthCalledWith(2, 'gaffer', 'session.cwd.set', { session_id: 'runtime', cwd: roots.get('a') }, undefined);
});
it('never moves a session from another persisted workspace', async () => {
  requestRpc.mockResolvedValueOnce({ session_id: 'runtime', info: { cwd: roots.get('b') } });
  requestApi.mockResolvedValueOnce({ cwd: roots.get('b')! });
  await expect(invoke('rpc', { profile: 'gaffer', method: 'session.resume', params: { session_id: 'foreign' } })).rejects.toThrow('其他项目');
  expect(requestRpc).not.toHaveBeenCalled();
});
it('rejects another project session before reading history or submitting a prompt', async () => {
  requestApi.mockResolvedValue({ cwd: roots.get('b')! });
  await expect(invoke('rpc', { profile: 'film-director', method: 'prompt.submit', params: { session_id: 'foreign', text: 'current screenplay' } })).rejects.toThrow('其他项目');
  await expect(invoke('api', { profile: 'film-director', request: { path: '/api/sessions/foreign/messages?profile=film-director' } })).rejects.toThrow('其他项目');
  expect(requestRpc).not.toHaveBeenCalled();
  expect(requestApi.mock.calls.every(call => !call[1].path.includes('/messages'))).toBe(true);
});
it('keeps a remembered session bound to its first project after switching projects', async () => {
  requestRpc.mockResolvedValueOnce({ session_id: 'a-runtime', info: { cwd: roots.get('a') } });
  await invoke('rpc', { profile: 'film-director', method: 'session.create', params: { title: 'Bot Chat' } });
  await expect(invoke('rpc', { projectId: 'b', profile: 'film-director', method: 'prompt.submit', params: { session_id: 'a-runtime', text: 'wrong project' } })).rejects.toThrow('其他项目');
  expect(requestRpc).toHaveBeenCalledTimes(1);
});
it('filters native session listings by persisted workspace rather than global titles', async () => {
  requestRpc.mockResolvedValueOnce({ sessions: [{ id: 'a-chat' }, { id: 'b-chat' }], count: 2 });
  requestApi.mockImplementation(async (_profile, request) => ({ cwd: request.path.includes('a-chat') ? roots.get('a')! : roots.get('b')! }));
  await expect(invoke('rpc', { profile: 'gaffer', method: 'session.list' })).resolves.toEqual({ sessions: [{ id: 'a-chat' }], count: 1 });
});
it('delivers only the current project session events after switching projects', async () => {
  requestRpc.mockResolvedValueOnce({ session_id: 'a-runtime' });
  await invoke('rpc', { profile: 'film-director', method: 'session.create' });
  state.emit('film-director', { type: 'message.delta', session_id: 'a-runtime', payload: { text: 'a' } }, path.join(roots.get('a')!, 'native'));
  expect(send).toHaveBeenLastCalledWith('oxlyc:bots:desktop-event', expect.objectContaining({ projectId: 'a' }));
  requestRpc.mockResolvedValueOnce({ session_id: 'b-runtime' });
  await invoke('rpc', { projectId: 'b', profile: 'film-director', method: 'session.create' });
  send.mockClear();
  state.emit('film-director', { type: 'message.delta', session_id: 'a-runtime', payload: { text: 'late a' } }, path.join(roots.get('a')!, 'native'));
  expect(send).not.toHaveBeenCalled();
  state.emit('film-director', { type: 'message.delta', session_id: 'b-runtime', payload: { text: 'b' } }, path.join(roots.get('b')!, 'native'));
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenLastCalledWith('oxlyc:bots:desktop-event', expect.objectContaining({ projectId: 'b' }));
});
it.each(['请根据上传剧本制作完整分镜和视频提示词', '解释怎么安排角色协作'])('forwards a director prompt unchanged without a workflow probe', async text => {
  await invoke('rpc', { profile: 'film-director', method: 'prompt.submit', params: { session_id: 's', text } });
  expect(requestRpc).toHaveBeenCalledTimes(1);
  expect(requestRpc).toHaveBeenCalledWith('film-director', 'prompt.submit', { session_id: 's', text }, undefined);
});
it('tracks native peer turns using trusted home ownership even before opening that member', async () => {
  await invoke('prepare');
  state.emit('gaffer', { type: 'message.start', session_id: 'peer-task' }, path.join(roots.get('a')!, 'native'));
  expect(listDesktopBotSessionWork('a')).toMatchObject([{ profile: 'gaffer', sessionId: 'peer-task', busy: true }]);
  state.emit('gaffer', { type: 'message.complete', session_id: 'peer-task' }, path.join(roots.get('a')!, 'native'));
  expect(listDesktopBotSessionWork('a')[0].busy).toBe(false);
});

it.each(['prompt.submit', 'session.redirect'])('routes creation through the same owned native %s with exact source', async method => {
  const text = '原文\n她说：“别走。”';
  await invoke('rpc', { profile: 'film-director', method, params: { session_id: 's', text: '走流程，不用美术' }, creationInput: { label: '第一场', text } });
  expect(requestRpc).toHaveBeenCalledTimes(1);
  const [owner, actualMethod, params] = requestRpc.mock.calls[0];
  expect(owner).toBe('film-director'); expect(actualMethod).toBe(method);
  expect(params.session_id).toBe('s');
  expect(params).not.toHaveProperty('creationInput');
  const relative = params.text.match(/\.oxlyc\/crew-inputs\/[a-f0-9]+\.txt/)![0];
  expect(fs.readFileSync(path.join(roots.get('a')!, relative), 'utf8')).toBe(text);
  expect(fs.existsSync(path.join(roots.get('b')!, relative))).toBe(false);
});

it('projects peer replies only after project ownership validation through the owning native backend', async () => {
  const snapshot = { session_id: 'runtime-director', stored_session_id: 'stored-director', info: { cwd: roots.get('a') },
    messages: [{ row_id: 33, role: 'user', display_kind: 'process_complete', text: '[IMPORTANT: Background process proc_actor completed normally (exit code 0).\nCommand: python /tools/bot_mode_dm.py --run-delivery intent\nOutput:\n请补充镜头站位。]' }] };
  const original = JSON.stringify(snapshot);
  requestRpc.mockResolvedValueOnce(snapshot);
  requestApi.mockImplementation(async (owner, request) => request.path.includes('/messages')
    ? { session_id: 'stored-director', profile: owner, messages: [{ role: 'tool', tool_name: 'message_agent', content: JSON.stringify({ status: 'queued', process_id: 'proc_actor', delivery_id: 'delivery-actor', to: '@gaffer' }) }] }
    : { cwd: roots.get('a')! });
  await expect(invoke('rpc', { profile: 'film-director', method: 'session.resume', params: { session_id: 'stored-director' } }))
    .resolves.toMatchObject({ oxlyc_agent_replies: { '33': { replies: [{ target: 'gaffer', text: '请补充镜头站位。' }] } } });
  expect(JSON.stringify(snapshot)).toBe(original);
  expect(requestApi).toHaveBeenLastCalledWith('film-director', expect.objectContaining({ path: expect.stringContaining('/api/sessions/stored-director/messages?profile=film-director') }));
  requestApi.mockClear();
  await expect(invoke('rpc', { projectId: 'b', profile: 'film-director', method: 'session.resume', params: { session_id: 'stored-director' } })).rejects.toThrow('其他项目');
  expect(requestApi).not.toHaveBeenCalled();
  expect(requestRpc).toHaveBeenCalledTimes(1);
  expect(modelRequest).not.toHaveBeenCalled();
});

it('keeps local shell responsive but waits for desktop and portable admission before first profiles list', async () => {
  let readyDesktop!: () => void;
  let readyPortable!: () => void;
  readiness.desktop.mockImplementation(() => new Promise<void>(resolve => { readyDesktop = resolve; }));
  readiness.portable.mockImplementation(() => new Promise<void>(resolve => { readyPortable = resolve; }));
  await expect(invoke('prepare')).resolves.toMatchObject({ projectId: 'a' });
  await expect(invoke('storage', { key: 'draft', value: 'retained' })).resolves.toEqual({ ok: true });
  expect(readiness.desktop).not.toHaveBeenCalled();
  expect(readiness.portable).not.toHaveBeenCalled();
  const list = invoke('rpc', { method: 'profiles.list' });
  await vi.waitFor(() => expect(readiness.desktop).toHaveBeenCalledOnce());
  expect(readiness.portable).not.toHaveBeenCalled();
  expect(ensureAllRoleProfiles).not.toHaveBeenCalled();
  expect(ensureProjectBotHome).not.toHaveBeenCalled();
  readyDesktop();
  await vi.waitFor(() => expect(readiness.portable).toHaveBeenCalledOnce());
  expect(ensureProjectBotHome).not.toHaveBeenCalled();
  expect(requestHomeRpc).not.toHaveBeenCalled();
  expect(hasPendingProjectOperations('a')).toBe(false);
  roots.set('a', path.join(root, 'renamed-while-downloading'));
  readyPortable();
  await expect(list).resolves.toEqual({});
  expect(ensureAllRoleProfiles).toHaveBeenCalledOnce();
  expect(requestHomeRpc).toHaveBeenCalledOnce();
  expect(requestHomeRpc.mock.lastCall![0]).toBe(path.join(roots.get('a')!, 'native'));
});

it('does not prepare profiles after a failed download and accepts the next explicit retry', async () => {
  readiness.portable.mockRejectedValueOnce(new Error('Runtime download interrupted'));
  await expect(invoke('rpc', { method: 'profiles.list' })).rejects.toThrow('Runtime download interrupted');
  expect(ensureAllRoleProfiles).not.toHaveBeenCalled();
  expect(ensureProjectBotHome).not.toHaveBeenCalled();
  expect(requestHomeRpc).not.toHaveBeenCalled();
  await expect(invoke('rpc', { method: 'profiles.list' })).resolves.toEqual({});
  expect(requestHomeRpc).toHaveBeenCalledOnce();
});

it('records only the human shot-model choice from the owning BOT card, including a resumed native request', async () => {
  const profile = 'production-designer', home = path.join(roots.get('a')!, 'native')
  const row = {vendor:'demo',vendorName:'我的服务',modelKey:'art',label:'画师',kind:'image' as const,
    imageTaskKinds:['text_to_image','image_edit'] as ('text_to_image'|'image_edit')[]}
  const values = shotBlockingChoicesForModel(row)
  const catalog=vi.spyOn(shotCatalog,'listAvailableModels').mockReturnValue([{...row,shotBlockingChoices:values}])
  const validate=vi.spyOn(shotSettings,'assertShotBlockingModelAvailable').mockReturnValue(row)
  const save=vi.spyOn(shotSettings,'setShotBlockingModelPreference').mockReturnValue({selected:{},unavailable:{}})
  try {
    await invoke('rpc',{profile,method:'profiles.list'})
    const card = {id:'actual-card',method:'clarify',params:{questions:[
      {qid:'first',choices:[values.initial+' (Recommended)','稍后选择']},
      {qid:'edit',choices:[values.edit,'稍后选择']},
      {qid:'unrelated',choices:['横屏 (Recommended)','竖屏']}]}}
    state.emit(profile,{type:'server.request',session_id:'s',payload:card},home)
    expect(send.mock.lastCall?.[1].event.payload.params.questions.map((q:{choices:string[]})=>q.choices[0]))
      .toEqual([values.initial,values.edit,'横屏 (Recommended)'])
    expect(save).not.toHaveBeenCalled()
    const params={request_id:card.id,question_id:'first',answer:values.initial}
    requestRpc.mockResolvedValue({status:'ok'})
    await invoke('rpc',{profile,projectId:'b',method:'clarify.lock',params})
    await invoke('rpc',{profile:'gaffer',method:'clarify.lock',params})
    expect(save).not.toHaveBeenCalled()
    await invoke('rpc',{profile,method:'clarify.lock',params})
    expect(save).toHaveBeenCalledExactlyOnceWith('initial',{vendor:'demo',modelKey:'art'})
    requestRpc.mockResolvedValue({ok:true}) // canonicalGateway's direct request.respond acknowledgment
    await invoke('rpc',{profile,method:'request.answer',params:{id:card.id,result:{answers:{edit:values.edit},outcome:'submitted'}}})
    expect(save).toHaveBeenLastCalledWith('edit',{vendor:'demo',modelKey:'art'})
    const resumed={...card,id:'restored'}
    requestRpc.mockResolvedValue({session_id:'s',info:{cwd:roots.get('a')},open_requests:[resumed]})
    const snapshot=await invoke('rpc',{profile,method:'session.resume',params:{session_id:'s'}})
    expect(snapshot.open_requests[0].params.questions[0].choices[0]).toBe(values.initial)
    requestRpc.mockResolvedValue({status:'expired'})
    await invoke('rpc',{profile,method:'clarify.lock',params:{...params,request_id:'restored'}})
    requestRpc.mockResolvedValue({status:'ok'})
    await invoke('rpc',{profile,method:'clarify.lock',params:{...params,request_id:'restored',question_id:'edit',answer:values.edit}})
    expect(save).toHaveBeenCalledTimes(2)
    state.emit(profile,{type:'server.request',session_id:'s',payload:card},home)
    state.emit(profile,{type:'request.cancel',session_id:'s',payload:{request_id:card.id}},home)
    await invoke('rpc',{profile,method:'clarify.lock',params})
    expect(save).toHaveBeenCalledTimes(2)
    const input={profile,method:'prompt.submit',params:{session_id:'s',text:'把垫图换成画师'}}
    requestRpc.mockResolvedValue({status:'busy'})
    await invoke('rpc',input)
    expect(save).toHaveBeenCalledTimes(2)
    requestRpc.mockResolvedValue({status:'streaming'})
    await invoke('rpc',input)
    expect(save).toHaveBeenCalledTimes(3)
    expect(save).toHaveBeenLastCalledWith('edit',{vendor:'demo',modelKey:'art'})
    const group={profile,method:'groups.send',params:{room_id:'cast',payload:{text:'首图用画师'}}}
    requestRpc.mockResolvedValue({accepted:true,event:{room_id:'other',kind:'message.user'}})
    await invoke('rpc',group)
    expect(save).toHaveBeenCalledTimes(3)
    requestRpc.mockResolvedValue({accepted:true,event:{room_id:'cast',kind:'message.user'}})
    await invoke('rpc',group)
    expect(save).toHaveBeenCalledTimes(4)
    expect(save).toHaveBeenLastCalledWith('initial',{vendor:'demo',modelKey:'art'})
  } finally { save.mockRestore(); validate.mockRestore(); catalog.mockRestore() }
})
