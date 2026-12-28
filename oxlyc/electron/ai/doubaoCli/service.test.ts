import { beforeEach, expect, it, vi } from 'vitest';
import { listDoubaoCliModels, probeDoubaoCli } from './service';

const { find, execute } = vi.hoisted(() => ({ find: vi.fn(), execute: vi.fn() }));
vi.mock('../nativeAccountNetwork', () => ({
  buildNativeAccountEnv: (provider: string) => ({ TEST_PROVIDER: provider }),
}));
vi.mock('./discovery', () => ({ discoverDoubaoCli: find }));
vi.mock('node:child_process', () => ({ execFile: execute }));

beforeEach(() => {
  execute.mockReset();
  find.mockReset().mockReturnValue('/app/doubao');
});
function respond(code: number, stdout: string, stderr = '') {
  execute.mockImplementationOnce((_executable, _args, _options, done) => {
    done(code ? { code } : null, stdout, stderr);
    return {};
  });
}

it('distinguishes a missing installation, signed-out account, and failed online verification', async () => {
  find.mockReturnValueOnce(null);
  expect(await probeDoubaoCli()).toMatchObject({ installed: false, authenticated: false });
  expect(execute).not.toHaveBeenCalled();
  respond(4, '', 'login_required: 当前未登录，请运行 doubao login 登录');
  const signedOut = await probeDoubaoCli();
  expect(signedOut).toMatchObject({ installed: true, authenticated: false });
  expect(signedOut.message).toContain('扫码');
  expect(signedOut.message).toContain('尚未登录');
  respond(1, '', 'auth_unavailable: verification failed');
  const network = await probeDoubaoCli();
  expect(network.authenticated).toBe(false);
  expect(network.message).toContain('网络');
  respond(0, '检测到保存的会话，但尚未进行在线验证；当前无法确认登录状态。');
  expect((await probeDoubaoCli()).authenticated).toBe(false);
  respond(0, 'AUTH_UNAVAILABLE: verification failed');
  expect((await probeDoubaoCli()).authenticated).toBe(false);
  respond(0, '登录状态已失效');
  expect((await probeDoubaoCli()).message).toContain('扫码');
});

it('verifies the account without returning its identifiers', async () => {
  respond(0, '登录成功，账号已通过验证\n用户 ID： 1234567890\n设备 ID： other');
  const result = await probeDoubaoCli();
  expect(result.authenticated).toBe(true);
  expect(JSON.stringify(result)).not.toContain('1234567890');
  expect(execute.mock.calls[0][1]).toEqual(['auth', 'status', '--verify']);
  expect(execute.mock.calls[0][2].env).toEqual({ TEST_PROVIDER: 'doubaocli' });
});

it('extracts the account-specific model inventory and rejects malformed and signed-out responses', async () => {
  respond(0, JSON.stringify({ type: 'result', is_error: false, result: { type: 'model_list', models: [
    { id: 'one', name: 'One', is_default: true, efforts: ['medium', 'high'], default_effort: 'high' },
    { id: '' },
  ] } }));
  expect(await listDoubaoCliModels()).toEqual([
    { id: 'one', name: 'One', isDefault: true, efforts: ['medium', 'high'], defaultEffort: 'high' },
  ]);
  expect(execute.mock.calls[0][1]).toEqual(['model', 'list', '--json']);
  expect(execute.mock.calls[0][2].env).toEqual({ TEST_PROVIDER: 'doubaocli' });
  respond(0, '[]');
  await expect(listDoubaoCliModels()).rejects.toThrow('无法识别');
  respond(0, JSON.stringify({ is_error: true, error: 'login_required' }));
  await expect(listDoubaoCliModels()).rejects.toThrow('扫码登录');
  respond(4, '', 'login_required');
  await expect(listDoubaoCliModels()).rejects.toThrow('扫码登录');
});

it('passes the caller signal and propagates cancellation', async () => {
  const ctrl = new AbortController();
  ctrl.abort(new Error('account probe cancelled'));
  respond(1, '');
  await expect(probeDoubaoCli({ signal: ctrl.signal })).rejects.toThrow('account probe cancelled');
  expect(execute.mock.calls[0][2]).toMatchObject({ signal: ctrl.signal, windowsHide: true });
});
