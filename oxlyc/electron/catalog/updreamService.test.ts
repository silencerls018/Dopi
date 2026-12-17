import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cacheApiKeyRecords, decryptApiKeyRecord } from './secrets'
import { mutateCatalog, readCatalog, upsertModelCatalogVendorApiKey } from './catalogStore'
import { runMediaProcess } from './mediaCliProcess'
import { UPDREAM_BASE_URL, updreamRoot } from './updreamInstaller'
import { assertUpdreamIdentity, initializeUpdreamIdentity, updreamIdentity } from './updreamProcess'
import {
  createUpdreamCanvas, selectUpdreamCanvas, syncUpdreamModels, updreamBoundCanvas, updreamCanvases,
  updreamCanvasUrl, updreamLogin, updreamLogout, updreamStatus,
} from './updreamService'

vi.mock('electron', async () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR },
  safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage,
}))
vi.mock('./updreamInstaller', async importOriginal => ({
  ...await importOriginal<typeof import('./updreamInstaller')>(),
  updreamInstallation: async () => ({ binary: 'updream-test', version: '0.2.0', needsUpdate: false }),
}))
vi.mock('./mediaCliProcess', async importOriginal => ({
  ...await importOriginal<typeof import('./mediaCliProcess')>(), runMediaProcess: vi.fn(),
}))

const run = vi.mocked(runMediaProcess)
const apiKey = 'sk-test-updream-account'
const remote = { project_id: '1901234567891234567', name: '远端项目' }
const other = { project_id: '1901234567891234568', name: '新项目' }
const ok = (data: unknown) => ({ code: 0, stdout: JSON.stringify({ schema: 'updream.cli/v1', ok: true, data }), stderr: '' })
const fail = (code: string) => ({
  code: 1, stdout: JSON.stringify({ schema: 'updream.cli/v1', ok: false, error: { code, message: 'Denied ' + apiKey } }), stderr: '',
})
let root: string
let requested: string[][]
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'updream-svc-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  vi.stubEnv('UPDREAM_BASE_URL', 'https://invalid.example.test')
  vi.stubEnv('UPDREAM_API_KEY', 'another-account')
  vi.stubEnv('UPDREAM_PROJECT', 'wrong-project')
  requested = []
  run.mockReset().mockImplementation(async (_binary, args, { env }) => {
    expect(env.UPDREAM_BASE_URL).toBe(UPDREAM_BASE_URL)
    expect(env.UPDREAM_PROJECT).toBeUndefined()
    expect(env.USERPROFILE).toBe(path.join(root, 'updream', 'profile'))
    expect(args.join(' ')).not.toContain(apiKey)
    requested.push(args)
    const cmd = args[0] === '--team' ? args.slice(2) : args
    if (cmd[0] === 'auth') return ok({
      authenticated: true, user: { id: '111', username: '创作者' }, api_key: 'sk-masked', base_url: UPDREAM_BASE_URL,
      credits: { balance_credits: '300.5' },
    })
    if (cmd[0] === 'model') return ok({ type: cmd[3], models: [{ value: cmd[3], label: '云端模型' }] })
    if (cmd[1] === 'list') return ok({ items: [remote], total: 1 })
    if (cmd[1] === 'get') return ok(cmd[2] === other.project_id ? other : remote)
    if (cmd[1] === 'create') return ok(other)
    if (cmd[1] === 'open') return ok({ url: 'https://www.updream.cn/canvas?project=' + cmd[2], project_id: cmd[2] })
    throw new Error('Unexpected command')
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { force: true, recursive: true })
})

