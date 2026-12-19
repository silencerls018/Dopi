import { afterEach, expect, it, vi } from 'vitest'
import { listWorkbenchModelCatalogModels } from './modelCatalogApi'

afterEach(() => vi.unstubAllGlobals())

it('reads the current desktop bridge and prefers asynchronous catalog reads', async () => {
  vi.stubGlobal('window', {})
  await expect(listWorkbenchModelCatalogModels()).rejects.toThrow('model catalog requires the Electron desktop runtime')
  const listModels = vi.fn(() => [{ modelKey: 'sync' }])
  const listModelsAsync = vi.fn(async () => [{ modelKey: 'async' }])
  vi.stubGlobal('window', { oxlycDesktop: { modelCatalog: { listModels, listModelsAsync } } })
  const params = { kind: 'image' as const, includeImageTaskKinds: true }
  await expect(listWorkbenchModelCatalogModels(params)).resolves.toEqual([{ modelKey: 'async' }])
  expect(listModelsAsync).toHaveBeenCalledExactlyOnceWith(params)
  expect(listModels).not.toHaveBeenCalled()
  vi.stubGlobal('window', { oxlycDesktop: { modelCatalog: { listModels } } })
  await expect(listWorkbenchModelCatalogModels(params)).resolves.toEqual([{ modelKey: 'sync' }])
  expect(listModels).toHaveBeenCalledExactlyOnceWith(params)
})

it('keeps canvas-only text models out of regular model lists', async () => {
  const text = {
    vendorKey: 'updream', modelKey: 'updream-text-example', kind: 'text', enabled: true,
    meta: { updreamAvailable: true, updreamModel: { type: 'text' } },
  }
  const listVendorsAsync = vi.fn(async () => [
    { key: 'updream', baseUrlHint: 'local://updream', meta: { updreamTextModels: [text] } },
  ])
  vi.stubGlobal('window', { oxlycDesktop: { modelCatalog: { listModelsAsync: async () => [], listVendorsAsync } } })
  await expect(listWorkbenchModelCatalogModels({ kind: 'text' })).resolves.toEqual([])
  await expect(listWorkbenchModelCatalogModels({ kind: 'image', includeCanvasText: true })).resolves.toEqual([])
  expect(listVendorsAsync).not.toHaveBeenCalled()
  await expect(listWorkbenchModelCatalogModels({ kind: 'text', includeCanvasText: true })).resolves.toEqual([text])
})
