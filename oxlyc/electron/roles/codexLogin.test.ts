import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ login: 'Logged in using ChatGPT', bridgeReady: true, root: 0, compatibility: true }));
vi.mock('../settings/nativeTextCompatibility', () => ({ assertNativeTextCompatibility: () => {
  if (!state.compatibility) throw new Error('Hermes 账号兼容接入未开启');
} }));
const execute = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: execute }));
vi.mock('../catalog/codexCli', () => ({
  discoverCodexBin: async () => 'codex.exe', buildCodexSpawnEnv: () => ({}),
  buildCodexSpawnInvocation: (command: string, args: string[]) => ({ command, args }),
}));
vi.mock('../ai/hermes/runtimeManager', () => ({ resolveManagedHermesLaunch: () => ({ command: 'python.exe', args: [], pythonPathEntry: '/managed/hermes' }) }));
vi.mock('../ai/hermes/hermesHome', () => ({ hermesRoot: () => `/test-${state.root}` }));
vi.mock('../ai/hermes/runtimeNetwork', () => ({ prepareHermesNetworkEnvironment: async (_python: string, env: unknown) => env }));
import { checkCodexLogin, connectCodexLogin, startCodexSignIn } from './codexLogin';

beforeEach(() => {
  state.root++;
  state.login = 'Logged in using ChatGPT';
  state.bridgeReady = true;
  state.compatibility = true;
  execute.mockReset().mockImplementation((command, _args, _options, callback) => {
    if (command === 'codex.exe') callback(null, '', state.login);
    else callback(state.bridgeReady ? null : new Error('failure'), state.bridgeReady ? 'OXLYC_CODEX_CONNECTED' : '', 'private provider diagnostic');
  });
});

describe('Codex subscription connection', () => {
  it('distinguishes a confirmed signed-out CLI from a failed status check', async () => {
    execute.mockImplementationOnce((_bin, _args, _options, callback) => callback(new Error('exit 1'), '', 'Not logged in\n'));
    expect((await checkCodexLogin()).error).toContain('尚未登录');
    execute.mockImplementationOnce((_bin, _args, _options, callback) => callback(new Error('timeout'), '', ''));
    expect((await checkCodexLogin()).error).not.toContain('尚未登录');
  });
  it('does not connect Hermes if compatibility is disabled while the native login check is pending', async () => {
    let finish!: () => void;
    execute.mockImplementation((_command, _args, _options, callback) => { finish = () => callback(null, '', 'Logged in using ChatGPT'); });
    const connecting = connectCodexLogin();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    state.compatibility = false;
    finish();
    await expect(connecting).rejects.toThrow('兼容接入未开启');
    expect(execute.mock.calls.every(call => call[0] === 'codex.exe')).toBe(true);
  });
  it('disables Hermes token bridging even after it was connected, while native sign-in remains available', async () => {
    await connectCodexLogin();
    state.compatibility = false;
    execute.mockClear();
    await expect(connectCodexLogin()).rejects.toThrow('兼容接入未开启');
    expect(execute).not.toHaveBeenCalled();
    await expect(startCodexSignIn()).resolves.toEqual({ ok: true, accountType: 'chatgpt' });
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('does not launch another sign-in flow for an existing ChatGPT login', async () => {
    await expect(startCodexSignIn()).resolves.toEqual({ ok: true, accountType: 'chatgpt' });
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('shares an explicit official login flow and checks its public status after completion', async () => {
    state.login = 'Not logged in';
    execute.mockImplementation((_command, args, _options, callback) => {
      if (args.length === 1) { state.login = 'Logged in using ChatGPT'; callback(null, 'private token output', ''); }
      else callback(null, '', state.login);
    });
    const results = await Promise.all([startCodexSignIn(), startCodexSignIn()]);
    expect(results).toEqual([{ ok: true, accountType: 'chatgpt' }, { ok: true, accountType: 'chatgpt' }]);
    expect(execute.mock.calls.filter(call => call[1].length === 1)).toHaveLength(1);
    expect(execute).toHaveBeenCalledWith('codex.exe', ['login'], expect.objectContaining({ windowsHide: true, timeout: 180000 }), expect.any(Function));
    expect(JSON.stringify(results)).not.toContain('private');
  });
  it('reports a failed sign-in without returning CLI output or invoking a model', async () => {
    state.login = 'Not logged in';
    execute.mockImplementation((_command, args, _options, callback) => callback(args.length === 1 ? new Error('private token error') : null, '', state.login));
    const result = await startCodexSignIn();
    expect(result.ok).toBe(false);
    expect(result.error).toContain('登录未完成');
    expect(JSON.stringify(result)).not.toContain('private');
    expect(execute.mock.calls.every(call => call[1][0] === 'login')).toBe(true);
  });
  it('checks CLI login without calling a model or exposing diagnostics', async () => {
    await expect(checkCodexLogin()).resolves.toEqual({ ok: true, accountType: 'chatgpt' });
    expect(execute).toHaveBeenCalledWith('codex.exe', ['login', 'status'], expect.objectContaining({ windowsHide: true, timeout: 15000 }), expect.any(Function));
  });
  it('rejects API-key mode for a subscription connection', async () => {
    state.login = 'Logged in using an API key';
    await expect(connectCodexLogin()).rejects.toThrow('ChatGPT');
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('lets native Hermes connect the account once and reports failed connections', async () => {
    state.bridgeReady = false;
    await expect(connectCodexLogin()).rejects.toThrow('无法把 Codex 登录连接到 Hermes');
    state.bridgeReady = true;
    await expect(connectCodexLogin()).resolves.toBeUndefined();
    const count = execute.mock.calls.length;
    await connectCodexLogin();
    expect(execute).toHaveBeenCalledTimes(count);
    const [, args, options] = execute.mock.calls.find(call => call[0] === 'python.exe')!;
    expect(args[0]).toBe('-c');
    expect(args[1]).toContain('_recover_codex_tokens_from_cli');
    expect(options.env.HERMES_HOME).toBe(`/test-${state.root}`);
    expect(options.windowsHide).toBe(true);
  });
});
