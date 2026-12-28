import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
vi.mock('electron', async () => ({ app: { getPath: () => process.env.OXLYC_SETTINGS_DIR }, safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage }))
vi.mock('../hardenedFetch', () => ({ hardenedFetch: vi.fn() }))
vi.mock('./runninghubAccessCheck', () => ({ checkRunningHubStandardAccess: vi.fn(async () => ({ status: 'allowed', apiType: 'SHARED', checkedAt: '2026-10-24T00:00:00.000Z' })) }))
import { hardenedFetch } from '../hardenedFetch'
import { selectExecutableModel, selectTaskMapping } from './types'
import { listModelCatalogModels, listModelCatalogMappings, setModelCatalogModelsEnabled, getModelCatalogHealth } from './catalogStore'
import { readCatalog, mutateCatalog, upsertModelCatalogVendorApiKey, clearModelCatalogVendorApiKey } from './catalogStore'
import { compileRunningHubEndpoint, resolveSyncedRunningHubArchetype } from './runninghubSchema'
import { planRunningHubCatalog, RUNNINGHUB_REGISTRY_URL, syncRunningHubModels } from './runninghubModelSync'
import { buildProfileHttpRequest } from './profileHttpRequest'
import { RUNNINGHUB_VENDOR_SEED } from './runninghubShared'
import { RUNNINGHUB_IMAGE_CURATED_MAPPINGS } from './runninghubImages'
import { applyBuiltinSeeds } from './seedBuiltins'
import { valuesFromMapping } from '../tasks/responseParsing'
import { resolveAssetIngestion } from './assetLocalization'
import { youchuanV82 } from '../../tests/fixtures/runninghubRoutingFixture'

// Small contract fixture: no live key or generated output is used.
const text = { endpoint: 'rhart-image-v1/text-to-image', name_cn: '全能图片V1 文生图', output_type: 'image', params: [
  { fieldKey: 'prompt', type: 'STRING', required: true },
  { fieldKey: 'aspectRatio', type: 'LIST', defaultValue: '1:1', options: [{ value: '1:1' }, { value: '16:9' }] },
  { fieldKey: 'enablePbr', type: 'BOOLEAN', defaultValue: false },
  { fieldKey: 'steps', type: 'INT', defaultValue: 12, min: 1, max: 30 },
] }
const edit = { ...text, endpoint: 'rhart-image-v1/edit', params: [...text.params,
  { fieldKey: 'imageUrls', type: 'IMAGE', required: true, multipleInputs: true, maxInputNum: 4 },
] }
const fresh = { ...text, endpoint: 'future-image/text-to-image', name_cn: 'Future image' }
const rows = [edit, text, fresh, { ...text, output_type: 'audio', endpoint: 'voice/speech' }]
let root: string
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-sync-test-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  vi.mocked(hardenedFetch).mockReset().mockResolvedValue({ bytes: Buffer.from(JSON.stringify(rows)) } as never)
  mutateCatalog(tx => {
    tx.upsertVendor({ key: 'runninghub', name: 'RunningHub', enabled: true, authType: 'bearer', baseUrlHint: RUNNINGHUB_VENDOR_SEED.baseUrl })
    tx.upsertModel({ vendorKey: 'runninghub', modelKey: 'rhart-image-v1', kind: 'image', enabled: false, labelZh: '我的旧模型' })
    for (const mapping of RUNNINGHUB_IMAGE_CURATED_MAPPINGS.filter(m => m.modelKey === 'rhart-image-v1')) tx.upsertMapping({ ...mapping, enabled: false })
  })
  await upsertModelCatalogVendorApiKey('runninghub', { apiKey: 'fixture-secret', enabled: true })
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

