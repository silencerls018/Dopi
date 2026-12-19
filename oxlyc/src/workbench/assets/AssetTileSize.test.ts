import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

it('shares the existing persisted tile size and ignores invalid values', async () => {
  const setItem = vi.fn()
  vi.stubGlobal('window', { localStorage: { getItem: () => '224', setItem } })
  const { useAssetTileSize, setAssetTileSize } = await import('./useAssetTileSize')
  expect(useAssetTileSize.getState()).toBe(224)
  const listener = vi.fn()
  const unsubscribe = useAssetTileSize.subscribe(listener)
  for (const value of [NaN, 32, 325, Infinity, 320]) setAssetTileSize(value)
  expect(listener).toHaveBeenCalledExactlyOnceWith(320, 224)
  expect(setItem).toHaveBeenCalledExactlyOnceWith('oxlyc.assetBrowser.tileSize', '320')
  unsubscribe()
})

it('still works when storage access is denied', async () => {
  vi.stubGlobal('window', { get localStorage() { throw new Error('unavailable') } })
  const { useAssetTileSize, setAssetTileSize } = await import('./useAssetTileSize')
  expect(useAssetTileSize.getState()).toBe(160)
  setAssetTileSize(72)
  expect(useAssetTileSize.getState()).toBe(72)
})
