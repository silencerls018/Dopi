import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProjectAssetListingCache } from './projectAssetListingCache';

afterEach(() => vi.useRealTimers());

describe('bounded pagination snapshots', () => {
  it('deduplicates concurrent scans and expires idle snapshots', async () => {
    vi.useFakeTimers();
    const cache = createProjectAssetListingCache<number>({ ttlMs: 100 });
    const load = vi.fn(async () => [1, 2]);
    await Promise.all([cache.read('p', '/p', false, load), cache.read('p', '/p', false, load)]);
    await cache.read('p', '/p', true, load);
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(101);
    await cache.read('p', '/p', true, load);
    expect(load).toHaveBeenCalledTimes(2);
    cache.clear();
  });
  it('evicts old projects at the record budget and does not reuse snapshots after relocation', async () => {
    const cache = createProjectAssetListingCache<number>({ maxRecords: 3 });
    const load = vi.fn(async () => [1, 2]);
    await cache.read('p', '/p', false, load);
    await cache.read('q', '/q', false, load);
    await cache.read('q', '/q', true, load);
    expect(load).toHaveBeenCalledTimes(2);
    await cache.read('p', '/p', true, load);
    await cache.read('p', '/moved', true, load);
    expect(load).toHaveBeenCalledTimes(4);
    cache.clear();
  });
  it('cannot repopulate an invalidated snapshot from an older in-flight scan', async () => {
    const cache = createProjectAssetListingCache<number>();
    let finish!: (value: number[]) => void;
    const old = cache.read('p', '/p', false, () => new Promise((resolve) => { finish = resolve; }));
    cache.invalidate('p');
    const fresh = vi.fn(async () => [2]);
    await cache.read('p', '/p', false, fresh);
    finish([1]);
    await old;
    expect(await cache.read('p', '/p', true, fresh)).toEqual([2]);
    expect(fresh).toHaveBeenCalledTimes(1);
    cache.clear();
  });
});
