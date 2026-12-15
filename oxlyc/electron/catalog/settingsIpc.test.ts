import { describe, expect, it, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({ handle: vi.fn(), readCatalog: vi.fn(), models: vi.fn(), vendors: vi.fn(), health: vi.fn(), upsert: vi.fn(), clear: vi.fn(), setEnabled: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('./catalogStore', () => ({ readCatalog: mocks.readCatalog, listModelCatalogModels: mocks.models, listModelCatalogVendors: mocks.vendors, getModelCatalogHealth: mocks.health, upsertModelCatalogVendorApiKey: mocks.upsert, clearModelCatalogVendorApiKey: mocks.clear, setModelCatalogModelsEnabled: mocks.setEnabled }))
import { registerModelSettingsIpc } from './settingsIpc'

beforeEach(() => vi.clearAllMocks())

describe('asynchronous model settings IPC', () => {
  it('saves selection in one batch without refreshing or restarting BOT profiles', async () => {
    const syncProfiles = vi.fn(); registerModelSettingsIpc(syncProfiles)
    const handler = mocks.handle.mock.calls.find(([channel]) => channel === 'oxlyc:model-catalog:models:set-enabled-async')![1]
    const changes = [{ vendorKey: 'fixture', modelKey: 'image-a', enabled: true }]
    await handler({}, changes)
    expect(mocks.setEnabled).toHaveBeenCalledExactlyOnceWith(changes)
    expect(syncProfiles).not.toHaveBeenCalled()
    expect(mocks.readCatalog).not.toHaveBeenCalled()
  })
  it('reads one consistent snapshot without transmitting stored credentials or changing profiles', async () => {
    mocks.readCatalog.mockReturnValue({ vendors: [{ key: 'test', hasApiKey: true }], models: [{ modelKey: 'test-model' }], mappings: [], apiKeysByVendor: { test: { apiKey: 'private-test-credential' } }, privateFutureField: 'private' })
    const syncProfiles = vi.fn()
    registerModelSettingsIpc(syncProfiles)
    const handler = mocks.handle.mock.calls.find(([channel]) => channel === 'oxlyc:model-catalog:settings-snapshot')![1]
    const result = await handler({ sender: {} })
    expect(result.vendors[0].hasApiKey).toBe(true)
    expect(result.models).toHaveLength(1)
    expect(Object.keys(result).sort()).toEqual(['mappings', 'models', 'vendors'])
    expect(JSON.stringify(result)).not.toContain('private-test-credential')
    expect(mocks.readCatalog).toHaveBeenCalledTimes(1)
    expect(syncProfiles).not.toHaveBeenCalled()
    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('updates profiles only after a credential change succeeds', async () => {
    mocks.readCatalog.mockReturnValue({ models: [{ vendorKey: 'text-api', kind: 'text' }] })
    const syncProfiles = vi.fn()
    registerModelSettingsIpc(syncProfiles)
    const handler = mocks.handle.mock.calls.find(([channel]) => channel === 'oxlyc:model-catalog:vendor-api-key:upsert-async')![1]
    mocks.upsert.mockImplementationOnce(() => { throw new Error('read-only catalog') })
    await expect(handler({}, 'dreamina', {})).rejects.toThrow('read-only catalog')
    expect(syncProfiles).not.toHaveBeenCalled()
    mocks.upsert.mockReturnValueOnce({ ok: true })
    await handler({}, 'text-api', { apiKey: 'session', enabled: true })
    expect(syncProfiles).toHaveBeenCalledTimes(1)
  })

  it('does not restart text BOTs when a media account scan sets or clears its credential', async () => {
    mocks.readCatalog.mockReturnValue({ models: [{ vendorKey: 'libtv-live', kind: 'video' }, { vendorKey: 'text-api', kind: 'text' }] })
    const syncProfiles = vi.fn()
    registerModelSettingsIpc(syncProfiles)
    for (const channel of ['upsert', 'clear']) {
      const handler = mocks.handle.mock.calls.find(([name]) => name === `oxlyc:model-catalog:vendor-api-key:${channel}-async`)![1]
      await handler({}, 'libtv-live', { apiKey: 'session', enabled: true })
    }
    expect(syncProfiles).not.toHaveBeenCalled()
  })
})
