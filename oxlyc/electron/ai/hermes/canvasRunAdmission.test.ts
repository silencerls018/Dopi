import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HermesClient } from './client';

vi.mock('./projectBoardBinding', () => ({ persistProjectBoardBinding: vi.fn() }));
vi.mock('node:timers/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:timers/promises')>();
  return { ...actual, setTimeout: vi.fn(actual.setTimeout) };
});

const base = 'http://127.0.0.1:8621/p/';
const profile = 'canvas-b3fd8f3d976225a4667e';
const request = { input: '按当前造型写提示词', sessionId: 'session', sessionKey: 'workbench-key' };
const rejected = { error: { code: 'profile_mismatch', message: 'profile_mismatch', type: 'invalid_request_error', param: null } };
const response = (data: unknown, status: number) => new Response(JSON.stringify(data), { status });
const client = (fn: typeof fetch, name = profile) => new HermesClient({ baseUrl: base + name, apiKey: 'fixture', fetchImpl: fn });
afterEach(() => vi.mocked(delay).mockReset());

describe('first run on a newly provisioned Hermes canvas profile', () => {
  it('retries precise unadmitted responses and returns the sole accepted run using the same body, route and idempotency key', async () => {
    vi.mocked(delay).mockResolvedValue(undefined);
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(rejected, 409))
      .mockResolvedValueOnce(response(rejected, 409))
      .mockResolvedValueOnce(response({ run_id: 'run_a', status: 'running' }, 202));
    await expect(client(fetchImpl).startRun(request)).resolves.toEqual({ runId: 'run_a', status: 'running' });
    const calls = fetchImpl.mock.calls.map(([url, init]) => [url, init?.body, new Headers(init?.headers).get('Idempotency-Key')]);
    expect(calls).toHaveLength(3);
    expect(calls[0][0]).toBe(base + profile + '/v1/runs');
    expect(calls[0][2]).toBeTruthy();
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[2]).toEqual(calls[0]);
  });

  it('cancels the real interruptible wait before sending another request', async () => {
    const abort = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => response(rejected, 409));
    const pending = client(fetchImpl).startRun(request, abort.signal);
    await vi.waitFor(() => expect(delay).toHaveBeenCalledTimes(1));
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('bounds retries if the gateway never serves the canvas', async () => {
    vi.mocked(delay).mockResolvedValue(undefined);
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => response(rejected, 409));
    await expect(client(fetchImpl).startRun(request)).rejects.toMatchObject({ code: 'http', status: 409, message: expect.stringContaining('助手配置') });
    expect(fetchImpl).toHaveBeenCalledTimes(8);
    expect(vi.mocked(delay).mock.calls.reduce((total, [ms]) => total + (ms ?? 0), 0)).toBeLessThanOrEqual(40_000);
  });

  it.each([
    [profile, 401, rejected],
    [profile, 409, { error: { code: 'session_busy', message: 'profile_mismatch' } }],
    [profile, 409, { error: { message: 'profile_mismatch' } }],
    [profile, 409, { ...rejected, run_id: 'run_exists' }],
    [profile, 409, { error: { ...rejected.error, run_id: 'run_exists' } }],
    ['production-designer', 409, rejected],
  ] as const)('preserves other errors without retrying (%s, %i, %j)', async (name, status, body) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(response(body, status));
    await expect(client(fetchImpl, name).startRun(request)).rejects.toMatchObject({ status });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(delay).not.toHaveBeenCalled();
  });

  it('does not resubmit on an ambiguous failure or while retrieving an existing run', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('socket closed')).mockResolvedValueOnce(response(rejected, 409));
    const gateway = client(fetchImpl);
    await expect(gateway.startRun(request)).rejects.toMatchObject({ code: 'network' });
    await expect(gateway.getRun('run_a')).rejects.toMatchObject({ status: 409 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(delay).not.toHaveBeenCalled();
  });
});
