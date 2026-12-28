import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearModelCatalogVendorApiKey, ensureBuiltinModelSeeds, listModelCatalogModels, readCatalog, upsertModelCatalogVendorApiKey } from './catalogStore'
import * as libtvCli from './libtvCli'
import { syncLibtvModels } from './libtvModelSync'

vi.mock('electron', async () => ({ safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage }))

const vendorKey = 'libtv-live'
let root: string
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'libtv-sync-recovery-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  ensureBuiltinModelSeeds()
  await upsertModelCatalogVendorApiKey(vendorKey, { apiKey: 'libtv-session' })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

function choices() {
  return listModelCatalogModels({ vendorKey, kind: 'image', enabled: true, includeImageTaskKinds: true })
    .map(model => model.modelKey).sort()
}

function simulateDirectory(images: string[], failed: Set<string>, videos: string[] = []) {
  return vi.spyOn(libtvCli, 'runLibtvCli').mockImplementation(async args => {
    const modelKey = args[1]
    if (failed.has(modelKey)) return { code: 1, stderr: 'unreadable', stdout: '' }
    const matches = args[3] === 'image' ? images : videos
    const detail = { modality: videos.includes(modelKey) ? 'video' : 'image',
      schema: { modelKey, properties: {}, config: { generateTypes: { text: 1 } } } }
    const reply = modelKey === 'search' ? { matches: matches.map(key => ({ modelKey: key, modelName: key })) } : detail
    return { code: 0, stderr: '', stdout: JSON.stringify(reply) }
  })
}

it('keeps the last usable picker options when every detail fails and retries despite a prior cached success', async () => {
  const images = ['last-good']
  const failed = new Set<string>()
  simulateDirectory(images, failed)
  expect(await syncLibtvModels(true)).toMatchObject({ ok: true, updated: 1 })
  expect(choices()).toEqual(['last-good'])
  const snapshot = readCatalog()
  images[0] = 'replacement'
  failed.add('replacement')
  const result = await syncLibtvModels(true)
  expect(choices()).toEqual(['last-good'])
  expect(readCatalog()).toEqual(snapshot)
  expect(result).toMatchObject({ ok: false, updated: 0, skipped: 1 })
  expect(result.message).toContain('没有获取到可用的模型参数')
  failed.clear()
  expect(await syncLibtvModels()).toMatchObject({ ok: true, updated: 1, skipped: 0 })
  expect(choices()).toEqual(['replacement'])
})

it('keeps built-in choices on a fresh install when no details are usable', async () => {
  const builtins = choices()
  expect(builtins.length).toBeGreaterThan(0)
  simulateDirectory(['broken'], new Set(['broken']))
  expect(await syncLibtvModels(true)).toMatchObject({ ok: false, updated: 0, skipped: 1 })
  expect(choices()).toEqual(builtins)
})

it('adds verified models on a partial refresh, then respects removals on a complete refresh', async () => {
  const images = ['previous']
  const failed = new Set<string>()
  simulateDirectory(images, failed)
  await syncLibtvModels(true)
  images.splice(0, 1, 'fresh', 'unreadable')
  failed.add('unreadable')
  expect(await syncLibtvModels(true)).toMatchObject({ ok: true, updated: 1, skipped: 1 })
  expect(choices()).toEqual(['fresh', 'previous'])
  failed.clear()
  expect(await syncLibtvModels()).toMatchObject({ ok: true, updated: 2, skipped: 0 })
  expect(choices()).toEqual(['fresh', 'unreadable'])
})

it('never reactivates an old login’s saved model on a failed detail, even with a successful video update', async () => {
  const failed = new Set<string>()
  simulateDirectory(['old'], failed, ['video'])
  await syncLibtvModels(true)
  expect(choices()).toEqual(['old'])
  clearModelCatalogVendorApiKey(vendorKey)
  await upsertModelCatalogVendorApiKey(vendorKey, { apiKey: 'libtv-session' })
  expect(choices()).toEqual([])
  failed.add('old')
  expect(await syncLibtvModels()).toMatchObject({ ok: true, updated: 1, skipped: 1 })
  expect(choices()).toEqual([])
  failed.clear()
  expect(await syncLibtvModels()).toMatchObject({ ok: true, updated: 2, skipped: 0 })
  expect(choices()).toEqual(['old'])
})
