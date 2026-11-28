import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SharedRead } from './sharedRead';

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const deferred = () => { let resolve!: (value: unknown) => void; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

describe('per-gateway shared reads', () => {
  it('retains a late read after one caller times out and returns independent results', async () => {
    const read = new SharedRead(), response = deferred(), send = vi.fn(() => response.promise);
    const first = read.run('model.options', { profile: 'a', refresh: true }, 1000, send).catch(error => error);
    await vi.advanceTimersByTimeAsync(1001);
    expect((await first).message).toContain('existing read is still pending');
    const second = read.run('model.options', { refresh: true, profile: 'a' }, 30_000, send);
    const third = read.run('model.options', { profile: 'a', refresh: true }, 30_000, send);
    expect(send).toHaveBeenCalledExactlyOnceWith(90_000);
    response.resolve({ providers: ['a'] });
    const a = await second as { providers: string[] }, b = await third;
    a.providers.push('caller annotation');
    expect(b).toEqual({ providers: ['a'] });
  });
  it('keeps projects, profiles, and distinct history queries isolated and never caches completed history', async () => {
    const a = new SharedRead(), b = new SharedRead(), response = deferred(), send = vi.fn(() => response.promise);
    const pending = [a.run('session.list', { profile: 'a', title: 'one' }, 30_000, send),
      a.run('session.list', { profile: 'b', title: 'one' }, 30_000, send),
      a.run('session.list', { profile: 'a', title: 'two' }, 30_000, send),
      b.run('session.list', { profile: 'a', title: 'one' }, 30_000, send)];
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(4);
    response.resolve([]); await Promise.all(pending);
    await a.run('session.list', { profile: 'a', title: 'one' }, 30_000, send);
    expect(send).toHaveBeenCalledTimes(5);
  });
  it('backs off after a transport failure, without retrying automatically', async () => {
    const read = new SharedRead(), send = vi.fn().mockRejectedValueOnce(new Error('request timed out')).mockResolvedValue([]);
    await expect(read.run('session.list', {}, 30_000, send)).rejects.toThrow('request timed out');
    await expect(read.run('session.list', {}, 30_000, send)).rejects.toThrow('request timed out');
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15_001);
    expect(send).toHaveBeenCalledTimes(1);
    await expect(read.run('session.list', {}, 30_000, send)).resolves.toEqual([]);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