describe('RunningHub official catalog refresh', () => {
  it('preserves historical model records without seeding, enabling or dispatching them', async () => {
    const archived = { vendorKey: 'runninghub', modelKey: 'legacy-mesh', kind: 'model3d', enabled: true }
    const entry = { ...text, output_type: '3d', endpoint: 'legacy-mesh/text-to-3d' }
    expect(compileRunningHubEndpoint(entry)).toBeNull()
    expect(readCatalog().models.some(model => model.kind === 'model3d')).toBe(false)
    const before = getModelCatalogHealth()
    mutateCatalog(tx => {
      tx.upsertModel(archived)
      tx.upsertMapping({ ...archived, taskKind: 'text_to_3d', create: { method: 'POST', path: '/legacy' }, query: { method: 'GET', path: '/old-result' } })
    })
    const saved = readCatalog()
    const oldModel = saved.models.find(model => model.modelKey === archived.modelKey)
    const oldMapping = saved.mappings.find(mapping => mapping.modelKey === archived.modelKey)
    expect(oldModel).toMatchObject(archived)
    expect(oldMapping?.query?.path).toBe('/old-result')
    expect(listModelCatalogModels().some(model => model.modelKey === archived.modelKey)).toBe(false)
    expect(listModelCatalogMappings().some(mapping => mapping.modelKey === archived.modelKey)).toBe(false)
    expect(getModelCatalogHealth()).toEqual(before)
    expect(selectExecutableModel(saved.models, archived.vendorKey, archived.modelKey)).toBeUndefined()
    // Only an explicitly typed historical receipt can resolve the old model and its poll route.
    expect(selectExecutableModel(saved.models, archived.vendorKey, archived.modelKey, 'model3d')).toEqual(oldModel)
    expect(selectTaskMapping(saved.mappings, archived.vendorKey, 'text_to_3d', archived.modelKey)).toEqual(oldMapping)
    expect(() => setModelCatalogModelsEnabled([archived])).toThrow()
    vi.mocked(hardenedFetch).mockResolvedValueOnce({ bytes: Buffer.from(JSON.stringify([...rows, entry])) } as never)
    expect(await syncRunningHubModels()).toMatchObject({ ok: true, skipped: 2 })
    expect(readCatalog().models).toContainEqual(oldModel)
    expect(readCatalog().mappings).toContainEqual(oldMapping)
  })

  it('repairs an optional-reference text endpoint in place and keeps its disabled mapping', async () => {
    const endpoint = compileRunningHubEndpoint(youchuanV82)!
    endpoint.mode = { ...endpoint.mode, id: 'edit', intent: 'character', transportTaskKind: 'image_edit' }
    mutateCatalog(tx => {
      tx.upsertModel({ vendorKey: 'runninghub', modelKey: youchuanV82.endpoint, kind: 'image', enabled: true,
        meta: { runninghubSchema: { version: 1, modelKey: youchuanV82.endpoint, endpoints: [endpoint] } } })
      tx.upsertMapping({ id: 'legacy-youchuan', vendorKey: 'runninghub', modelKey: youchuanV82.endpoint,
        taskKind: 'image_edit', enabled: false, create: endpoint.create })
    })
    vi.mocked(hardenedFetch).mockResolvedValueOnce({ bytes: Buffer.from(JSON.stringify([youchuanV82])) } as never)
    expect((await syncRunningHubModels()).ok).toBe(true)
    const state = readCatalog()
    const mappings = state.mappings.filter(m => m.modelKey === youchuanV82.endpoint)
    expect(mappings).toHaveLength(1)
    expect(mappings[0]).toMatchObject({ id: 'legacy-youchuan', enabled: false, taskKind: 'text_to_image' })
    const model = state.models.find(m => m.modelKey === youchuanV82.endpoint)!
    expect(resolveSyncedRunningHubArchetype(model.modelKey, model.meta)?.modes).toHaveLength(1)
  })

  it('keeps explicitly named image-edit endpoints separate even when their references are optional', () => {
    const optional = { ...edit, endpoint: 'fresh-image/image-to-image', params: edit.params.map(p => ({ ...p, required: false })) }
    expect(compileRunningHubEndpoint(optional)?.mode.transportTaskKind).toBe('image_edit')
    expect(planRunningHubCatalog([{ ...text, endpoint: 'fresh-image/text-to-image' }, optional], readCatalog()).groups.get('fresh-image')).toHaveLength(2)
  })

  it('syncs once without forwarding credentials, preserving existing choices and stable node mode IDs', async () => {
    const before = readCatalog()
    const first = syncRunningHubModels()
    expect(syncRunningHubModels()).toBe(first)
    expect(await first).toMatchObject({ ok: true, added: 1, updated: 1, skipped: 1 })
    expect(hardenedFetch).toHaveBeenCalledTimes(1)
    expect(vi.mocked(hardenedFetch).mock.calls[0][0]).toBe(RUNNINGHUB_REGISTRY_URL)
    expect(JSON.stringify(vi.mocked(hardenedFetch).mock.calls)).not.toContain('fixture-secret')
    const state = readCatalog(), model = state.models.find(m => m.modelKey === 'rhart-image-v1')!
    expect(model).toMatchObject({ enabled: false, labelZh: '我的旧模型' })
    expect(state.models.find(m => m.modelKey === 'future-image')?.enabled).toBe(false)
    expect(state.apiKeysByVendor).toEqual(before.apiKeysByVendor)
    expect(state.defaultTextModel).toEqual(before.defaultTextModel)
    expect(state.mappings.filter(m => m.modelKey === model.modelKey).every(m => !m.enabled)).toBe(true)
    const archetype = resolveSyncedRunningHubArchetype(model.modelKey, model.meta)!
    expect(archetype.defaultModeId).toBe('text')
    expect(archetype.modes.map(m => m.id)).toEqual(['edit', 'text'])
    expect(archetype.modes[0].slots[0]).toMatchObject({ inputKey: 'imageUrls', asArray: true, min: 1, max: 4 })
    expect(resolveAssetIngestion(state.vendors[0])).toMatchObject({ strategy: 'upload-multipart', fileField: 'file', urlPath: 'data.download_url' })
  })

  it('builds an exact typed request and reads every output under both documented result shapes', async () => {
    await syncRunningHubModels()
    const state = readCatalog(), model = state.models.find(m => m.modelKey === 'rhart-image-v1')!
    const mapping = state.mappings.find(m => m.modelKey === model.modelKey && m.taskKind === 'image_edit')!
    const request = buildProfileHttpRequest({ vendor: state.vendors[0], model, apiKey: 'fixture-secret', operation: mapping.create,
      request: { kind: 'image_edit', prompt: 'A tree', extras: { ...mapping.create.defaultParams, steps: 20, imageUrls: ['https://example.com/a.png'] } } as never })
    expect(request.url).toBe(`${RUNNINGHUB_VENDOR_SEED.baseUrl}/rhart-image-v1/edit`)
    expect(request.body).toEqual({ prompt: 'A tree', aspectRatio: '1:1', enablePbr: false, steps: 20, imageUrls: ['https://example.com/a.png'] })
    expect(valuesFromMapping({ results: [{ url: 'a' }, { url: 'b' }] }, mapping.query!.response_mapping!, 'assets')).toEqual(['a', 'b'])
    expect(valuesFromMapping({ results: [{ fileUrl: 'old' }] }, mapping.query!.response_mapping!, 'assets')).toEqual(['old'])
  })

  it('keeps refreshed mappings after seed reconciliation on restart and avoids duplicate entries', async () => {
    await syncRunningHubModels()
    expect(await syncRunningHubModels()).toMatchObject({ ok: true, added: 0, updated: 2 })
    const before = readCatalog(), after = applyBuiltinSeeds(before, '2026-10-23T00:00:00.000Z').state
    for (const mapping of before.mappings) expect(after.mappings.find(m => m.id === mapping.id)).toEqual(mapping)
  })

  it('leaves storage untouched after network/schema failures or a changed credential during fetch', async () => {
    const before = readCatalog()
    vi.mocked(hardenedFetch).mockRejectedValueOnce(new Error('offline'))
    expect(await syncRunningHubModels()).toMatchObject({ ok: false, message: 'offline' })
    expect(readCatalog()).toEqual(before)
    vi.mocked(hardenedFetch).mockResolvedValueOnce({ bytes: Buffer.from('{}') } as never)
    expect((await syncRunningHubModels()).ok).toBe(false)
    expect(readCatalog()).toEqual(before)
    vi.mocked(hardenedFetch).mockImplementationOnce(async () => {
      await upsertModelCatalogVendorApiKey('runninghub', { apiKey: 'replacement', enabled: true })
      return { bytes: Buffer.from(JSON.stringify(rows)) } as never
    })
    expect(await syncRunningHubModels()).toMatchObject({ ok: false, message: expect.stringContaining('配置已更改') })
    expect(readCatalog().models).toEqual(before.models)
  })

  it('does not reinterpret custom calls or overwrite a manually configured mapping with another path', async () => {
    mutateCatalog(tx => {
      tx.upsertModel({ vendorKey: 'runninghub', modelKey: 'manual', kind: 'image', meta: { runninghubSchema: { version: 1 } } })
      tx.upsertMapping({ id: 'user-mapping', vendorKey: 'runninghub', modelKey: 'manual', taskKind: 'text_to_image', enabled: true, create: { method: 'POST', path: '/my-endpoint' } })
    })
    const planned = planRunningHubCatalog([...rows, { ...fresh, endpoint: 'manual/text-to-image' }], readCatalog())
    expect(planned.groups.has('manual')).toBe(false)
    expect(planned.skipped).toBe(2)
    const state = readCatalog()
    state.models.find(m => m.modelKey === 'rhart-image-v1')!.customCall = { script: 'custom' } as never
    expect(planRunningHubCatalog(rows, state).groups.has('rhart-image-v1')).toBe(false)
  })

  it('separates endpoints with the same task kind instead of routing two modes to one mapping', () => {
    const second = { ...edit, endpoint: 'rhart-image-v1/multi-image' }
    const plan = planRunningHubCatalog([edit, second, text], readCatalog())
    expect([...plan.groups.keys()]).toEqual(['rhart-image-v1', 'rhart-image-v1/multi-image'])
    expect(plan.groups.get('rhart-image-v1/multi-image')![0].create.path).toBe('/rhart-image-v1/multi-image')
  })

  it('rejects invalid paths, unsupported parameter contracts and incorrectly typed enums', () => {
    expect(compileRunningHubEndpoint({ ...text, endpoint: '../steal' })).toBeNull()
    expect(compileRunningHubEndpoint({ ...text, params: [{ fieldKey: 'data', type: 'OBJECT' }] })).toBeNull()
    expect(compileRunningHubEndpoint({ ...text, params: [{ fieldKey: 'n', type: 'LIST', defaultValue: '1', options: [{ value: 1 }] }] })).toBeNull()
    expect(compileRunningHubEndpoint({ ...text, params: [{ fieldKey: 'refs', type: 'IMAGE', multipleInputs: true }] })).toBeNull()
  })

  it('requires the saved official connection without probing or generating', async () => {
    clearModelCatalogVendorApiKey('runninghub')
    expect((await syncRunningHubModels()).ok).toBe(false)
    expect(hardenedFetch).not.toHaveBeenCalled()
  })
})