describe('Updream official CLI account / model / project boundaries', () => {
  it('keeps credentials out of the CLI config, status and catalog, and restores the encrypted account', async () => {
    const connection = await updreamLogin({ apiKey })
    expect(connection).toMatchObject({ loggedIn: true, accountName: '创作者', points: 300.5 })
    expect(JSON.stringify(connection)).not.toContain('sk-')
    expect(run.mock.calls[0][2].env.UPDREAM_API_KEY).toBe(apiKey)
    expect(fs.readFileSync(path.join(updreamRoot(), 'account.json'), 'utf8')).not.toContain(apiKey)
    expect(fs.existsSync(path.join(updreamRoot(), 'profile', '.updream', 'cli.json'))).toBe(false)
    await cacheApiKeyRecords('updream', [])
    await initializeUpdreamIdentity()
    expect(assertUpdreamIdentity(connection.scope).apiKey).toBe(apiKey)
    const [first, second] = await Promise.all([syncUpdreamModels(), syncUpdreamModels()])
    expect(first).toMatchObject({ updated: 5 })
    expect(second).toEqual(first)
    expect(requested.filter(args => args[0] === 'model')).toHaveLength(5)
    const state = readCatalog()
    expect(state.models.some(model => model.vendorKey === 'updream' && model.kind === 'text')).toBe(false)
    expect(state.vendors.find(v => v.key === 'updream')?.meta).toMatchObject({
      updreamTextModels: [{ modelKey: 'updream-text-text', kind: 'text', meta: { updreamScope: connection.scope } }],
    })
    expect(decryptApiKeyRecord(readCatalog().apiKeysByVendor.updream)).toBe('updream-session:' + connection.scope)
    expect((await updreamStatus()).modelsInitialized).toBe(true)
    await updreamLogout()
    expect(updreamIdentity().apiKey).toBe('')
    expect(readCatalog().apiKeysByVendor.updream).toBeUndefined()
  })

  it('validates a replacement key before changing the existing connection and redacts errors', async () => {
    await updreamLogin({ apiKey })
    run.mockResolvedValueOnce(fail('AUTH_INVALID'))
    await expect(updreamLogin({ apiKey: 'sk-replacement' })).rejects.toThrow('Denied [redacted]')
    expect(updreamIdentity().apiKey).toBe(apiKey)
    await expect(updreamLogin({ apiKey, teamId: '--project' })).rejects.toThrow('团队 ID')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('verifies an unchanged snowflake ID, binds by local project, and isolates personal and team spaces', async () => {
    const { scope } = await updreamLogin({ apiKey })
    const input = { scope, id: remote.project_id, projectId: 'p' }
    expect((await selectUpdreamCanvas(input)).current.id).toBe(remote.project_id)
    expect(await updreamCanvasUrl(input)).toBe('https://www.updream.cn/canvas?project=' + remote.project_id)
    expect((await updreamCanvases('second')).current).toBeNull()
    const team = await updreamLogin({ apiKey: '', teamId: '345' })
    expect(team.scope).not.toBe(scope)
    expect(requested.at(-1)?.slice(0, 2)).toEqual(['--team', '345'])
    expect(() => updreamBoundCanvas('p', scope)).toThrow('账号或空间')
    expect(updreamBoundCanvas('p', team.scope)).toBeNull()
    await updreamLogin({ apiKey: 'sk-rotated' })
    expect(updreamBoundCanvas('p', scope)?.id).toBe(remote.project_id)
    run.mockResolvedValueOnce(ok({ url: 'https://bad.example/', project_id: remote.project_id }))
    await expect(updreamCanvasUrl(input)).rejects.toThrow('地址验证失败')
  })

  it('recovers a created project from a receipt without repeating creation', async () => {
    const { scope } = await updreamLogin({ apiKey })
    const input = { scope, projectId: 'p', name: '新项目', requestId: randomUUID() }
    expect((await createUpdreamCanvas(input)).current.id).toBe(other.project_id)
    expect((await createUpdreamCanvas(input)).current.id).toBe(other.project_id)
    expect(requested.filter(args => args[1] === 'create')).toHaveLength(1)
    await expect(createUpdreamCanvas({ ...input, name: '不同目标' })).rejects.toThrow('创建目标已改变')
    await expect(createUpdreamCanvas({ ...input, scope: '' })).rejects.toThrow('账号或空间')
    expect(requested.filter(args => args[1] === 'create')).toHaveLength(1)
  })

  it('preserves manually disabled models, retains failed directories and rejects stale synchronization', async () => {
    await updreamLogin({ apiKey })
    await syncUpdreamModels()
    const image = readCatalog().models.find(m => m.modelKey === 'updream-image-image')!
    mutateCatalog(tx => tx.upsertModel({ ...image, enabled: false }))
    run.mockResolvedValueOnce(ok({ type: 'image', unexpected: true }))
    expect((await syncUpdreamModels()).message).toContain('图片目录读取失败')
    expect(readCatalog().models.find(m => m.modelKey === image.modelKey)?.enabled).toBe(false)
    run.mockImplementationOnce(async () => {
      await updreamLogout()
      return ok({ models: [] })
    })
    await expect(syncUpdreamModels()).rejects.toThrow('账号或空间')
    expect(readCatalog().apiKeysByVendor.updream).toBeUndefined()
  })

  it('preserves an older user-configured vendor with the same identifier', async () => {
    mutateCatalog(tx => tx.upsertVendor({ key: 'updream', baseUrlHint: 'https://custom.example' }))
    await upsertModelCatalogVendorApiKey('updream', { apiKey: 'custom-key' })
    await expect(updreamLogin({ apiKey })).rejects.toThrow('自定义')
    await updreamLogout()
    expect(decryptApiKeyRecord(readCatalog().apiKeysByVendor.updream)).toBe('custom-key')
    expect(run).not.toHaveBeenCalled()
  })
})
