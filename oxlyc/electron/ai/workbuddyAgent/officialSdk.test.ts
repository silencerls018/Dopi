import { afterEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ authenticate: vi.fn(), logout: vi.fn(), createSession: vi.fn(), close: vi.fn(), models: vi.fn(), login: vi.fn(), model: vi.fn(), route: 'fixture-network' }));
vi.mock('./workerLaunch', async original => ({ ...await original<typeof import('./workerLaunch')>(), checkWorkBuddyLogin: mock.login }));
vi.mock('@tencent-ai/agent-sdk', () => ({ unstable_v2_authenticate: mock.authenticate, unstable_v2_logout: mock.logout, unstable_v2_createSession: mock.createSession }));
vi.mock('../nativeAccountNetwork', () => ({ buildNativeAccountEnv: (_provider: string, env: NodeJS.ProcessEnv) => env,
  nativeAccountNetworkKey: () => mock.route }));
import { loginOfficialCodeBuddy, logoutOfficialCodeBuddy, readOfficialCodeBuddyModels, checkOfficialCodeBuddyLogin, getOfficialCodeBuddyModelInventorySnapshot, workBuddyLoginLabel } from './officialSdk';
const entry = { hostExe: process.execPath, runtimeScript: '/official/cli/bin/codebuddy', installDir: '/official/cli' };
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); vi.useRealTimers(); mock.route = 'fixture-network'; });
describe('official CodeBuddy SDK boundary', () => {
  it('opens the official auth URL and discards the credentials returned by the SDK', async () => {
    vi.stubEnv('CODEBUDDY_AUTH_TOKEN', 'inherited-secret');
    vi.stubEnv('WORKBUDDY_CONFIG_DIR', 'private-desktop');
    mock.authenticate.mockImplementation(async options => {
      expect(options).toMatchObject({ environment: 'internal', methodId: 'internal', pathToCodebuddyCode: entry.runtimeScript, executable: entry.hostExe });
      expect(options.env.CODEBUDDY_AUTH_TOKEN).toBe('');
      expect(options.env.WORKBUDDY_CONFIG_DIR).toBe('');
      expect(options.env.NODE_USE_SYSTEM_CA).toBe('1');
      await options.onAuthUrl({ authUrl: 'https://copilot.tencent.com/login?state=fixture' });
      return { userinfo: { userId: 'private-id', token: 'private-token' } };
    });
    const open = vi.fn(async () => undefined);
    expect(await loginOfficialCodeBuddy(entry, open)).toBeUndefined();
    expect(open).toHaveBeenCalledWith('https://copilot.tencent.com/login?state=fixture');
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
    mock.authenticate.mockResolvedValueOnce({ userinfo: { userId: 'private-id', userName: 'private-id',
      token: 'private-token', userNickname: 'private-token' } });
    await loginOfficialCodeBuddy(entry, open);
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
  });
  it('retains only a recent nickname or username without extending its lifetime or starting a second worker', async () => {
    vi.useFakeTimers();
    const signIn = () => loginOfficialCodeBuddy(entry, async () => undefined);
    mock.authenticate.mockResolvedValueOnce({ userinfo: { userNickname: '星海', userName: 'River', token: 'secret' } });
    await signIn();
    expect(workBuddyLoginLabel(entry)).toBe('星海');
    await vi.advanceTimersByTimeAsync(290_000);
    expect(workBuddyLoginLabel(entry)).toBe('星海');
    await vi.advanceTimersByTimeAsync(10_001);
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
    mock.authenticate.mockResolvedValueOnce({ userinfo: { userName: 'River' } });
    await signIn();
    expect(workBuddyLoginLabel(entry)).toBe('River');
    expect(mock.createSession).not.toHaveBeenCalled();
    expect(mock.login).not.toHaveBeenCalled();
    mock.authenticate.mockRejectedValueOnce(new Error('cancelled'));
    await expect(signIn()).rejects.toThrow('cancelled');
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
  });
  it('drops the label on client, route or login changes and does not restore it on switching back', async () => {
    const signIn = async () => {
      mock.authenticate.mockResolvedValueOnce({ userinfo: { userNickname: '星海' } });
      await loginOfficialCodeBuddy(entry, async () => undefined);
      expect(workBuddyLoginLabel(entry)).toBe('星海');
    };
    await signIn();
    expect(workBuddyLoginLabel({ ...entry, runtimeScript: '/another/cli' })).toBeUndefined();
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
    await signIn();
    mock.route = 'another-route';
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
    mock.route = 'fixture-network';
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
    await signIn();
    mock.login.mockResolvedValueOnce({ loggedIn: false, checkState: 'needs-login' });
    await checkOfficialCodeBuddyLogin(entry);
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
    await signIn();
    await logoutOfficialCodeBuddy(entry);
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
  });
  it('ignores late sign-in and signed-out status results from a previous account', async () => {
    let finish!: () => void;
    mock.authenticate.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ userinfo: { userNickname: '旧账号' } });
    }));
    const staleSignIn = loginOfficialCodeBuddy(entry, async () => undefined);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await logoutOfficialCodeBuddy(entry);
    finish(); await staleSignIn;
    expect(workBuddyLoginLabel(entry)).toBeUndefined();
    mock.login.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ loggedIn: false, checkState: 'needs-login' });
    }));
    const staleStatus = checkOfficialCodeBuddyLogin(entry);
    mock.authenticate.mockResolvedValueOnce({ userinfo: { userNickname: '新账号' } });
    await loginOfficialCodeBuddy(entry, async () => undefined);
    finish(); await staleStatus;
    expect(workBuddyLoginLabel(entry)).toBe('新账号');
    await logoutOfficialCodeBuddy(entry);
  });
  it('signs out via the same SDK runtime and prevents a stale login probe from restoring the catalog', async () => {
    const isolated = { ...entry, installDir: '/logout' };
    vi.stubEnv('CODEBUDDY_AUTH_TOKEN', 'inherited-secret');
    mock.models.mockResolvedValue([{ id: 'old-model' }]);
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, close: mock.close });
    await readOfficialCodeBuddyModels(isolated);
    expect(getOfficialCodeBuddyModelInventorySnapshot(isolated)).toBeDefined();
    let resume!: () => void;
    mock.login.mockImplementationOnce(() => new Promise(resolve => {
      resume = () => resolve({ installed: true, loggedIn: true, checkState: 'ready' });
    }));
    const stale = checkOfficialCodeBuddyLogin(isolated);
    await logoutOfficialCodeBuddy(isolated);
    expect(mock.logout).toHaveBeenCalledOnce();
    expect(mock.logout.mock.calls[0][0]).toMatchObject({ environment: 'internal',
      pathToCodebuddyCode: entry.runtimeScript, executable: entry.hostExe, env: { CODEBUDDY_AUTH_TOKEN: '' } });
    resume(); await stale;
    expect(mock.createSession).toHaveBeenCalledOnce();
    expect(getOfficialCodeBuddyModelInventorySnapshot(isolated)).toBeUndefined();
  });
  it('reads public model metadata without sending a prompt, shares concurrent reads, and closes the session', async () => {
    mock.models.mockResolvedValue([{ id: 'image-account-model', tags: ['text-to-image'] }]);
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, close: mock.close });
    const results = await Promise.all([readOfficialCodeBuddyModels(entry), readOfficialCodeBuddyModels(entry)]);
    expect(results[0]).toEqual(results[1]);
    expect(mock.createSession).toHaveBeenCalledTimes(1);
    expect(mock.createSession.mock.calls[0][0]).toMatchObject({ tools: [], persistSession: false, settingSources: [] });
    expect(mock.createSession.mock.calls[0][0].requestTimeoutMs).toBeUndefined();
    expect(mock.models).toHaveBeenCalledTimes(1); expect(mock.close).toHaveBeenCalledTimes(1);
  });
  it('closes failed metadata sessions and permits a fresh retry', async () => {
    const failedEntry = { ...entry, installDir: '/failed' };
    mock.models.mockRejectedValueOnce(new Error('network failed')).mockResolvedValueOnce([]);
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, close: mock.close });
    await expect(readOfficialCodeBuddyModels(failedEntry)).rejects.toThrow('network failed');
    expect(await readOfficialCodeBuddyModels(failedEntry)).toEqual([]);
    expect(mock.close).toHaveBeenCalledTimes(2);
  });
  it('replaces the ACP startup models with the public account catalog and refreshes on demand', async () => {
    mock.login.mockResolvedValue({ installed: true, loggedIn: true, checkState: 'ready', message: '', models: ['bundled-model'] });
    mock.models.mockResolvedValueOnce([{ id: 'current-model', name: 'Current', descriptionZh: '账号模型' }, { id: 'disabled-model', disabled: true }, null])
      .mockResolvedValueOnce([{ id: 'new-model', name: 'New' }]);
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, close: mock.close });
    const first = await checkOfficialCodeBuddyLogin(entry);
    expect(first.models).toEqual(['auto', 'current-model']);
    expect(first.reasoningEfforts).toEqual([]);
    expect(first.modelOptions?.[1].reasoningEfforts).toEqual([]);
    expect(first.modelOptions?.[1].description).toBe('账号模型');
    expect((await checkOfficialCodeBuddyLogin(entry)).models).toEqual(['auto', 'new-model']);
    expect(mock.models).toHaveBeenCalledTimes(2);
  });
  it('keeps an authenticated session usable if catalog refresh fails', async () => {
    mock.login.mockResolvedValue({ installed: true, loggedIn: true, checkState: 'ready', message: '', models: ['auto', 'session-model'] });
    mock.models.mockRejectedValue(new Error('catalog network timeout'));
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, close: mock.close });
    const result = await checkOfficialCodeBuddyLogin(entry);
    expect(result).toMatchObject({ loggedIn: true, checkState: 'ready', models: ['auto', 'session-model'] });
    expect(result.modelWarning).toContain('登录仍有效');
  });
  it('does not present unauthenticated SDK metadata as account availability', async () => {
    mock.login.mockResolvedValue({ installed: true, loggedIn: false, checkState: 'needs-login', message: 'Login required' });
    expect((await checkOfficialCodeBuddyLogin(entry)).loggedIn).toBe(false);
    expect(mock.createSession).not.toHaveBeenCalled();
  });
  it('shares complete capability/default metadata from the account probe without a second worker', async () => {
    const isolated = { ...entry, installDir: '/complete-inventory' };
    mock.login.mockResolvedValue({ installed: true, loggedIn: true, checkState: 'ready' });
    const models = [{ id: 'current-model', reasoning: { supportedEfforts: ['low', 'high'], defaultEffort: 'high' } }];
    let catalogCompleted = false;
    mock.models.mockImplementation(async () => { catalogCompleted = true; return models; });
    mock.model.mockImplementation(() => { expect(catalogCompleted).toBe(true); return 'current-model'; });
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, getModel: mock.model, close: mock.close });
    expect(getOfficialCodeBuddyModelInventorySnapshot(isolated)).toBeUndefined();
    const status = await checkOfficialCodeBuddyLogin(isolated);
    expect(status.reasoningEfforts).toEqual(['low', 'high']);
    expect(status.modelOptions?.[1].reasoningEfforts).toEqual(['low', 'high']);
    expect(await getOfficialCodeBuddyModelInventorySnapshot(isolated)).toEqual({ models, defaultModelId: 'current-model' });
    expect(await readOfficialCodeBuddyModels(isolated)).toEqual(models);
    expect(mock.models).toHaveBeenCalledOnce(); expect(mock.model).toHaveBeenCalledOnce();
    expect(mock.createSession).toHaveBeenCalledOnce(); expect(mock.close).toHaveBeenCalledOnce();
  });
  it('preserves fixed TTL and force refresh while read-only snapshots never extend it', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-13T00:00:00Z'));
    const isolated = { ...entry, installDir: '/ttl-inventory' };
    mock.models.mockResolvedValue([{ id: 'catalog' }]); mock.model.mockReturnValue('catalog');
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, getModel: mock.model, close: mock.close });
    await readOfficialCodeBuddyModels(isolated);
    await vi.advanceTimersByTimeAsync(20_000);
    await readOfficialCodeBuddyModels(isolated);
    await getOfficialCodeBuddyModelInventorySnapshot(isolated);
    expect(mock.createSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_001);
    await getOfficialCodeBuddyModelInventorySnapshot(isolated);
    expect(mock.createSession).toHaveBeenCalledTimes(1);
    await readOfficialCodeBuddyModels(isolated);
    expect(mock.createSession).toHaveBeenCalledTimes(2);
    await readOfficialCodeBuddyModels(isolated, true);
    expect(mock.createSession).toHaveBeenCalledTimes(3);
  });
  it('invalidates snapshots for route changes and successful login without leaking older pending failures', async () => {
    const isolated = { ...entry, installDir: '/route-inventory' };
    let rejectOld!: (error: Error) => void;
    mock.models.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }))
      .mockResolvedValue([{ id: 'new-route-model' }]);
    mock.model.mockReturnValue('new-route-model');
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, getModel: mock.model, close: mock.close });
    const old = readOfficialCodeBuddyModels(isolated);
    const oldRejected = expect(old).rejects.toThrow('old route failed');
    await vi.waitFor(() => expect(rejectOld).toBeTypeOf('function'));
    mock.route = 'new-route'; expect(getOfficialCodeBuddyModelInventorySnapshot(isolated)).toBeUndefined();
    await readOfficialCodeBuddyModels(isolated);
    rejectOld(new Error('old route failed')); await oldRejected;
    expect((await getOfficialCodeBuddyModelInventorySnapshot(isolated))?.defaultModelId).toBe('new-route-model');
    mock.authenticate.mockResolvedValue(undefined);
    await loginOfficialCodeBuddy(isolated, async () => undefined);
    expect(getOfficialCodeBuddyModelInventorySnapshot(isolated)).toBeUndefined();
    await readOfficialCodeBuddyModels(isolated);
    expect(mock.createSession).toHaveBeenCalledTimes(3);
  });
  it('keeps the legacy catalog available when default-model metadata is absent', async () => {
    const isolated = { ...entry, installDir: '/unknown-default' };
    mock.models.mockResolvedValue([{ id: 'known-model' }]); mock.model.mockReturnValue(undefined);
    mock.createSession.mockReturnValue({ getAvailableModelsRaw: mock.models, getModel: mock.model, close: mock.close });
    expect(await readOfficialCodeBuddyModels(isolated)).toEqual([{ id: 'known-model' }]);
    expect(await getOfficialCodeBuddyModelInventorySnapshot(isolated)).toEqual({ models: [{ id: 'known-model' }] });
    expect(mock.createSession).toHaveBeenCalledOnce();
  });
});
