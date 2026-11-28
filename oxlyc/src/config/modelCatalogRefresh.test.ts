import { beforeEach, expect, it, vi } from 'vitest'
import type { ModelCatalogModelDto, ModelCatalogVendorDto, ModelCatalogHealthDto } from '../workbench/api/modelCatalogApi'

vi.mock('../workbench/api/modelCatalogApi', () => ({
  listWorkbenchModelCatalogModels: vi.fn(),
  listWorkbenchModelCatalogVendors: vi.fn(),
  getWorkbenchModelCatalogHealth: vi.fn(),
}))
import { listWorkbenchModelCatalogModels, listWorkbenchModelCatalogVendors, getWorkbenchModelCatalogHealth } from '../workbench/api/modelCatalogApi'
import { getCatalogHealth, notifyModelOptionsRefresh, preloadModelOptions, readModelOptionsSnapshot } from './modelCatalogCache'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const vendor = (key: string): ModelCatalogVendorDto => ({ key, name: key, enabled: true, authType: 'none', createdAt: '', updatedAt: '' })
const model = (key: string): ModelCatalogModelDto => ({ vendorKey: key, modelKey: `${key}/default`, labelZh: key,
  kind: 'image', enabled: true, createdAt: '', updatedAt: '' })
const health = (models: number): ModelCatalogHealthDto => ({ ok: true,
  counts: { vendors: models, enabledVendors: models, models, enabledModels: models, mappings: models, enabledMappings: models, enabledApiKeys: 0 },
  byKind: [{ kind: 'image', enabledModels: models, executableModels: models }], issues: [] })
const qoder = 'qoder-native-image', workbuddy = 'workbuddy-native-image'

beforeEach(() => {
  vi.resetAllMocks()
  notifyModelOptionsRefresh()
  vi.mocked(listWorkbenchModelCatalogVendors).mockResolvedValue([vendor(qoder), vendor(workbuddy)])
})

it('does not let a pre-switch model response replace the refreshed canvas list', async () => {
  const old = deferred<ModelCatalogModelDto[]>()
  vi.mocked(listWorkbenchModelCatalogModels).mockReturnValueOnce(old.promise).mockResolvedValueOnce([model(qoder), model(workbuddy)])
  const previous = preloadModelOptions('image')
  notifyModelOptionsRefresh()
  expect(await preloadModelOptions('image')).toHaveLength(2)
  old.resolve([model(qoder)])
  await previous
  expect(readModelOptionsSnapshot('image').options?.map(option => option.vendor)).toEqual([qoder, workbuddy])
  expect(await preloadModelOptions('image')).toHaveLength(2)
  expect(listWorkbenchModelCatalogModels).toHaveBeenCalledTimes(2)
})

it('preserves the new in-flight request when an older model read finishes', async () => {
  const old = deferred<ModelCatalogModelDto[]>(), latest = deferred<ModelCatalogModelDto[]>()
  vi.mocked(listWorkbenchModelCatalogModels).mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
  const previous = preloadModelOptions('image')
  notifyModelOptionsRefresh()
  const current = preloadModelOptions('image')
  old.resolve([model(qoder)])
  await previous
  const joined = preloadModelOptions('image')
  expect(listWorkbenchModelCatalogModels).toHaveBeenCalledTimes(2)
  latest.resolve([model(qoder), model(workbuddy)])
  expect(await current).toHaveLength(2)
  expect(await joined).toHaveLength(2)
})

it('does not restore outdated account enablement or health after capability refresh', async () => {
  const oldVendors = deferred<ModelCatalogVendorDto[]>(), oldHealth = deferred<ModelCatalogHealthDto>()
  vi.mocked(listWorkbenchModelCatalogModels).mockResolvedValue([model(qoder), model(workbuddy)])
  vi.mocked(listWorkbenchModelCatalogVendors).mockReturnValueOnce(oldVendors.promise).mockResolvedValue([vendor(qoder), vendor(workbuddy)])
  vi.mocked(getWorkbenchModelCatalogHealth).mockReturnValueOnce(oldHealth.promise).mockResolvedValue(health(2))
  const previous = preloadModelOptions('image'), previousHealth = getCatalogHealth()
  await vi.waitFor(() => expect(listWorkbenchModelCatalogVendors).toHaveBeenCalledOnce())
  notifyModelOptionsRefresh()
  expect(await preloadModelOptions('image')).toHaveLength(2)
  expect((await getCatalogHealth()).counts.enabledModels).toBe(2)
  oldVendors.resolve([vendor(qoder)]); oldHealth.resolve(health(1))
  await Promise.all([previous, previousHealth])
  // Different kind forces a new model read while reusing the vendor cache.
  expect(await preloadModelOptions('video')).toHaveLength(2)
  expect((await getCatalogHealth()).counts.enabledModels).toBe(2)
  expect(listWorkbenchModelCatalogVendors).toHaveBeenCalledTimes(2)
})
