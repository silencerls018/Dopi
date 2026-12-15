import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const mocks = vi.hoisted(() => ({ root: '', scope: 'account-a', cli: vi.fn(), upsert: vi.fn(), key: vi.fn(), clear: vi.fn(), rows: [] as Record<string, unknown>[] }))
vi.mock('./oiioiiProcess', () => ({
  oiioiiRoot: () => mocks.root, oiioiiIdentity: () => ({ scope: mocks.scope, apiKey: 'test', baseUrl: 'https://api.oiioii.ai' }),
  assertOiioiiIdentity: (scope: string) => { if (!scope || scope !== mocks.scope) throw new Error('账号已变更'); return { scope, apiKey: 'test', baseUrl: 'https://api.oiioii.ai' } },
  runOiioiiCli: mocks.cli, resolveOiioiiInstallation: () => null, safeOiioiiError: String,
}))
vi.mock('./catalogStore', () => ({ prepareCatalogApiKey: async (vendorKey: string, payload: object) => ({ vendorKey, ...payload }), readCatalog: () => ({ models: mocks.rows }), clearModelCatalogVendorApiKey: mocks.clear,
  mutateCatalog: (fn: (tx: unknown) => unknown) => fn({ upsertModel: mocks.upsert, upsertApiKey: mocks.key, upsertVendor: vi.fn(), upsertMapping: vi.fn() }) }))
import { oiioiiCanvases, selectOiioiiCanvas, syncOiioiiModels } from './oiioiiService'
const row = { id: 10, key: 'image', name: 'Image', domain: 'image', generation_input_contract: { media: {}, prompt_only_supported: true } }
beforeEach(() => {
  vi.clearAllMocks(); mocks.scope = 'account-a'; mocks.rows = []; mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'oiioii-service-test-'))
  mocks.cli.mockImplementation(async (args: string[]) => {
    if (args[0] === 'inspect') return { models: [row, { ...row, id: 11, members_only: true }] }
    if (args[0] === 'points') return { tier: 'free', points: 100 }
    if (args[0] === 'workspaces') return { workspaces: [{ workspace_id: 'canvas-a', name: 'A' }, { workspace_id: 'canvas-b', name: 'B' }], has_more: false }
    throw new Error('Unexpected command')
  })
})
afterEach(() => fs.rmSync(mocks.root, { recursive: true, force: true }))
describe('OiiOii account/catalog/canvas boundary', () => {
  it('synchronizes in one transaction, filters membership and preserves a manual disabled choice', async () => {
    mocks.rows = [{ vendorKey: 'oiioii', modelKey: 'oiioii-10', enabled: false }]
    expect(await syncOiioiiModels()).toEqual({ updated: 1, restricted: 1, skipped: 0 })
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'oiioii-10', enabled: false }))
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'oiioii-11', enabled: false }))
    expect(mocks.key).toHaveBeenCalledWith({ vendorKey: 'oiioii', apiKey: 'oiioii-session:account-a', enabled: true })
    expect(mocks.cli.mock.calls.every(([args]) => ['inspect', 'points'].includes(args[0]))).toBe(true)
  })
  it('does not publish an old account response after credential switching', async () => {
    mocks.cli.mockImplementation(async (args: string[]) => { if (args[0] === 'inspect') { mocks.scope = 'account-b'; return { models: [row] } } return { tier: 'member' } })
    await expect(syncOiioiiModels()).rejects.toThrow('账号已变更')
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
  it('retains catalog on protocol/network errors and disables vanished models on a successful refresh', async () => {
    mocks.cli.mockRejectedValueOnce(new Error('network'))
    await expect(syncOiioiiModels()).rejects.toThrow('network'); expect(mocks.upsert).not.toHaveBeenCalled()
    mocks.rows = [{ vendorKey: 'oiioii', modelKey: 'retired', enabled: true }]
    await syncOiioiiModels()
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'retired', enabled: false }))
  })
  it('persists independent project selections without changing official CLI defaults', async () => {
    await selectOiioiiCanvas({ scope: mocks.scope, projectId: 'project-a', id: 'canvas-a' })
    await selectOiioiiCanvas({ scope: mocks.scope, projectId: 'project-b', id: 'canvas-b' })
    expect((await oiioiiCanvases('project-a')).current?.id).toBe('canvas-a')
    expect((await oiioiiCanvases('project-b')).current?.id).toBe('canvas-b')
    mocks.scope = 'account-b'
    expect((await oiioiiCanvases('project-a')).current).toBeNull()
    expect(mocks.cli.mock.calls.every(([args]) => args[0] === 'workspaces')).toBe(true)
  })
  it('fails selection without replacing the prior binding and reports a removed canvas', async () => {
    await selectOiioiiCanvas({ scope: mocks.scope, projectId: 'project-a', id: 'canvas-a' })
    await expect(selectOiioiiCanvas({ scope: mocks.scope, projectId: 'project-a', id: 'missing' })).rejects.toThrow('不在')
    mocks.cli.mockResolvedValue({ workspaces: [], has_more: false })
    expect(await oiioiiCanvases('project-a')).toMatchObject({ current: { id: 'canvas-a' }, missing: true })
  })
  it('coalesces refreshes and rejects non-progressing pagination', async () => {
    const first = syncOiioiiModels(); expect(syncOiioiiModels()).toBe(first); await first
    mocks.cli.mockResolvedValue({ workspaces: [], has_more: true, next_cursor: 'same' })
    await expect(oiioiiCanvases('project-a')).rejects.toThrow('分页未推进')
    mocks.cli.mockResolvedValue({ workspaces: [], has_more: true })
    await expect(oiioiiCanvases('project-a')).rejects.toThrow('缺少游标')
  })
})
