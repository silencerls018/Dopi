import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ root: '', scope: 'flova-a', run: vi.fn(), models: [] as Record<string, unknown>[], keys: {} as Record<string, { apiKey: string; enabled: boolean }>, upsert: vi.fn(), mapping: vi.fn() }))
vi.mock('./flovaCli', async original => ({ ...await original<typeof import('./flovaCli')>(), creativeRoot: (p: string) => path.join(mocks.root, p), flovaInstallation: () => ({ version: '0.0.15', binary: 'fixture' }), flovaCredentialScope: () => mocks.scope, runFlova: mocks.run }))
vi.mock('./mediaCliService', () => ({ validProject: (id: string) => { if (!id) throw new Error('project required'); return id } }))
vi.mock('./secrets', () => ({ decryptApiKeyRecord: (key?: { apiKey: string }) => key?.apiKey || '' }))
vi.mock('./catalogStore', () => ({ prepareCatalogApiKey: async (vendorKey: string, payload: object) => ({ vendorKey, ...payload }), readCatalog: () => ({ models: mocks.models, apiKeysByVendor: mocks.keys }), clearModelCatalogVendorApiKey: (p: string) => { delete mocks.keys[p] },
  mutateCatalog: (fn: (tx: unknown) => void) => fn({ upsertVendor: vi.fn(), upsertModel: mocks.upsert, upsertMapping: mocks.mapping, upsertApiKey: (key: { vendorKey: string; apiKey: string; enabled: boolean }) => { mocks.keys[key.vendorKey] = key } }) }))
import { creativeProjects, creativeStatus, saveCreativeKey, selectCreativeProject, syncCreativeModels, boundCreativeProject, disconnectCreative, createCreativeProject, loginFlova } from './creativeMediaService'

