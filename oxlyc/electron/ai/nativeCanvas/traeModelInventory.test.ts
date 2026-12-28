import { describe, expect, it, vi } from 'vitest';
import { createTraeCanvasModelInventory, traeCanvasModels } from './traeModelInventory';
import { NativeCanvasProcessStopError } from './processStop';

describe('TRAE native model inventory', () => {
  it('keeps a cleanup failure distinct from a negative login result, and allows a fresh query', async () => {
    const error = new NativeCanvasProcessStopError();
    const readMetadata = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce({ models: [{ id: 'native' }], configArgs: [] });
    const inventory = createTraeCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture' }), readMetadata, networkKey: () => '' });
    await expect(inventory(true)).rejects.toBe(error);
    await expect(inventory(true)).resolves.toMatchObject({ installed: true, loggedIn: true, models: [{ id: 'native' }] });
  });
  it('reports the missing CLI separately from the SOLO desktop', async () => {
    const inventory = createTraeCanvasModelInventory({ resolveEntry: () => null });
    expect(await inventory(false)).toMatchObject({ installed: false, loggedIn: false, models: [], message: expect.stringContaining('SOLO') });
  });
  it('preserves actual supported levels and native default without inventing medium', () => {
    expect(traeCanvasModels({ configArgs: [], models: [
      { model: 'only-high', displayName: 'Only High', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'high' }], defaultReasoningEffort: 'high' },
      { model: 'unknown', displayName: 'Unknown', defaultReasoningEffort: 'medium' },
      { model: 'hidden', hidden: true },
    ] })).toEqual([
      { id: 'only-high', name: 'Only High', isDefault: true, reasoningEfforts: ['high'], defaultReasoningEffort: 'high' },
      { id: 'unknown', name: 'Unknown', isDefault: false },
    ]);
  });
  it('shares concurrent probes and invalidates by forced refresh or route without sliding TTL', async () => {
    let network = 'first';
    const readMetadata = vi.fn(async () => ({ configArgs: [], models: [{ model: 'native', displayName: 'Native' }] }));
    const inventory = createTraeCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture' }), readMetadata, networkKey: () => network });
    const [first, second] = await Promise.all([inventory(false), inventory(false)]);
    expect(first).toEqual(second); expect(readMetadata).toHaveBeenCalledOnce();
    first.models[0].name = 'changed'; expect((await inventory(false)).models[0].name).toBe('Native');
    await inventory(true); expect(readMetadata).toHaveBeenCalledTimes(2);
    network = 'second'; await inventory(false); expect(readMetadata).toHaveBeenCalledTimes(3);
  });
  it('keeps account verification separate from an empty catalog and retries the catalog immediately', async () => {
    const readMetadata = vi.fn().mockResolvedValueOnce({ models: [], configArgs: [] })
      .mockResolvedValueOnce({ models: [{ id: 'native' }], configArgs: [] });
    const inventory = createTraeCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture' }), readMetadata, networkKey: () => '' });
    expect(await inventory(false)).toMatchObject({ installed: true, loggedIn: true, models: [], message: expect.stringContaining('已登录') });
    expect(await inventory(false)).toMatchObject({ loggedIn: true, models: [{ id: 'native' }] });
  });
  it('does not cache authentication or permission failures as ready', async () => {
    const readMetadata = vi.fn(async () => { throw new Error('Authentication required'); });
    const inventory = createTraeCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture' }), readMetadata, networkKey: () => '' });
    expect(await inventory(false)).toMatchObject({ installed: true, loggedIn: false, models: [], message: expect.stringContaining('企业旗舰') });
    await inventory(false); expect(readMetadata).toHaveBeenCalledTimes(2);
  });
});
