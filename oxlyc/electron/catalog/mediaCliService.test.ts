import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ root: '', run: vi.fn(), catalog: { models: [] as Record<string, unknown>[] }, clear: vi.fn(), upsert: vi.fn(), key: vi.fn() }))
vi.mock('./mediaCliProcess', async importOriginal => ({ ...await importOriginal<typeof import('./mediaCliProcess')>(), mediaCliRoot: (p: string) => path.join(mocks.root, p), mediaCliInstallation: () => ({ version: 'test' }), runMediaCli: mocks.run }))
vi.mock('./catalogStore', () => ({ prepareCatalogApiKey: async (vendorKey: string, payload: object) => ({ vendorKey, ...payload }), readCatalog: () => mocks.catalog, clearModelCatalogVendorApiKey: mocks.clear, mutateCatalog: (fn: (tx: unknown) => void) => fn({ upsertVendor: vi.fn(), upsertMapping: vi.fn(), upsertModel: mocks.upsert, upsertApiKey: mocks.key }) }))
import { mediaCliCanvases, selectMediaCliCanvas, syncMediaCliModels, mediaCliStatus, boundMediaCliCanvas, parseXiaoyunqueCanvas, createMediaCliCanvas, mediaCliCanvasUrl } from './mediaCliService'

beforeEach(() => {
  vi.clearAllMocks(); mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-cli-service-')); mocks.catalog.models = []
  mocks.run.mockImplementation(async (p: string, args: string[]) => {
    if (args.join(' ') === 'status') return { logged_in: true, credential_scope: 'account-a' }
    if (args.join(' ') === 'space list') return { spaces: [{ team_id: '0', name: '个人', current: true }, { team_id: '42', name: '团队' }], current: { team_id: '0' } }
    if (args.includes('get_snapshot')) return { ok: true, data: { nodes: [] } }
    if (args[0] === 'model' && args[1] === 'list') return { models: args.includes('image') ? [{ name: 'Dynamic model' }] : [] }
    if (args[0] === 'model' && args[1] === 'describe') return { model: { name: 'Dynamic model', kind: 'image', ratio: { options: [3] } } }
    throw new Error(`Unexpected mock call ${p} ${args.join(' ')}`)
  })
})
afterEach(() => { fs.rmSync(mocks.root, { recursive: true, force: true }) })
describe('media account and project isolation', () => {
  it('persists failed model discovery per account and permits a manual retry', async () => {
    const before = await mediaCliStatus('xiaoyunque')
    expect(before.modelsInitialized).toBe(false)
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation((p, args) => args[0] === 'model' ? Promise.reject(new Error('Network unavailable')) : original(p, args))
    await expect(syncMediaCliModels('xiaoyunque')).rejects.toThrow('Network unavailable')
    expect((await mediaCliStatus('xiaoyunque')).modelsInitialized).toBe(true)
    mocks.run.mockImplementation((p, args) => args[0] === 'status' ? Promise.resolve({ logged_in: true, credential_scope: 'account-b' }) : original(p, args))
    expect((await mediaCliStatus('xiaoyunque')).modelsInitialized).toBe(false)
    mocks.run.mockImplementation(original)
    await expect(syncMediaCliModels('xiaoyunque')).resolves.toEqual({ updated: 1, skipped: 0 })
  })
  it('recognizes an existing catalog even when its models are disabled', async () => {
    const { scope } = await mediaCliStatus('xiaoyunque')
    mocks.catalog.models = [{ vendorKey: 'xiaoyunque', enabled: false, meta: { mediaCliScope: scope } }]
    expect((await mediaCliStatus('xiaoyunque')).modelsInitialized).toBe(true)
  })
  it('uses official canvas links, preserves large IDs and rejects foreign origins', () => {
    expect(parseXiaoyunqueCanvas('https://xyq.jianying.com/novel/detail/canvas?projectId=9007199254740993123&canvasId=9007199254740993999')).toMatchObject({ id: '9007199254740993999', remoteProjectId: '9007199254740993123' })
    expect(() => parseXiaoyunqueCanvas('https://evil.example/novel/detail/canvas?canvasId=42')).toThrow('完整官方链接')
  })
  it('only persists a validated selection and keeps another project independent', async () => {
    const scope = (await mediaCliStatus('xiaoyunque')).scope
    await selectMediaCliCanvas('xiaoyunque', { scope, projectId: 'p1', spaceId: '42', id: 'canvas1', name: '团队画布' })
    expect((await mediaCliCanvases('xiaoyunque', 'p1')).current).toMatchObject({ id: 'canvas1', spaceId: '42' })
    expect((await mediaCliCanvases('xiaoyunque', 'p2')).current).toBeNull()
    mocks.run.mockRejectedValueOnce(new Error('network down'))
    await expect(selectMediaCliCanvas('xiaoyunque', { scope, projectId: 'p1', spaceId: '42', id: 'canvas2' })).rejects.toThrow()
    expect((await boundMediaCliCanvas('xiaoyunque', 'p1', scope)).id).toBe('canvas1')
    expect(mocks.run.mock.calls.some(([, args]) => args.join(' ') === 'space use 42')).toBe(false)
  })
  it('retains a known canvas URL and label when selected again by ID', async () => {
    const scope = (await mediaCliStatus('xiaoyunque')).scope
    const url = 'https://xyq.jianying.com/novel/detail/canvas?projectId=123&canvasId=456'
    await selectMediaCliCanvas('xiaoyunque', { scope, projectId: 'p1', spaceId: '0', id: url, name: 'Named canvas' })
    const selected = await selectMediaCliCanvas('xiaoyunque', { scope, projectId: 'p2', spaceId: '0', id: '456' })
    expect(selected).toMatchObject({ name: 'Named canvas', url, remoteProjectId: '123' })
  })
  it('browses Nadou spaces without changing billing, and changes billing only on explicit canvas selection', async () => {
    let current = '0'
    mocks.run.mockImplementation(async (_p, args) => {
      if (args[0] === 'auth') return { state: 'authenticated' }
      if (args[0] === 'config') return { profile: { environment: 'prod', nadouai_base_url: 'https://nadouproapi.iqiyi.com', credential_ref: 'a' } }
      if (args.join(' ') === 'space list') return { spaces: [{ id: '0', name: 'Personal' }, { id: '42', name: 'Team' }], current_id: current }
      if (args[0] === 'space') { if (args[1] === 'use') current = args[2]; return { current: { id: current } } }
      if (args[1] === 'list') return { canvases: [{ workflow_id: 'canvas-a', name: 'A' }] }
      if (args[1] === 'info') return { workflow_id: 'canvas-a', group_id: '42' }
      if (args[1] === 'get') return { nodes: [], edges: [] }
      throw new Error('unexpected command')
    })
    const state = await mediaCliCanvases('nadou', 'p1', '42')
    expect(current).toBe('0')
    await selectMediaCliCanvas('nadou', { scope: state.scope, projectId: 'p1', spaceId: '42', id: 'canvas-a' })
    expect(current).toBe('42')
    current = '0'
    await expect(boundMediaCliCanvas('nadou', 'p1', state.scope)).rejects.toThrow('计费空间已切换')
    expect(current).toBe('0')
  })
  it('does not change the Nadou binding scope when display account metadata is refreshed', async () => {
    const display: { account?: string } = {}
    mocks.run.mockImplementation(async (_p, args) => args[0] === 'auth' ? { state: 'authenticated', account: display.account } : { profile: { environment: 'prod', nadouai_base_url: 'https://nadouproapi.iqiyi.com', credential_ref: 'a', account: display.account } })
    const before = await mediaCliStatus('nadou')
    display.account = 'masked display account'
    expect((await mediaCliStatus('nadou')).scope).toBe(before.scope)
  })
  it.each(['ready', 'creating'])('creates a Xiaoyunque canvas (%s) with separate string IDs and opens the returned overview URL', async state => {
    const original = mocks.run.getMockImplementation()!
    const url = 'https://xyq.jianying.com/novel/detail/canvas?projectId=9007199254740993123&overviewPippitAssetId=overview-123'
    mocks.run.mockImplementation((p, args, options) => args[0] === 'canvas' && args[1] === 'create'
      ? Promise.resolve({ state, canvas_asset_id: '9007199254740993999', project_id: '9007199254740993123', web_url: url }) : original(p, args, options))
    const scope = (await mediaCliStatus('xiaoyunque')).scope, requestId = randomUUID()
    const input = { scope, projectId: 'p1', spaceId: '42', name: ' 新画布 ', requestId }
    const result = await createMediaCliCanvas('xiaoyunque', input)
    expect(result).toMatchObject({ initializing: state === 'creating', canvas: { id: '9007199254740993999', name: '新画布', spaceId: '42', remoteProjectId: '9007199254740993123', url } })
    expect(mocks.run).toHaveBeenCalledWith('xiaoyunque', ['canvas', 'create', '--title', '新画布', '--request-id', requestId, '--team-id', '42', '--wait', '--timeout', '2m'], expect.anything())
    expect(await mediaCliCanvasUrl('xiaoyunque', { ...input, id: result.canvas.id })).toBe(url)
    expect((await mediaCliCanvases('xiaoyunque', 'p2')).current).toBeNull()
    await createMediaCliCanvas('xiaoyunque', input)
    expect(mocks.run.mock.calls.filter(([, args]) => args[1] === 'create')).toHaveLength(1)
  })
  it('retains the creation receipt after readback fails and retries only verification', async () => {
    const original = mocks.run.getMockImplementation()!; let failRead = true
    mocks.run.mockImplementation((p, args, options) => {
      if (args[1] === 'create') return Promise.resolve({ state: 'ready', canvas_asset_id: 'canvas-new', project_id: '123', web_url: 'https://xyq.jianying.com/novel/detail/canvas?projectId=123&canvasId=canvas-new' })
      if (args.includes('get_snapshot') && failRead) throw new Error('not readable yet')
      return original(p, args, options)
    })
    const input = { scope: (await mediaCliStatus('xiaoyunque')).scope, projectId: 'p1', spaceId: '42', name: 'Canvas', requestId: randomUUID() }
    await expect(createMediaCliCanvas('xiaoyunque', input)).rejects.toThrow('not readable yet')
    expect((await mediaCliCanvases('xiaoyunque', 'p1')).current).toBeNull()
    failRead = false; await createMediaCliCanvas('xiaoyunque', input)
    expect((await mediaCliCanvases('xiaoyunque', 'p1')).current?.id).toBe('canvas-new')
    expect(mocks.run.mock.calls.filter(([, args]) => args[1] === 'create')).toHaveLength(1)
  })
  it.each(['MATCHED', 'MISMATCHED'])('creates Nadou in an explicit space and only binds a verified destination (%s)', async targetVerification => {
    let current = '0'
    mocks.run.mockImplementation(async (_p, args) => {
      if (args[0] === 'auth') return { state: 'authenticated' }
      if (args[0] === 'config') return { profile: { environment: 'prod', nadouai_base_url: 'https://nadouproapi.iqiyi.com', credential_ref: 'a' } }
      if (args.join(' ') === 'space list') return { spaces: [{ id: '0' }, { id: '42' }], current_id: current }
      if (args[0] === 'space') { if (args[1] === 'use') current = args[2]; return { current: { id: current } } }
      if (args[1] === 'list') return { canvases: [] }
      if (args[1] === 'create') return { workflow_id: 'canvas-new', target_verification: targetVerification, canvasEntryUrl: 'https://nadoupro.iqiyi.com/canvaspro/edit/canvas-new?source=create' }
      if (args[1] === 'info') return { workflow_id: 'canvas-new', group_id: '42' }
      if (args[1] === 'get') return { nodes: [] }
      throw new Error('unexpected command')
    })
    const input = { scope: (await mediaCliStatus('nadou')).scope, projectId: 'p1', spaceId: '42', name: '新画布', requestId: randomUUID() }
    if (targetVerification !== 'MATCHED') {
      await expect(createMediaCliCanvas('nadou', input)).rejects.toThrow('目标归属未确认')
      expect((await mediaCliCanvases('nadou', 'p1')).current).toBeNull(); expect(current).toBe('0'); return
    }
    const { canvas } = await createMediaCliCanvas('nadou', input)
    expect(mocks.run).toHaveBeenCalledWith('nadou', ['canvas', 'create', '新画布', '--group-id', '42'], expect.anything())
    expect(current).toBe('42'); current = '0'
    expect(await mediaCliCanvasUrl('nadou', { ...input, id: canvas.id })).toBe('https://nadoupro.iqiyi.com/canvaspro/edit/canvas-new?source=create')
    expect(current).toBe('0')
    await expect(mediaCliCanvasUrl('nadou', { ...input, id: 'other-canvas' })).rejects.toThrow('绑定已改变')
  })
  it('syncs dynamic catalog and retires removed entries while keeping explicit disabled preference', async () => {
    mocks.catalog.models = [{ vendorKey: 'xiaoyunque', modelKey: 'xiaoyunque:image:Dynamic model', enabled: false, meta: {} }, { vendorKey: 'xiaoyunque', modelKey: 'gone', enabled: true, meta: {} }]
    expect(await syncMediaCliModels('xiaoyunque')).toEqual({ updated: 1, skipped: 0 })
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'xiaoyunque:image:Dynamic model', enabled: false, meta: expect.objectContaining({ mediaCliAvailable: true }) }))
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'gone', enabled: false }))
    expect(mocks.key.mock.calls[0][0].apiKey).toMatch(/^media-cli-session:/)
  })
  it('does not revoke a current session because a retired model belongs to a previous account', async () => {
    const { scope } = await mediaCliStatus('xiaoyunque')
    mocks.catalog.models = [{ vendorKey: 'xiaoyunque', enabled: true, meta: { mediaCliScope: scope } }, { vendorKey: 'xiaoyunque', enabled: false, meta: { mediaCliScope: 'old-account', mediaCliAvailable: false } }]
    mocks.clear.mockClear()
    expect((await mediaCliStatus('xiaoyunque')).loggedIn).toBe(true)
    expect(mocks.clear).not.toHaveBeenCalled()
  })
  it('does not erase a working catalog when discovery fails', async () => {
    mocks.run.mockImplementation(async (_p, args) => args[0] === 'status' ? { logged_in: true, credential_scope: 'a' } : { models: 'bad protocol' })
    await expect(syncMediaCliModels('xiaoyunque')).rejects.toThrow('保留原目录')
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('rejects account changes during model discovery before committing any catalog', async () => {
    let identityCalls = 0
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(async (p, args, ...rest) => args[0] === 'status' ? { logged_in: true, credential_scope: ++identityCalls === 1 ? 'a' : 'b' } : original(p, args, ...rest))
    await expect(syncMediaCliModels('xiaoyunque')).rejects.toThrow('账号已退出或变更')
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})
