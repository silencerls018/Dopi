import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.mock('electron', async () => ({ safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage }))
import { clearModelCatalogVendorApiKey, ensureBuiltinModelSeeds, listModelCatalogModels, readCatalog, upsertModelCatalogVendorApiKey } from '../catalog/catalogStore'
import { commitOnboardedModelToCatalog } from '../catalog/catalogCommit'
import { NEWAPI_IMAGE_CREATE_OP } from '../catalog/newapiTransport'
import { buildProfileHttpRequest } from '../catalog/profileHttpRequest'
import { selectTaskMapping } from '../catalog/types'
import { LIBTV_CURATED_MODELS } from '../catalog/libtv'
import * as libtvCli from '../catalog/libtvCli'
import { syncLibtvModels } from '../catalog/libtvModelSync'
import { getShotBlockingModelPreferences, setShotBlockingModelPreference } from '../settings/shotBlockingModelPreferences'
import type { CanvasChatActivity } from '../shared/canvasChat'
import { parseShotBlockingModelChoice } from '../shared/shotBlockingModelChoice'
import { listAvailableModels } from './availableModels'
import { beginCanvasAssistantTurn, canvasAssistantShotModel, scopedCanvasParams } from './canvasAssistantScope'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'connected-shot-models-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  ensureBuiltinModelSeeds()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

function initialVendors() {
  return [...new Set(listAvailableModels().filter(model => model.shotBlockingChoices?.initial).map(model => model.vendor))].sort()
}

it('offers unknown models added via the custom API flow and routes the selected model to its image endpoint', async () => {
  const vendorKey = 'custom-image-api'
  const modelKeys = ['studio/private-sketch', 'studio/private-paint']
  for (const modelKey of modelKeys) {
    await commitOnboardedModelToCatalog({ addedVia:'manual', userApiKey:'test-key', outcome:{ draft:{
      vendorKey, vendorBaseUrl:'https://custom.example', targetKind:'image', modelKey, mappingCreate:NEWAPI_IMAGE_CREATE_OP,
    } } })
  }
  const choices = listAvailableModels().filter(model => model.shotBlockingChoices?.initial)
  expect(choices.map(model => model.modelKey).sort()).toEqual([...modelKeys].sort())
  const choice = { vendor:vendorKey, modelKey:modelKeys[1] }
  expect(setShotBlockingModelPreference('initial', choice).selected.initial).toEqual(choice)
  const catalog = readCatalog()
  const selected = catalog.models.find(model => model.vendorKey === vendorKey && model.modelKey === choice.modelKey)!
  const mapping = selectTaskMapping(catalog.mappings, vendorKey, 'text_to_image', selected.modelKey)!
  expect(mapping.modelKey).toBeFalsy()
  const request = buildProfileHttpRequest({ vendor:catalog.vendors.find(v => v.key === vendorKey)!, model:selected,
    apiKey:'test-key', operation:mapping.create, request:{kind:'text_to_image',prompt:'两个人站在桌子的两端。'} })
  expect(request).toMatchObject({method:'POST',url:'https://custom.example/v1/images/generations',
    body:{model:choice.modelKey,prompt:'两个人站在桌子的两端。'}})
})

it('lists only connected image providers and preserves the generation modes of their real catalog models', async () => {
  expect(initialVendors()).toEqual([])
  await upsertModelCatalogVendorApiKey('kie', { apiKey: 'test-key' })
  expect(initialVendors()).toEqual(['kie'])
  await upsertModelCatalogVendorApiKey('libtv-live', { apiKey: 'test-login-sentinel' })
  expect(initialVendors()).toEqual(['kie', 'libtv-live'])

  await upsertModelCatalogVendorApiKey('kie', { apiKey: 'test-key', enabled: false })
  expect(initialVendors()).toEqual(['libtv-live'])
  const libtv = listAvailableModels()
  expect(libtv.every(model => model.vendor === 'libtv-live')).toBe(true)
  expect(libtv.filter(model => model.shotBlockingChoices?.edit).map(model => model.modelKey).sort())
    .toEqual(LIBTV_CURATED_MODELS.filter(model => model.kind === 'image' && !model.modelKey.startsWith('mj-')).map(model => model.modelKey).sort())
  expect(libtv.find(model => model.modelKey === 'lib-image-2.5-s')?.imageTaskKinds).toEqual(['text_to_image', 'image_edit'])
  expect(libtv.find(model => model.modelKey === 'qwen-edit')?.imageTaskKinds).toEqual(['image_edit'])
  expect(libtv.filter(model => model.kind === 'video').every(model => !model.shotBlockingChoices)).toBe(true)
})

