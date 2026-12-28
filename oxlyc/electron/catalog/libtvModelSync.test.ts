import { beforeEach, describe, expect, it, vi } from 'vitest'
import draftDetail from './fixtures/libtv-seedance25-draft.json'
const mocks = vi.hoisted(() => ({ cli: vi.fn(), upsert: vi.fn(), upsertVendor: vi.fn(),
  session: { apiKey:'test-session', enabled:true, createdAt:'first-connection' },
  vendors: [{ key: 'libtv-live', meta: { keep: true, libtvImageModelKeys: ['previous'] } }],
  rows: [{ vendorKey: 'libtv-live', modelKey: 'fresh', labelZh: 'My label', enabled: false, meta: { custom: true } }] }))
vi.mock('./libtvCli', () => ({ resolveLibtvBin: () => 'libtv', runLibtvCli: mocks.cli }))
vi.mock('./catalogStore', () => ({ readCatalog: () => ({ models: mocks.rows, vendors: mocks.vendors, apiKeysByVendor:{ 'libtv-live':mocks.session } }),
  mutateCatalog: (fn: (tx: { upsertModel: typeof mocks.upsert; upsertVendor: typeof mocks.upsertVendor }) => void) =>
    fn({ upsertModel: mocks.upsert, upsertVendor: mocks.upsertVendor }) }))
