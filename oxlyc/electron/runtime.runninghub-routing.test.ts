import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
let root = ''
vi.mock('electron', async () => ({ app: { getPath: () => root, getAppPath: () => process.cwd() }, safeStorage: (await import('./testSupport/testSafeStorage')).testSafeStorage }))
vi.mock('./catalog/runninghubAccessCheck', () => ({ checkRunningHubStandardAccess: vi.fn(async () => ({ status: 'denied', apiType: 'NORMAL', checkedAt: '2026-10-24T00:00:00.000Z' })) }))
import { youchuanV82 } from '../tests/fixtures/runninghubRoutingFixture'
import { compileRunningHubEndpoint } from './catalog/runninghubSchema'
import { prepareCatalogApiKey, mutateCatalog, readCatalog, listModelCatalogModels, getModelCatalogHealth, upsertModelCatalogVendorApiKey } from './catalog/catalogStore'
import { projectSettingsSnapshot } from './catalog/settingsSnapshot'
import { syncRunningHubModels } from './catalog/runninghubModelSync'
import { rememberRunningHubAccessDenied } from './catalog/runninghubAccessStore'
import { RUNNINGHUB_QUERY_OP, RUNNINGHUB_STATUS_MAPPING } from './catalog/runninghubShared'
import { buildNodeModelChangePatch } from '../src/workbench/generationCanvas/nodes/buildNodeModelChangePatch'
import { toCatalogModelOptions } from '../src/config/modelOptionMappers'
import { buildCatalogTaskRequest } from '../src/workbench/generationCanvas/runner/catalogTaskActions'
import { resolveExecutableNodeFromCatalog } from '../src/workbench/generationCanvas/runner/catalogTaskResolve'
import { createGenerationNode } from '../src/workbench/generationCanvas/model/graphOps'
import { mintSpendGrant } from './spendGrant'

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-routing-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root); vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(root, 'projects'))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); fs.rmSync(root, { recursive: true, force: true }) })

async function seed(legacy: boolean) {
  const endpoint = compileRunningHubEndpoint(youchuanV82)!
  if (legacy) {
    endpoint.mode = { ...endpoint.mode, id: 'edit', intent: 'character', transportTaskKind: 'image_edit' }
    endpoint.create.body = { ...endpoint.create.body as object, imageUrl: '{{request.extras.imageUrl}}', sref: '{{request.extras.sref}}' }
  }
  const schema = { version: 1, modelKey: youchuanV82.endpoint, endpoints: [endpoint] }
  const prepared = await prepareCatalogApiKey('runninghub', { apiKey: 'fixture-not-real', enabled: true })
  mutateCatalog(tx => {
    tx.upsertVendor({ key: 'runninghub', name: 'RunningHub', enabled: true, authType: 'bearer', baseUrlHint: 'https://www.runninghub.cn/openapi/v2' })
    tx.upsertApiKey(prepared)
    tx.upsertModel({ vendorKey: 'runninghub', modelKey: schema.modelKey, kind: 'image', enabled: true, meta: { runninghubSchema: schema } })
    tx.upsertMapping({ vendorKey: 'runninghub', modelKey: schema.modelKey, taskKind: endpoint.mode.transportTaskKind,
      enabled: true, create: endpoint.create, query: RUNNINGHUB_QUERY_OP, statusMapping: RUNNINGHUB_STATUS_MAPPING })
  })
  return readCatalog()
}

