import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import type { HermesClient } from './client';
import { HERMES_GATEWAY_STILL_STARTING } from './canonicalGateway';
import { HermesRuntimeManager } from './runtimeManager';
import { hasHermesUpdateWork } from './runtimeUpdatePause';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./canonicalGateway', async importOriginal => ({
  ...await importOriginal<typeof import('./canonicalGateway')>(),
  CanonicalGateway: class {
    request = request;
    close() {}
    hasRunningProcess() { return false; }
  },
}));
vi.mock('./runtimeUpdatePause', () => ({ hasHermesUpdateWork: vi.fn(), pauseOwnedHermesForUpdate: vi.fn() }));
vi.mock('./existingGateway', () => ({ existingHermesGateway: () => ({ pid: 1234, baseUrl: 'http://127.0.0.1:8642/p/oxlyc' }) }));

const profile = 'canvas-00000000000000000000';
const home = path.resolve('test-hermes-home');
const python = path.resolve('test-python');
const timeout = new Error('request timed out after 15s: session.active_list');
const starting = Object.assign(new Error('gateway still starting'), { code: HERMES_GATEWAY_STILL_STARTING });

beforeEach(() => { vi.resetAllMocks(); });

function managerForAttachedGateway() {
  return new HermesRuntimeManager({
    env: { HERMES_HOME: home, OXLYC_HERMES_PYTHON: python }, exists: () => true,
    roleApiKeyResolver: () => 'same-profile-test-key', clientFactory: () => ({ probe: vi.fn() }) as unknown as HermesClient,
  });
}

it.each([
  { name: 'idle', error: timeout, fallback: false, refusal: undefined },
  { name: 'busy', error: timeout, fallback: true, refusal: /BOT 仍有运行中或排队/ },
  { name: 'unavailable', error: timeout, fallback: new Error('control socket unavailable'), refusal: /canvas-00000000000000000000.*暂缓切换/ },
  { name: 'starting, verified idle', error: starting, fallback: false, refusal: undefined },
  { name: 'starting, still working', error: starting, fallback: true, refusal: /BOT 仍有运行中或排队/ },
  { name: 'starting, unknown owner', error: starting, fallback: new Error('Gateway process changed'), refusal: /暂缓切换/ },
])('checks the attached gateway before switching ($name)', async ({ error, fallback, refusal }) => {
  const manager = managerForAttachedGateway();
  request.mockResolvedValueOnce({ status: 'reloaded' }).mockImplementationOnce(async () => {
    manager.assertPortableInvocationAllowed();
    throw error;
  });
  vi.mocked(hasHermesUpdateWork).mockImplementation(async () => {
    // The packaged launcher checks this on every bound Python invocation.
    manager.assertPortableInvocationAllowed();
    if (fallback instanceof Error) throw fallback;
    return fallback;
  });
  try {
    await manager.start();
    expect(await manager.reloadCanvasTools(profile)).toBe(true);
    if (refusal) {
      await expect(manager.prepareForUpdate()).rejects.toThrow(refusal);
      expect(() => manager.assertPortableInvocationAllowed()).not.toThrow();
    } else {
      await manager.prepareForUpdate();
      expect(() => manager.assertPortableInvocationAllowed()).toThrow('正在切换版本');
    }
    expect(request).toHaveBeenLastCalledWith('session.active_list', {}, 15_000);
    expect(hasHermesUpdateWork).toHaveBeenCalledExactlyOnceWith(python, home, profile, 1234,
      expect.objectContaining({ HERMES_HOME: home }));
  } finally { manager.cancelUpdatePreparation(); manager.stop(); }
});

it.each([
  { reply: { sessions: [] }, refusal: undefined },
  { reply: { sessions: [{ status: 'starting' }] }, refusal: /BOT 仍有运行中或排队/ },
  { reply: {}, refusal: /无法确认 BOT 是否空闲/ },
  { reply: new Error('permission_denied'), refusal: /permission_denied/ },
])('uses the session response without a fallback for $reply', async ({ reply, refusal }) => {
  const manager = managerForAttachedGateway();
  request.mockResolvedValueOnce({ status: 'reloaded' });
  if (reply instanceof Error) request.mockRejectedValueOnce(reply);
  else request.mockResolvedValueOnce(reply);
  try {
    await manager.start();
    await manager.reloadCanvasTools(profile);
    if (refusal) await expect(manager.prepareForUpdate()).rejects.toThrow(refusal);
    else await manager.prepareForUpdate();
    expect(hasHermesUpdateWork).not.toHaveBeenCalled();
  } finally { manager.cancelUpdatePreparation(); manager.stop(); }
});
