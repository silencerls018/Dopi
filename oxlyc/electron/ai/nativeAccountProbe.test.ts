import { expect, it, vi } from 'vitest';
import { NativeAccountProbe } from './nativeAccountProbe';

it('does not launch a queued probe if the account already changed', async () => {
  const cache = new NativeAccountProbe<string>(() => true);
  const read = vi.fn(async () => 'old');
  const pending = cache.read('same-client', read, read);
  cache.invalidate();
  await expect(pending).rejects.toThrow('账号状态已变化');
  expect(read).not.toHaveBeenCalled();
});

it('detaches a pending probe on account change and rejects its late result without replacing the new snapshot', async () => {
  const cache = new NativeAccountProbe<string>(() => true);
  let release!: (value: string) => void;
  const read = vi.fn(async () => 'new').mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const previous = cache.read('same-client', read, read);
  await Promise.resolve();
  cache.invalidate();
  expect(await cache.read('same-client', read, read, false, true)).toBe('new');
  release('old');
  await expect(previous).rejects.toThrow('账号状态已变化');
  expect(await cache.read('same-client', read, read, false, true)).toBe('new');
  expect(read).toHaveBeenCalledTimes(2);
});

it('reuses visible metadata for settings, deduplicates reads, and explicitly refreshes', async () => {
  const cache = new NativeAccountProbe<{ loggedIn: boolean; models: string[] }>(value => value.loggedIn, 5);
  const read = vi.fn(async () => ({ loggedIn: true, models: ['first'] }));
  await Promise.all([cache.read('installed', read, read), cache.read('installed', read, read)]);
  expect(read).toHaveBeenCalledTimes(1);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(await cache.read('installed', read, read, false, true)).toMatchObject({ models: ['first'] });
  expect(read).toHaveBeenCalledTimes(1);
  read.mockResolvedValue({ loggedIn: true, models: ['updated'] });
  expect(await cache.read('installed', read, read, true)).toMatchObject({ models: ['updated'] });
  expect(read).toHaveBeenCalledTimes(2);
});
it('does not reuse metadata across installations or suppress login recovery after a failed probe', async () => {
  const cache = new NativeAccountProbe<{ loggedIn: boolean }>(value => value.loggedIn);
  const read = vi.fn(async () => ({ loggedIn: false }));
  await cache.read('first-install', read, read);
  read.mockResolvedValue({ loggedIn: true });
  expect((await cache.read('first-install', read, read)).loggedIn).toBe(true);
  await cache.read('second-install', read, read, false, true);
  expect(read).toHaveBeenCalledTimes(3);
});