it('uses the refreshed LibTV image directory for the chat, picker and saved choices', async () => {
  await upsertModelCatalogVendorApiKey('libtv-live', { apiKey: 'test-login-sentinel' })
  const saved = { vendor: 'libtv-live', modelKey: 'lib-image-2.5-s' }
  setShotBlockingModelPreference('initial', saved)
  const directory = [{ modelKey: 'new-image', modelName: 'New Image' }]
  vi.spyOn(libtvCli, 'runLibtvCli').mockImplementation(async args => ({
    code: 0, stderr: '', stdout: JSON.stringify(args[1] === 'search' ? { matches: args[3] === 'image' ? directory : [] } : {
      modality: 'image', schema: { modelKey: args[1], properties: {}, config: { generateTypes: { text: 1 } } },
    }),
  }))
  expect(await syncLibtvModels(true)).toMatchObject({ ok: true, updated: 1 })
  ensureBuiltinModelSeeds()
  expect(listAvailableModels().filter(model => model.shotBlockingChoices?.initial).map(model => model.modelKey)).toEqual(['new-image'])
  const query = { vendorKey: 'libtv-live', kind: 'image', enabled: true }
  expect(listModelCatalogModels({ ...query, includeImageTaskKinds: true }).map(model => model.modelKey)).toEqual(['new-image'])
  expect(listModelCatalogModels(query).some(model => model.modelKey === saved.modelKey)).toBe(true)
  expect(getShotBlockingModelPreferences().unavailable.initial).toEqual(saved)
  directory.push({ modelKey: saved.modelKey, modelName: 'Lib Image 2.5 Pro' })
  expect(await syncLibtvModels(true)).toMatchObject({ ok: true })
  expect(getShotBlockingModelPreferences().selected.initial).toEqual(saved)
  clearModelCatalogVendorApiKey('libtv-live')
  await upsertModelCatalogVendorApiKey('libtv-live', { apiKey:'new-login-sentinel' })
  expect(initialVendors()).toEqual([])
  expect(getShotBlockingModelPreferences().unavailable.initial).toEqual(saved)
  directory.splice(0, directory.length, { modelKey:'new-account-image', modelName:'New Account Image' })
  expect(await syncLibtvModels()).toMatchObject({ ok:true, updated:1 })
  expect(listModelCatalogModels({ ...query, includeImageTaskKinds:true }).map(model => model.modelKey)).toEqual(['new-account-image'])
})

it('offers LibTV models in the chat, rejects a disconnected choice, and emits no model question when empty', async () => {
  await upsertModelCatalogVendorApiKey('libtv-live', { apiKey: 'test-login-sentinel' })
  const scope = { projectId: 'connected-project', canvasId: 'opening', agent: 'hermes' }
  const events: CanvasChatActivity[] = []
  const release = beginCanvasAssistantTurn({ ...scope, message: '画一张站位图' }, event => events.push(event))
  try {
    const params = scopedCanvasParams(scope, 'canvas.scene', {})
    expect(() => canvasAssistantShotModel(params, 'initial')).toThrow('已在聊天中')
    const offered = events[0].question!.options.flatMap(option => parseShotBlockingModelChoice(option.value).initial ?? [])
    expect(offered.length).toBeGreaterThan(0)
    expect(offered.every(model => model.vendor === 'libtv-live' && model.modelKey !== 'qwen-edit')).toBe(true)
    const chosen = offered[0]
    setShotBlockingModelPreference('initial', chosen)
    expect(getShotBlockingModelPreferences().selected.initial).toEqual(chosen)
    clearModelCatalogVendorApiKey('libtv-live')
    expect(getShotBlockingModelPreferences()).toEqual({ selected: {}, unavailable: { initial: chosen } })
    expect(() => setShotBlockingModelPreference('initial', chosen)).toThrow()
  } finally { release() }

  const emptyEvents: CanvasChatActivity[] = []
  // A click can already be in flight when the platform disconnects.
  const finish = beginCanvasAssistantTurn({ ...scope, message: events[0].question!.options[0].value }, event => emptyEvents.push(event))
  try {
    const params = scopedCanvasParams(scope, 'canvas.scene', {})
    expect(() => canvasAssistantShotModel(params, 'initial')).toThrow(/没有.*模型/u)
    expect(emptyEvents.some(event => event.question)).toBe(false)
  } finally { finish() }
})
