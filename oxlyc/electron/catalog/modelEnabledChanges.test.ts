import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => process.env.OXLYC_SETTINGS_DIR }, safeStorage: { isEncryptionAvailable: () => false } }))
import { mutateCatalog, readCatalog, setModelCatalogModelsEnabled } from './catalogStore'
import { applyModelEnabledChanges } from './modelEnabledChanges'
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'model-enabled-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  mutateCatalog(tx => {
    tx.upsertVendor({ key: 'fixture', name: 'Fixture', enabled: true, authType: 'none' })
    for (let i = 0; i < 1000; i++) tx.upsertModel({ vendorKey: 'fixture', modelKey: `image-${i}`, labelZh: `Image ${i}`, kind: 'image', enabled: false, meta: { keep: { quality: 'high' } } })
    tx.upsertMapping({ id: 'fixture-map', vendorKey: 'fixture', modelKey: 'image-0', taskKind: 'text_to_image', enabled: true, create: { method: 'POST', path: '/generate' } })
  })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })
describe('atomic model selection', () => {
  it('saves a thousand selections with one atomic replacement and preserves order, metadata and mappings', () => {
    const before = readCatalog(), rename = vi.spyOn(fs, 'renameSync')
    const changes = before.models.map(({ vendorKey, modelKey }) => ({ vendorKey, modelKey, enabled: true }))
    expect(setModelCatalogModelsEnabled(changes)).toEqual(changes)
    expect(rename).toHaveBeenCalledTimes(1)
    const after = readCatalog()
    expect(after.models.map(m => m.modelKey)).toEqual(before.models.map(m => m.modelKey))
    expect(after.models.every(m => m.enabled)).toBe(true)
    expect(after.models.map(m => m.meta)).toEqual(before.models.map(m => m.meta))
    expect(after.mappings).toEqual(before.mappings)
    expect(after.apiKeysByVendor).toEqual(before.apiKeysByVendor)
  })
  it('rejects a stale or invalid batch atomically without resurrecting missing models', () => {
    const before = readCatalog()
    expect(() => setModelCatalogModelsEnabled([{ vendorKey: 'fixture', modelKey: 'image-0', enabled: true }, { vendorKey: 'fixture', modelKey: 'deleted', enabled: true }])).toThrow('列表已变化')
    expect(() => setModelCatalogModelsEnabled([{ vendorKey: 'fixture', modelKey: 'image-0', enabled: 'yes' }])).toThrow('格式无效')
    expect(readCatalog()).toEqual(before)
  })
  it('does not enable unconfigured adapters and retains all other fields', () => {
    const state = readCatalog()
    state.models[0].meta = { adapter: { state: 'failed' }, keep: 'metadata' }
    const before = structuredClone(state)
    expect(() => applyModelEnabledChanges(state, [{ vendorKey: state.models[0].vendorKey, modelKey: state.models[0].modelKey, enabled: true }], 'today')).toThrow('尚未完成')
    expect(state).toEqual(before)
  })
})