describe('RunningHub canvas selection through the real runtime transport', () => {
  it('remembers a 1014, hides standard models, blocks retry and confirms denial on refresh', async () => {
    await seed(false)
    mutateCatalog(tx => {
      tx.upsertModel({ vendorKey: 'runninghub', modelKey: 'my-workflow', kind: 'image', enabled: true })
      tx.upsertMapping({ vendorKey: 'runninghub', modelKey: 'my-workflow', taskKind: 'text_to_image', enabled: true,
        create: { method: 'POST', path: '/task/openapi/ai-app/run' } })
    })
    const denied = 'Access Denied: Standard Model API is restricted to Enterprise-Shared API Keys only.'
    const fetch = vi.fn(async () => Response.json({ errorCode: '1014', errorMessage: denied }))
    vi.stubGlobal('fetch', fetch)
    const { runTask } = await import('./runtime')
    const payload = { vendor: 'runninghub', request: { kind: 'text_to_image' as const, prompt: 'A tree',
      extras: { modelKey: youchuanV82.endpoint, nodeId: 'denied', grantId: mintSpendGrant({ nodeIds: ['denied'] }) } } }
    await expect(runTask(payload)).rejects.toThrow(denied)
    expect(listModelCatalogModels({ enabled: true }).map(m => m.modelKey)).toEqual(['my-workflow'])
    expect(readCatalog().models.find(m => m.modelKey === youchuanV82.endpoint)?.enabled).toBe(true)
    expect(projectSettingsSnapshot(readCatalog()).models.find(m => m.modelKey === youchuanV82.endpoint)).toMatchObject({ enabled: false, meta: { runninghubAccessDenied: true } })
    expect(getModelCatalogHealth().counts.enabledModels).toBe(1)
    await expect(runTask(payload)).rejects.toThrow('当前 Key 已被拒绝')
    expect(await syncRunningHubModels()).toMatchObject({ ok: false, message: expect.stringContaining('更换 Key') })
    expect(fetch).toHaveBeenCalledTimes(1)
    await upsertModelCatalogVendorApiKey('runninghub', { apiKey: 'fixture-not-real', enabled: true })
    expect(listModelCatalogModels({ enabled: true }).map(m => m.modelKey)).toEqual(['my-workflow'])
    await upsertModelCatalogVendorApiKey('runninghub', { apiKey: 'replacement-key', enabled: true })
    expect(listModelCatalogModels({ enabled: true })).toHaveLength(2)
    expect(projectSettingsSnapshot(readCatalog()).models.find(m => m.modelKey === youchuanV82.endpoint)?.meta).not.toHaveProperty('runninghubAccessDenied')
  }, 15000)

  it('does not apply an old key response, a different destination, or an unrelated error to the current key', async () => {
    await seed(false)
    const denied = new Error('标准模型API仅限企业级-共享API Key调用')
    const base = 'https://www.runninghub.cn/openapi/v2'
    expect(rememberRunningHubAccessDenied(denied, 'old-key', base)).toBe(false)
    expect(rememberRunningHubAccessDenied(denied, 'fixture-not-real', 'https://example.invalid')).toBe(false)
    expect(rememberRunningHubAccessDenied(new Error('403 Forbidden'), 'fixture-not-real', base)).toBe(false)
    expect(listModelCatalogModels({ enabled: true })).toHaveLength(1)
  })

  it.each([false, true])('routes a new/saved schema (legacy=%s) to the official endpoint, with optional references absent', async legacy => {
    const state = await seed(legacy), model = state.models[0]
    const node = { ...createGenerationNode({ id: 'rh-node', kind: 'image' }), prompt: 'A tree' }
    const options = toCatalogModelOptions([model])
    const patch = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: options, value: options[0].value, vendor: 'runninghub' })
    expect(patch.meta.runninghubSchema).toEqual(model.meta?.runninghubSchema)
    const selected = { ...node, ...patch, meta: { ...patch.meta, quality: '', aspectRatio: '16:9' } }
    const built = buildCatalogTaskRequest(selected, { grantId: mintSpendGrant({ nodeIds: [node.id] }) })
    expect(built.request.kind).toBe('text_to_image')
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://www.runninghub.cn/openapi/v2/youchuan/text-to-image-v82')
      expect(JSON.parse(String(init.body))).toEqual({ prompt: 'A tree', chaos: 0, aspectRatio: '16:9', hd: false })
      return Response.json({ taskId: `fixture-${legacy}`, status: 'RUNNING' })
    })
    vi.stubGlobal('fetch', fetch)
    const { runTask } = await import('./runtime')
    expect((await runTask(built)).status).toBe('running')
    expect(fetch).toHaveBeenCalledTimes(1)
  }, 15000)

  it('hydrates an old saved node before task selection, without mutating its prompt or model choices', async () => {
    const state = await seed(true)
    const old = { ...createGenerationNode({ id: 'old', kind: 'image' }), prompt: 'A tree', meta: { modelKey: youchuanV82.endpoint, modelVendor: 'runninghub', archetype: { id: `runninghub-schema:${youchuanV82.endpoint}`, modeId: 'edit' }, chaos: 42 } }
    const hydrated = await resolveExecutableNodeFromCatalog(old, {
      listCatalogModels: async () => state.models,
      listCatalogVendors: async () => state.vendors,
    })
    expect(old.meta).not.toHaveProperty('runninghubSchema')
    expect(hydrated.meta).toMatchObject({ chaos: 42, modelKey: youchuanV82.endpoint })
    expect(buildCatalogTaskRequest(hydrated).request.kind).toBe('text_to_image')
  })

  it('passes a connected reference through the schema projection into the native JSON body', async () => {
    const state = await seed(true), model = state.models[0]
    const node = { ...createGenerationNode({ id: 'reference', kind: 'image' }), prompt: 'A tree', meta: { modelKey: model.modelKey, modelVendor: 'runninghub', runninghubSchema: model.meta?.runninghubSchema } }
    const built = buildCatalogTaskRequest(node, { references: { referenceImages: ['https://example.invalid/input.png'] }, grantId: mintSpendGrant({ nodeIds: [node.id] }) })
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).imageUrl).toBe('https://example.invalid/input.png')
      return Response.json({ taskId: 'fixture-ref', status: 'RUNNING' })
    })
    vi.stubGlobal('fetch', fetch)
    const { runTask } = await import('./runtime')
    await runTask(built)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('rejects missing native mappings before any request instead of guessing /images/generations', async () => {
    await seed(false)
    mutateCatalog(tx => tx.upsertModel({ vendorKey: 'runninghub', modelKey: 'unmapped-image', enabled: true, kind: 'image' }))
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
    const { runTask } = await import('./runtime')
    await expect(runTask({ vendor: 'runninghub', request: { kind: 'text_to_image', prompt: 'A tree', extras: { modelKey: 'unmapped-image' } } })).rejects.toThrow('RunningHub 模型接口未配置')
    expect(fetch).not.toHaveBeenCalled()
  })
})

it.each(['text_to_3d', 'image_to_3d'])('rejects retired %s before looking up an account or spending', async kind => {
  const { runTask } = await import('./runtime')
  await expect(runTask({ vendor: 'runninghub', request: { kind, prompt: 'test' } })).rejects.toThrow('3D 模型生成已移除')
})