beforeEach(() => {
  vi.clearAllMocks(); mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'creative-service-')); mocks.models = []; mocks.keys = {}; mocks.scope = 'flova-a'
  mocks.run.mockImplementation(async args => {
    if (args[0] === 'auth') return { token_stored: true, auth_mode: 'normal', api_base: 'https://service.flova.ai/api/agent/v3' }
    if (args[0] === 'project') return args[1] === 'list' ? { projects: [{ project_id: 'remote-a', name: 'A', project_url: 'https://flova.tv/project/remote-a' }] } : { project_id: args[2] }
    if (args[0] === 'model') return args[1] === 'list' ? { models: [{ model_key: 'actual-key', name: 'Actual model' }, { model_key: 'disabled', available: false }] } : { available: true }
    throw new Error('Unexpected fixture command')
  })
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(mocks.root, { recursive: true, force: true }) })
describe('creative provider configuration', () => {
  it('binds a just-listed project without more network reads when TLS becomes unavailable', async () => {
    await creativeProjects('local-a')
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'project' ? Promise.reject(new Error('net/http: TLS handshake timeout')) : original(args))
    mocks.run.mockClear()
    await expect(selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'remote-a' })).resolves.toMatchObject({ id: 'remote-a', name: 'A' })
    expect((await boundCreativeProject('local-a', 'flova-a')).id).toBe('remote-a')
    expect(mocks.run.mock.calls.some(([args]) => args[0] === 'project')).toBe(false)
  })
  it('expires the selection snapshot and preserves the prior binding on refresh failure', async () => {
    await selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'remote-a' })
    const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + 301_000)
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'project' ? Promise.reject(new Error('TLS handshake timeout')) : original(args))
    await expect(selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'remote-a' })).rejects.toThrow('TLS handshake timeout')
    expect((await boundCreativeProject('local-a', 'flova-a')).id).toBe('remote-a')
  })
  it('never uses a snapshot across accounts or accepts caller-modified project entries', async () => {
    const state = await creativeProjects('local-a'); state.projects[0].id = 'forged'
    await expect(selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'forged' })).rejects.toThrow('当前账号')
    mocks.scope = 'flova-b'
    await expect(selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'remote-a' })).rejects.toThrow('连接已移除或变更')
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'project' ? Promise.resolve({ projects: [] }) : original(args))
    await expect(selectCreativeProject({ projectId: 'local-a', scope: 'flova-b', id: 'remote-a' })).rejects.toThrow('当前账号')
    await expect(boundCreativeProject('local-a', 'flova-b')).rejects.toThrow('选择 Flova 项目')
  })
  it('does not turn failed cold-selection verification into a trusted retry', async () => {
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'project' && args[1] === 'info' ? Promise.resolve({ project_id: 'wrong-id' }) : original(args))
    const input = { projectId: 'local-a', scope: 'flova-a', id: 'remote-a' }
    await expect(selectCreativeProject(input)).rejects.toThrow('身份未确认')
    await expect(selectCreativeProject(input)).rejects.toThrow('身份未确认')
    await expect(boundCreativeProject('local-a', 'flova-a')).rejects.toThrow('选择 Flova 项目')
  })
  it('discards a verified list on explicit logout even if credentials are later identical', async () => {
    await creativeProjects('local-a'); await disconnectCreative('flova')
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'project' ? Promise.reject(new Error('TLS handshake timeout')) : original(args))
    await expect(selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'remote-a' })).rejects.toThrow('TLS handshake timeout')
  })

  it('allows project selection while model discovery is pending', async () => {
    let release!: () => void, entered!: () => void
    const held = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { entered = resolve })
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(async args => {
      if (args[0] === 'model') { entered(); await held }
      return original(args)
    })
    const scan = syncCreativeModels('flova'); await started
    try {
      await selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'remote-a' })
      expect((await creativeProjects('local-a')).current?.id).toBe('remote-a')
      expect((await creativeStatus('flova')).modelsInitialized).toBe(true)
    } finally { release(); await scan }
  })
  it('persists a failed first scan and still permits a manual retry', async () => {
    expect((await creativeStatus('flova')).modelsInitialized).toBe(false)
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'model' ? Promise.reject(new Error('Network unavailable')) : original(args))
    await expect(syncCreativeModels('flova')).rejects.toThrow('Network unavailable')
    expect((await creativeStatus('flova')).modelsInitialized).toBe(true)
    mocks.scope = 'flova-b'; expect((await creativeStatus('flova')).modelsInitialized).toBe(false)
    mocks.scope = 'flova-a'; mocks.run.mockImplementation(original)
    await expect(syncCreativeModels('flova')).resolves.toEqual({ updated: 2, skipped: 2 })
  })
  it('recognizes an existing account catalog without requiring a new first scan', async () => {
    mocks.models = [{ vendorKey: 'flova', enabled: false, meta: { creativeScope: 'flova-a' } }]
    expect((await creativeStatus('flova')).modelsInitialized).toBe(true)
  })
  it('waits for login verification and coalesces overlapping model syncs', async () => {
    let finishLogin!: () => void, accountStarted!: () => void
    const started = new Promise<void>(resolve => { accountStarted = resolve })
    const account = new Promise<void>(resolve => { finishLogin = resolve })
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(async args => {
      if (args[0] === 'account') { accountStarted(); await account; return { user_id: 'fixture' } }
      return original(args)
    })
    const login = loginFlova(); await started
    const syncing = [syncCreativeModels('flova'), syncCreativeModels('flova'), syncCreativeModels('flova')]
    const results = Promise.all(syncing)
    expect(mocks.run.mock.calls.some(([args]) => args[0] === 'model')).toBe(false)
    finishLogin(); await login
    await expect(results).resolves.toEqual(Array(3).fill({ updated: 2, skipped: 2 }))
    expect(mocks.run.mock.calls.filter(([args]) => args[0] === 'model' && args[1] === 'list')).toHaveLength(2)
  })
  it('does not reuse a sync across a queued disconnect and recovers after its rejection', async () => {
    let release!: () => void, entered!: () => void, disconnected = false
    const started = new Promise<void>(resolve => { entered = resolve })
    const held = new Promise<void>(resolve => { release = resolve })
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(async args => {
      if (args[0] === 'model' && args[1] === 'list') { entered(); await held }
      if (args[0] === 'auth' && args[1] === 'logout') { disconnected = true; return {} }
      if (args[0] === 'auth' && args[1] === 'status' && disconnected) return { token_stored: false }
      return original(args)
    })
    const first = syncCreativeModels('flova'); await started
    const disconnect = disconnectCreative('flova')
    const afterDisconnect = syncCreativeModels('flova')
    const outcomes = Promise.allSettled([first, disconnect, afterDisconnect])
    expect(disconnected).toBe(false)
    release()
    const [synced, removed, rejected] = await outcomes
    expect(synced.status).toBe('fulfilled'); expect(removed.status).toBe('fulfilled')
    expect(rejected.status).toBe('rejected')
    if (rejected.status === 'rejected') expect(rejected.reason.message).toContain('连接已移除')
    expect(mocks.keys.flova).toBeUndefined()
    disconnected = false
    await expect(syncCreativeModels('flova')).resolves.toEqual({ updated: 2, skipped: 2 })
  })
  it('checks stored identity and the live account after login, and releases the login lock on failure', async () => {
    mocks.run.mockRejectedValueOnce(new Error('Authorization expired'))
    await expect(loginFlova()).rejects.toThrow('Authorization expired')
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'account' ? Promise.resolve({ user_id: 'fixture' }) : original(args))
    await loginFlova()
    expect(mocks.run.mock.calls.slice(-3).map(([args]) => args)).toEqual([['auth', 'login'], ['auth', 'status'], ['account', 'user']])
  })
  it.each(['seko', 'skywork'] as const)('%s key storage and capability sync do not call generation or claim a remote model list', async p => {
    await saveCreativeKey(p, 'fixture-key')
    const status = await creativeStatus(p); expect(status.connected).toBe(true)
    expect(JSON.stringify(status)).not.toContain('fixture-key')
    expect(await syncCreativeModels(p)).toEqual({ updated: 1, skipped: 0 })
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ vendorKey: p, meta: expect.objectContaining({ capabilityOnly: true, creativeScope: status.scope }) }))
    expect(mocks.run).not.toHaveBeenCalled()
    await saveCreativeKey(p, 'replacement-key'); expect((await creativeStatus(p)).scope).not.toBe(status.scope)
    await disconnectCreative(p); expect((await creativeStatus(p)).connected).toBe(false)
  })
  it('binds Flova per local project and account and validates selections before saving', async () => {
    await selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'remote-a' })
    expect((await creativeProjects('local-a')).current?.id).toBe('remote-a')
    expect((await creativeProjects('local-b')).current).toBeNull()
    await expect(selectCreativeProject({ projectId: 'local-a', scope: 'flova-a', id: 'foreign' })).rejects.toThrow('当前账号')
    expect((await boundCreativeProject('local-a', 'flova-a')).id).toBe('remote-a')
    mocks.scope = 'flova-b'; expect((await creativeProjects('local-a')).current).toBeNull()
  })
  it('uses returned Flova model keys, retires missing entries, and preserves user-disabled choices', async () => {
    mocks.models = [{ vendorKey: 'flova', modelKey: 'flova:image:actual-key', enabled: false, meta: {} }, { vendorKey: 'flova', modelKey: 'old', enabled: true, meta: { creativeScope: 'flova-a' } }]
    expect(await syncCreativeModels('flova')).toEqual({ updated: 2, skipped: 2 })
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'flova:image:actual-key', enabled: false }))
    expect(mocks.upsert).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'old', enabled: false }))
    expect(mocks.run.mock.calls.some(([a]) => a.includes('Actual model'))).toBe(false)
  })
  it('creates and verifies a Flova project once, keeps it visible before list propagation, and isolates the binding', async () => {
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'project' && args[1] === 'create' ? Promise.resolve({ project_id: 'new-project' }) : original(args))
    const input = { projectId: 'local-a', scope: 'flova-a', name: 'New project', requestId: randomUUID() }
    await createCreativeProject(input)
    expect(mocks.run).toHaveBeenCalledWith(['project', 'create', '--name', 'New project', '--description', 'Created from Dopi settings'])
    expect(await boundCreativeProject('local-a', 'flova-a')).toEqual({ id: 'new-project', name: 'New project', url: 'https://www.flova.ai/project/?id=new-project' })
    expect((await creativeProjects('local-a')).current?.id).toBe('new-project')
    expect((await creativeProjects('local-b')).current).toBeNull()
    await createCreativeProject(input)
    expect(mocks.run.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(1)
    expect(mocks.run.mock.calls.some(([args]) => args[0] === 'run' || args[0] === 'conversation')).toBe(false)
    mocks.scope = 'flova-b'
    expect((await creativeProjects('local-a')).current).toBeNull()
    await expect(createCreativeProject(input)).rejects.toThrow()
    expect(mocks.run.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(1)
  })
  it('keeps the catalog on an unknown Flova directory response', async () => {
    const original = mocks.run.getMockImplementation()!
    mocks.run.mockImplementation(args => args[0] === 'model' ? Promise.resolve({ unexpected: [] }) : original(args))
    await expect(syncCreativeModels('flova')).rejects.toThrow('保留原目录')
    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})
