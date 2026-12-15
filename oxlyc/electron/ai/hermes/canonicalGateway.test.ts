import { beforeEach, expect, it, vi } from 'vitest';
import { startGatewayDiscovery } from './canonicalGateway';

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('./portableRuntimeProcess', () => ({ execHermesPython: execute }));
const marker = 'HERMES_GATEWAY_STILL_STARTING';
const env = { HERMES_HOME: '/project' };
const read = (signal = new AbortController().signal) =>
  startGatewayDiscovery('/runtime/python', '/project/profiles/oxlyc', env, signal, 180_000);

beforeEach(() => { execute.mockReset(); });

it('gives discovery the manager startup budget and leaves time for Python startup and ticket minting', async () => {
  const response = { stdout: '{}', stderr: '' };
  const child = { pid: 123 };
  execute.mockReturnValue(Object.assign(Promise.resolve(response), { child }));
  const signal = new AbortController().signal;
  const discovery = read(signal);
  expect(discovery.child).toBe(child);
  await expect(discovery.result).resolves.toBe(response);
  expect(execute).toHaveBeenCalledWith('/runtime/python',
    ['-X', 'utf8', '-c', expect.any(String), '/project/profiles/oxlyc', '180000'],
    expect.objectContaining({ env, signal, timeout: 195_000 }));
});

it('reports the explicit starting deadline as a typed discovery failure', async () => {
  const cause = Object.assign(new Error('python exited'), { code: 75, stderr: `warning\r\n${marker}\r\n` });
  execute.mockRejectedValue(cause);
  await expect(read().result).rejects.toMatchObject({ code: marker, cause });
});

it.each([
  { code: 1, stderr: marker },
  { code: 75, stderr: 'gateway inaccessible' },
  { code: null, stderr: '', killed: true },
])('preserves a different process failure ($code, $stderr)', async (details) => {
  const cause = Object.assign(new Error(`failed to run script containing ${marker}`), details);
  execute.mockRejectedValue(cause);
  await expect(read().result).rejects.toBe(cause);
});

it('propagates cancellation even when the child was about to report starting', async () => {
  const controller = new AbortController();
  const cause = new Error('gateway stopped');
  execute.mockRejectedValue(Object.assign(new Error('python exited'), { code: 75, stderr: marker }));
  const discovery = read(controller.signal);
  controller.abort(cause);
  await expect(discovery.result).rejects.toBe(cause);
});
