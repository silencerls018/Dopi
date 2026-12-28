import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Daemon } from '@qoder-ai/qoder-agent-sdk';
import { usesQoderWorker } from './sdkSession';
import * as sessions from './sdkSession';
import { queryQoderCatalog } from './accountCatalog';

const entry = { hostExe: 'C:/用户 目录/qodercli.exe', installDir: 'C:/用户 目录' };
const model = { value: 'from-account', displayName: 'Name', description: '', isEnabled: true };
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Qoder account verification on the daemon protocol', () => {
  it('chooses the production protocol before the first query, including the last worker-compatible release', () => {
    for (const version of ['1.0.99', '1.1.71', '1.1.80']) expect(usesQoderWorker(version)).toBe(true);
    for (const version of ['1.1.81', '1.2.0-beta.1', '1.2.6', '2.0.0']) expect(usesQoderWorker(version)).toBe(false);
  });
  it('only calls account-level operations, requests the live catalog and stops its own daemon', async () => {
    const daemon = { accountInfo: vi.fn(async () => ({ userId: 'internal' })),
      getModels: vi.fn(async () => [model, { ...model, value: 'off', isEnabled: false }]), stop: vi.fn(async () => {}) };
    vi.spyOn(sessions, 'startQoderDaemon').mockResolvedValue(daemon as unknown as Daemon);
    const result = await queryQoderCatalog(entry, {}, new AbortController());
    expect(result).toMatchObject({ loggedIn: true, models: [model], message: '' });
    expect(daemon.getModels).toHaveBeenCalledExactlyOnceWith({ fetchStrategy: 'live' });
    expect(daemon.stop).toHaveBeenCalledOnce();
  });
  it('handles the signed-out error returned by a fresh CLI profile even when its message is generic', async () => {
    const daemon = { accountInfo: vi.fn().mockRejectedValue(Object.assign(new Error('private'), { code: 'AUTH_REQUIRED' })),
      getModels: vi.fn(), stop: vi.fn(async () => {}) };
    vi.spyOn(sessions, 'startQoderDaemon').mockResolvedValue(daemon as unknown as Daemon);
    const result = await queryQoderCatalog(entry, {}, new AbortController());
    expect(result).toMatchObject({ loggedIn: false, models: [], message: expect.stringContaining('尚未登录') });
    expect(daemon.getModels).not.toHaveBeenCalled();
    expect(daemon.stop).toHaveBeenCalledOnce();
  });
  it('stops a stalled catalog read while preserving only authenticated identity', async () => {
    vi.useFakeTimers();
    const daemon = { accountInfo: vi.fn(async () => ({ name: 'Test' })), getModels: vi.fn(() => new Promise(() => {})),
      stop: vi.fn(async () => {}) };
    vi.spyOn(sessions, 'startQoderDaemon').mockResolvedValue(daemon as unknown as Daemon);
    const result = queryQoderCatalog(entry, {}, new AbortController());
    await vi.advanceTimersByTimeAsync(30001);
    expect(await result).toMatchObject({ loggedIn: true, message: expect.stringContaining('读取模型失败'), models: [] });
    expect(daemon.stop).toHaveBeenCalledOnce();
  });
});
