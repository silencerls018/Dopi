import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
vi.mock('electron', async () => ({ app: { getPath: () => process.env.OXLYC_SETTINGS_DIR }, safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage }))
vi.mock('../hardenedFetch', () => ({ hardenedFetch: vi.fn() }))
import { hardenedFetch } from '../hardenedFetch'
import { RUNNINGHUB_ACCOUNT_STATUS_URL } from './runninghubAccessCheck'
import { syncRunningHubModels, RUNNINGHUB_REGISTRY_URL } from './runninghubModelSync'
import { prepareCatalogApiKey, mutateCatalog, readCatalog, listModelCatalogModels, upsertModelCatalogVendorApiKey } from './catalogStore'
import { runningHubAccessDenied } from './runninghubAccess'
import { findExecutableModel } from './executableModel'
import { youchuanV82 } from '../../tests/fixtures/runninghubRoutingFixture'
import { compileRunningHubEndpoint } from './runninghubSchema'

let root: string, apiType: unknown, accountCode: unknown
const reply = (value: unknown, status = 200) => ({ status, bytes: Buffer.from(JSON.stringify(value)) }) as Awaited<ReturnType<typeof hardenedFetch>>
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-permissions-')); vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  apiType = 'SHARED'; accountCode = 0
  vi.mocked(hardenedFetch).mockReset().mockImplementation(async url => {
    if (url === RUNNINGHUB_ACCOUNT_STATUS_URL) return reply({ code: accountCode, data: { apiType } })
    if (url === RUNNINGHUB_REGISTRY_URL) return reply([youchuanV82])
    throw new Error('Unexpected network destination')
  })
  const prepared = await prepareCatalogApiKey('runninghub', { apiKey: 'fixture-permission-secret', enabled: true })
  mutateCatalog(tx => {
    tx.upsertVendor({ key: 'runninghub', name: 'RunningHub', enabled: true, authType: 'bearer', baseUrlHint: 'https://www.runninghub.cn/openapi/v2' })
    tx.upsertApiKey(prepared)
    tx.upsertModel({ vendorKey: 'runninghub', modelKey: youchuanV82.endpoint, kind: 'image', enabled: true,
      meta: { runninghubSchema: { version: 1, modelKey: youchuanV82.endpoint, endpoints: [compileRunningHubEndpoint(youchuanV82)] } } })
    tx.upsertModel({ vendorKey: 'runninghub', modelKey: 'my-workflow', kind: 'image', enabled: true, customCall: { script: 'return {}' } })
  })
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

describe('RunningHub refresh checks permissions before reading the public directory', () => {
  it.each(['NORMAL', 'EXCLUSIVE'])('hides every standard model for %s with one read-only lookup and no generation', async type => {
    apiType = type
    expect(await syncRunningHubModels()).toMatchObject({ ok: false, added: 0, message: expect.stringContaining('企业级-共享') })
    expect(hardenedFetch).toHaveBeenCalledTimes(1)
    expect(hardenedFetch).toHaveBeenCalledWith(RUNNINGHUB_ACCOUNT_STATUS_URL, expect.objectContaining({
      method: 'POST', body: { apikey: 'fixture-permission-secret' }, allowRedirect: false,
      headers: { Authorization: 'Bearer fixture-permission-secret', 'Content-Type': 'application/json' },
    }))
    expect(listModelCatalogModels({ enabled: true }).map(m => m.modelKey)).toEqual(['my-workflow'])
    expect(readCatalog().models[0].enabled).toBe(true)
    expect(() => findExecutableModel('runninghub', youchuanV82.endpoint)).toThrow('企业级-共享')
    expect(JSON.stringify(readCatalog())).not.toContain('fixture-permission-secret')
  })

  it('rechecks a denied key, restores saved selections for SHARED and never forwards credentials to GitHub', async () => {
    apiType = 'NORMAL'; await syncRunningHubModels()
    apiType = 'SHARED'; vi.mocked(hardenedFetch).mockClear()
    expect((await syncRunningHubModels()).ok).toBe(true)
    expect(vi.mocked(hardenedFetch).mock.calls.map(c => c[0])).toEqual([RUNNINGHUB_ACCOUNT_STATUS_URL, RUNNINGHUB_REGISTRY_URL])
    expect(JSON.stringify(vi.mocked(hardenedFetch).mock.calls[1])).not.toContain('fixture-permission-secret')
    expect(vi.mocked(hardenedFetch).mock.calls[1][1]?.headers).toBeUndefined()
    expect(runningHubAccessDenied(readCatalog())).toBe(false)
    const model = listModelCatalogModels({ enabled: true }).find(m => m.modelKey === youchuanV82.endpoint)!
    expect(model.meta).toMatchObject({ runninghubAccessStatus: 'allowed' })
    // A projected model echoed by the renderer must not verify the next credential.
    mutateCatalog(tx => tx.upsertModel(model))
    await upsertModelCatalogVendorApiKey('runninghub', { apiKey: 'different-key', enabled: true })
    expect(listModelCatalogModels()[0].meta).not.toHaveProperty('runninghubAccessStatus')
  })

  it.each([undefined, 'NEW_TYPE', 'MEMBER', 2])('does not call unknown apiType %s usable or import a directory', async type => {
    apiType = type
    const before = readCatalog()
    expect(await syncRunningHubModels()).toMatchObject({ ok: false, message: expect.stringContaining('未返回可确认') })
    expect(hardenedFetch).toHaveBeenCalledTimes(1)
    expect(readCatalog()).toEqual(before)
  })

  it('does not confuse invalid credentials or a network failure with a model permission denial', async () => {
    accountCode = 401
    const before = readCatalog()
    expect(await syncRunningHubModels()).toMatchObject({ ok: false, message: expect.stringContaining('Key 验证') })
    vi.mocked(hardenedFetch).mockRejectedValueOnce(new Error('network failed with fixture-permission-secret'))
    const failure = await syncRunningHubModels()
    expect(failure).toMatchObject({ ok: false, message: expect.stringContaining('暂时无法查询') })
    expect(failure.message).not.toContain('fixture-permission-secret')
    expect(readCatalog()).toEqual(before)
  })

  it('ignores a permission response if the key changed while checking it', async () => {
    vi.mocked(hardenedFetch).mockImplementationOnce(async () => {
      await upsertModelCatalogVendorApiKey('runninghub', { apiKey: 'replacement', enabled: true })
      return reply({ code: 0, data: { apiType: 'NORMAL' } })
    })
    expect(await syncRunningHubModels()).toMatchObject({ ok: false, message: expect.stringContaining('配置已更改') })
    expect(runningHubAccessDenied(readCatalog())).toBe(false)
    expect(hardenedFetch).toHaveBeenCalledTimes(1)
  })
})
