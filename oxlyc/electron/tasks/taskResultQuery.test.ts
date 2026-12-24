import { expect, it, vi } from 'vitest'
import * as runtime from '../runtime'
import * as catalog from '../catalog/catalogStore'
import { nativeMediaMappings } from '../catalog/nativeMediaCatalog'
import * as cache from '../vendor/fingerprintCache'

vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => process.cwd() } }))
const { admitTask, taskCache, fetchTaskResult } = runtime

it.each(['doubao-native-image', 'doubao-native-video'])('rejects a foreign cached %s task before consuming its result', async vendor => {
  const taskId = 'media-57d286fa-a82f-4840-ac0e-11f5f60e4412'
  const kind = vendor.endsWith('video') ? 'text_to_video' : 'text_to_image'
  admitTask(taskId, { vendor, projectId: 'A', request: { kind, prompt: 'offline' }, raw: {} })
  try {
    for (const change of [{ projectId: 'B' }, { vendor: 'other' }, { taskKind: 'image_edit' }]) {
      await expect(fetchTaskResult({ taskId, vendor, projectId: 'A', taskKind: kind, ...change })).rejects.toThrow('不匹配')
      expect(taskCache.get(taskId)?.projectId).toBe('A')
    }
    expect((await fetchTaskResult({ taskId })).vendor).toBe(vendor)
  } finally {
    taskCache.delete(taskId)
  }
})

it.each([
  ['text_to_image', true, true],
  ['image_edit', true, true],
  ['image_edit', 'true', false],
  ['text_to_video', true, false],
] as const)('keeps %s receipts with referenceMismatch=%j and skips caching only mismatched images', async (taskKind, flag, mismatch) => {
  const kind = taskKind === 'text_to_video' ? 'video' : 'image'
  const vendor = 'doubao-native-' + kind
  const taskId = 'media-b82f35a6-ded0-407f-af83-3adfa861deb2'
  const shared = { enabled: true, createdAt: '', updatedAt: '' }
  const model = { ...shared, vendorKey: vendor, modelKey: vendor + '/offline', kind, labelZh: 'offline' } as const
  const mapping = { ...nativeMediaMappings('doubao', kind).find(item => item.taskKind === taskKind)!, ...shared, vendorKey: vendor }
  const url = 'oxlyc-local://asset/project/kept.' + (kind === 'image' ? 'png' : 'mp4')
  vi.spyOn(catalog, 'readCatalog').mockReturnValue({ version: 10, apiKeysByVendor: {}, models: [model], mappings: [mapping],
    vendors: [{ ...shared, key: vendor, name: 'offline' }] })
  const query = vi.spyOn(runtime, 'executeProfileOperation').mockResolvedValue({ request: {}, response: {
    submit_id: taskId, gen_status: 'success', video_url: [url], referenceMismatch: flag,
  } })
  const remember = vi.spyOn(cache, 'rememberTaskResult').mockImplementation(() => {})
  try {
    admitTask(taskId, { vendor, model, mapping, request: { kind: taskKind, prompt: 'offline' }, raw: {} })
    const { result } = await fetchTaskResult({ taskId })
    expect(result.status).toBe('succeeded')
    expect(result.assets[0].url).toBe(url)
    expect(result.provenance?.params?.referenceMismatch).toBe(mismatch ? true : undefined)
    expect(remember).toHaveBeenCalledTimes(mismatch ? 0 : 1)
    expect(query).toHaveBeenCalledTimes(1)
  } finally {
    taskCache.delete(taskId)
    vi.restoreAllMocks()
  }
})