const schema = { modelKey: 'fresh', properties: { count: [1, 2], modeType: { items: { image2image: [0, 14] } } }, config: { settings: [], generateTypes: { text: 1 } } }
describe('LibTV model refresh transaction', () => {
  beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); mocks.session.createdAt = 'first-connection' })
  it('deduplicates requests, preserves user choices and caches successful auto-refreshes', async () => {
    mocks.cli.mockImplementation(async (args: string[]) => ({ code: 0, stdout: JSON.stringify(args[1] === 'search' ? { matches: [{ modelKey: 'fresh', modelName: 'Fresh Image' }] } : { modality: 'image', schema }) }))
    const { syncLibtvModels } = await import('./libtvModelSync')
    const first = syncLibtvModels()
    expect(syncLibtvModels()).toBe(first)
    expect(await first).toMatchObject({ ok: true, updated: 1 })
    expect(mocks.upsertVendor).toHaveBeenCalledWith(expect.objectContaining({ meta: { keep: true, libtvImageDirectoryEpoch:'first-connection', libtvImageModelKeys: ['fresh'] } }))
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ labelZh: 'My label', enabled: false, meta: expect.objectContaining({ custom: true, libtvSchema: expect.objectContaining({ modelKey: 'fresh' }) }) }))
    await syncLibtvModels()
    expect(mocks.cli).toHaveBeenCalledTimes(3)
    await syncLibtvModels(true)
    expect(mocks.cli).toHaveBeenCalledTimes(6)
  })
  it('leaves the catalog untouched when the provider cannot be read', async () => {
    mocks.cli.mockResolvedValue({ code: 1, stdout: '' })
    const { syncLibtvModels } = await import('./libtvModelSync')
    expect(await syncLibtvModels()).toMatchObject({ ok: false, updated: 0 })
    expect(mocks.upsert).not.toHaveBeenCalled()
    expect(mocks.upsertVendor).not.toHaveBeenCalled()
  })
  it('keeps the last complete image directory when a new response is malformed', async () => {
    mocks.cli.mockResolvedValue({ code: 0, stdout: JSON.stringify({ matches: [{ modelKey: 'partial-row' }] }) })
    const { syncLibtvModels } = await import('./libtvModelSync')
    expect(await syncLibtvModels()).toMatchObject({ ok: false })
    expect(mocks.upsertVendor).not.toHaveBeenCalled()
  })
  it('reports an unreadable directory without showing parser errors or raw output', async () => {
    mocks.cli.mockResolvedValue({ code: 0, stdout: 'unexpected CLI output' })
    const { syncLibtvModels } = await import('./libtvModelSync')
    const result = await syncLibtvModels(true)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('无法读取 LibTV 模型目录')
    expect(result.message).not.toContain('unexpected CLI output')
    expect(mocks.upsertVendor).not.toHaveBeenCalled()
  })
  it('only imports compatible details and accepts image-only text models without a modality field', async () => {
    const details: Record<string, unknown> = {
      fresh: { schema: { modelKey: 'fresh', config: { generateTypes: { text: 1 } } } },
      rejected: { ok: false, modality: 'image', schema: { ...schema, modelKey: 'rejected' } },
      wrongType: { modality: 'video', schema: { modelKey: 'wrongType', config: { generateTypes: { text: 1 } } } },
      malformed: { schema: null },
      incompatible: { modality: 'image', schema: { modelKey: 'incompatible', config: {} } },
    }
    const images = Object.keys(details).map(modelKey => ({ modelKey, modelName: modelKey }))
    mocks.cli.mockImplementation(async (args: string[]) => ({ code: 0, stdout: JSON.stringify(args[1] === 'search'
      ? { matches: args[3] === 'image' ? images : [] }
      : details[args[1]]) }))
    const { syncLibtvModels } = await import('./libtvModelSync')
    expect(await syncLibtvModels()).toMatchObject({ ok: true, updated: 1, skipped: 4 })
    expect(mocks.upsert).toHaveBeenCalledTimes(1)
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'fresh', kind: 'image', enabled: false }))
    expect(mocks.upsertVendor).toHaveBeenCalledWith(expect.objectContaining({
      meta: expect.objectContaining({ libtvImageModelKeys: ['fresh'] }),
    }))
  })
  it('records a successfully read empty image directory without disabling or removing any saved models', async () => {
    mocks.cli.mockResolvedValue({ code: 0, stdout: JSON.stringify({ matches: [] }) })
    const { syncLibtvModels } = await import('./libtvModelSync')
    expect(await syncLibtvModels()).toMatchObject({ ok: true, updated: 0 })
    expect(mocks.upsertVendor).toHaveBeenCalledWith(expect.objectContaining({ meta: { keep: true, libtvImageDirectoryEpoch:'first-connection', libtvImageModelKeys: [] } }))
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('starts fresh after reconnect and ignores a directory still arriving from the old login', async () => {
    const empty = { code:0, stdout:JSON.stringify({matches:[]}) }
    mocks.cli.mockResolvedValue(empty)
    const { syncLibtvModels } = await import('./libtvModelSync')
    await syncLibtvModels()
    let completeOld!: () => void
    mocks.cli.mockImplementationOnce(() => new Promise(resolve => { completeOld = () => resolve(empty) }))
    const pendingOld = syncLibtvModels(true)
    mocks.session.createdAt = 'second-connection'
    expect(await syncLibtvModels()).toMatchObject({ok:true})
    expect(mocks.cli).toHaveBeenCalledTimes(6)
    expect(mocks.upsertVendor).toHaveBeenLastCalledWith(expect.objectContaining({
      meta:expect.objectContaining({libtvImageDirectoryEpoch:'second-connection'}),
    }))
    completeOld()
    expect(await pendingOld).toMatchObject({ok:false})
    expect(mocks.upsertVendor).toHaveBeenCalledTimes(2)
  })
  it('imports the official draft model instead of skipping it for its new continuation mode', async () => {
    mocks.cli.mockImplementation(async (args: string[]) => ({ code: 0, stdout: JSON.stringify(args[1] === 'search'
      ? { matches: args[3] === 'video' ? [{ modelKey: draftDetail.modelKey, modelName: draftDetail.schema.modelName }] : [] }
      : draftDetail) }))
    const { syncLibtvModels } = await import('./libtvModelSync')
    expect(await syncLibtvModels(true)).toMatchObject({ ok: true, updated: 1, skipped: 0 })
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'star-video2.5-draft', labelZh: 'LibTV · Seedance 2.5（样片模式）', kind: 'video', enabled: true,
      meta: expect.objectContaining({ modelName: 'Seedance 2.5（样片模式）', libtvSchema: expect.objectContaining({ modelKey: 'star-video2.5-draft' }) }) }))
  })
})
