import { describe, expect, it, vi } from 'vitest'
import { isCatalogVendorConnected, notifyModelOptionsRefresh, preloadModelOptions, readCachedModelOptions, subscribeModelOptions } from './modelCatalogCache'

vi.mock('../workbench/api/modelCatalogApi', () => ({
  listWorkbenchModelCatalogModels: vi.fn(async ({ kind }: { kind: string }) => [
    { modelKey: `fixture-${kind}`, labelZh: kind, vendorKey: 'fixture', kind, enabled: true },
  ]),
  listWorkbenchModelCatalogVendors: vi.fn(async () => [{ key: 'fixture', enabled: true, authType: 'none' }]),
  getWorkbenchModelCatalogHealth: vi.fn(async () => ({ issues: [], byKind: [] })),
}))

describe('isCatalogVendorConnected', () => {
  it('hides disabled and credentialed vendors that are not connected', () => {
    expect(isCatalogVendorConnected({ key: 'kie', enabled: true, authType: 'bearer', hasApiKey: false })).toBe(false)
    expect(isCatalogVendorConnected({ key: 'libtv-live', enabled: true, authType: 'bearer', hasApiKey: false })).toBe(false)
    expect(isCatalogVendorConnected({ key: 'kie', enabled: false, authType: 'bearer', hasApiKey: true })).toBe(false)
  })

  it('requires a connection marker for local-login and custom-credential providers', () => {
    expect(isCatalogVendorConnected({ key: 'dreamina', enabled: true, authType: 'none', hasApiKey: false })).toBe(false)
    expect(isCatalogVendorConnected({ key: 'dreamina', enabled: true, authType: 'none', hasApiKey: true })).toBe(true)
    expect(isCatalogVendorConnected({ key: 'volcengine-speech', enabled: true, authType: 'none', hasApiKey: false })).toBe(false)
  })

  it('keeps explicitly enabled, keyless local providers available', () => {
    expect(isCatalogVendorConnected({ key: 'comfyui-local', enabled: true, authType: 'none' })).toBe(true)
    expect(isCatalogVendorConnected({ key: 'codex-local', enabled: true, authType: 'none' })).toBe(true)
  })

  it.each(['codex-local', 'workbuddy-native-image'])('observes the latest account capability for %s', key => {
    const vendor = { key, enabled: true, authType: 'none' }
    expect(isCatalogVendorConnected({ ...vendor, meta: { nativeMedia: { available: false } } })).toBe(false)
    expect(isCatalogVendorConnected({ ...vendor, meta: { nativeMedia: { available: true } } })).toBe(true)
  })
})

it('keeps 3D model choices separate from the text catalog and its cache', async () => {
  notifyModelOptionsRefresh()
  await preloadModelOptions('text')
  expect(readCachedModelOptions('model3d')).toBeUndefined()
  await preloadModelOptions('model3d')
  expect(readCachedModelOptions('model3d')?.[0]?.value).toBe('fixture-model3d')
  expect(readCachedModelOptions('text')?.[0]?.value).toBe('fixture-text')
})

it('inactive node subscribers receive catalog load/refresh and share a stable cached snapshot', async () => {
  notifyModelOptionsRefresh()
  const listener = vi.fn()
  const unsubscribe = subscribeModelOptions(listener)
  try {
    expect(readCachedModelOptions('image')).toBeUndefined()
    await preloadModelOptions('image')
    const loaded = readCachedModelOptions('image')
    expect(loaded?.[0]?.value).toBe('fixture-image')
    expect(readCachedModelOptions('image')).toBe(loaded)
    expect(listener).toHaveBeenCalledTimes(1)
    await preloadModelOptions('image')
    expect(listener).toHaveBeenCalledTimes(1)
    notifyModelOptionsRefresh()
    expect(readCachedModelOptions('image')).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(2)
    await preloadModelOptions('image')
    expect(listener).toHaveBeenCalledTimes(3)
  } finally {
    unsubscribe()
  }
  notifyModelOptionsRefresh()
  expect(listener).toHaveBeenCalledTimes(3)
})
