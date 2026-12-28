import { beforeEach, expect, it, vi } from 'vitest'
import { LibrarySession, type LibraryDocument } from './librarySession'
import { loadDramaLibrary, saveDramaLibrary, bindDramaImage } from './persistence'
import { generateDramaImage, recoverDramaImage } from './generationTransport'
import { CatalogTaskFailure } from '../generationCanvas/runner/catalogTaskFailure'
import { resumeDramaImageBatch, runPersistentDramaBatch, savedDramaBatchAssetIds } from './generationBatchPersistence'
import { buildDramaGenerationPlan } from './generation'
import { studioPlan, submitStudio } from './studio/submitStudio'
import { mintSpendGrant } from '../api/taskApi'
import type { DramaAsset } from './model'

vi.mock('./persistence', () => ({ loadDramaLibrary: vi.fn(), saveDramaLibrary: vi.fn(), bindDramaImage: vi.fn() }))
vi.mock('./generationTransport', () => ({ generateDramaImage: vi.fn(), recoverDramaImage: vi.fn(), DramaProviderFailure: class extends Error {} }))
vi.mock('../api/taskApi', () => ({ mintSpendGrant: vi.fn() }))

const makeAsset = (id: string): DramaAsset => ({ id, name: id, canonicalName: id, category: 'scene', prompt: id,
  subject: id, subjectId: id, sourceName: id, sourcePrompt: id, scope: '', usages: [], variant: '', states: [],
  archived: false, isLead: false, dependencies: [] })
let disk: LibraryDocument
let revision: number
beforeEach(() => {
  vi.resetAllMocks()
  revision = 1
  disk = { version: 1, layout: {}, generation: {}, library: { version: 1, title: '剧', scenes: [], assets: ['A', 'B', 'C'].map(makeAsset) } }
  vi.mocked(loadDramaLibrary).mockImplementation(async () => ({ revision, document: structuredClone(disk) }))
  vi.mocked(saveDramaLibrary).mockImplementation(async (_id, rev, next) => {
    expect(rev).toBe(revision)
    disk = structuredClone(next as LibraryDocument)
    return { revision: ++revision, document: next }
  })
  vi.mocked(bindDramaImage).mockImplementation(async (projectId, url, name) => ({ projectId, mediaKey: url, name, url }))
  vi.mocked(mintSpendGrant).mockResolvedValue('grant')
})

async function open() {
  const session = new LibrarySession('test-project')
  await session.load()
  return session
}
function options(session: LibrarySession) {
  return { projectId: session.projectId, assets: disk.library.assets, assetIds: ['A', 'B', 'C'], modelKey: 'confirmed-model', vendor: 'test-vendor',
    readRecords: session.records, onUpdate: session.record, bindImage: bindDramaImage }
}

it.each([false, true])('只补勾选项的批次拒绝串用预览，恢复时不会扩展到新依赖，来自全剧清单 %s', async projectMissing => {
  const target = { modelKey: 'confirmed-model', label: '图像模型', parameters: {} }
  const context = { ids: ['A', 'B'], initialIds: projectMissing ? ['A', 'B', 'C'] : ['A', 'B'],
    pause: false, force: false, writesPrompts: false, selection: '', projectMissing, selectionOnly: !projectMissing, target }
  disk.pendingImageWriting = { id: 'strict', context, ready: { basis: 'valid', writer: '', target,
    prompts: [['A', { ...edited, prompt: 'A' }], ['B', { ...edited, prompt: 'B' }]] } }
  const first = await open()
  const batchOptions = { ...options(first), missingOnly: true, selectionOnly: true, assetIds: ['A', 'B'] }
  await expect(runPersistentDramaBatch(first, { ...batchOptions, selectionOnly: false }, 'strict')).rejects.toThrow('预览已更新')
  await expect(runPersistentDramaBatch(first, { ...batchOptions, assetIds: ['A', 'C'] }, 'strict')).rejects.toThrow('资产范围')
  expect(mintSpendGrant).not.toHaveBeenCalled()
  expect(disk.pendingImageWriting?.id).toBe('strict')
  vi.mocked(generateDramaImage).mockRejectedValueOnce(new Error('fetch failed')).mockResolvedValue('image-A')
  await runPersistentDramaBatch(first, batchOptions, 'strict')
  const [saved] = Object.values(disk.generationBatches!)
  expect(saved.settings.selectionOnly).toBe(true)
  expect(saved.remaining).toEqual(['A', 'B'])
  expect(disk.pendingImageWriting).toBeUndefined()
  disk.library.assets[1].dependencies.push({ sourceId: 'C', sourceName: 'C', editPrompt: '保持构图' })
  const resumed = await resumeDramaImageBatch(await open(), saved.id)
  expect(resumed?.blocked).toContainEqual({ id: 'B', reason: expect.stringContaining('一起勾选') })
  expect(disk.generationBatches?.[saved.id].remaining).toEqual(['B'])
  expect(vi.mocked(generateDramaImage).mock.calls.map(([job]) => job.asset.id)).toEqual(['A', 'A'])
})

it('persists the confirmed per-asset aspect settings for new and interrupted deliveries', async () => {
  const first = await open()
  const aspectByAsset = { A: { ratio: '9:16' }, B: { ratio: '21:9' }, C: { ratio: '16:9' } }
  const received: unknown[] = []
  vi.mocked(generateDramaImage).mockImplementation(async request => {
    received.push(request.imageSettings)
    if (received.length === 2) throw new Error('fetch failed')
    return 'image-' + request.asset.id
  })
  await runPersistentDramaBatch(first, { ...options(first), imageSettings: { resolution: '2K' }, aspectByAsset })
  const [batch] = Object.values(disk.generationBatches!)
  await resumeDramaImageBatch(await open(), batch.id)
  expect(received).toEqual(['9:16', '21:9', '21:9', '16:9'].map(ratio => ({ resolution: '2K', ratio })))
})

it('only consumes the confirmed preview and rejects a missing or invalidated checkpoint before spending', async () => {
  const target = { modelKey: 'confirmed-model', label: '测试模型', parameters: {} }
  const context = { ids: ['A'], initialIds: ['A'], pause: false, force: false, writesPrompts: false, selection: '', target }
  const waiting = { id: 'first', context }
  disk.pendingImageWriting = waiting
  disk.additionalImageWritings = [{ id: 'second', context: { ...context, ids: ['B'], initialIds: ['B'] },
    ready: { basis: 'valid', writer: '', target, prompts: [['B', { prompt: 'B', profile: { mode: 'asset', fingerprint: '', source: '资产' } }]] } }]
  const session = await open()
  const opts = { ...options(session), assetIds: ['B'] }
  await expect(runPersistentDramaBatch(session, opts, 'removed')).rejects.toThrow('预览已更新')
  await expect(runPersistentDramaBatch(session, opts, 'first')).rejects.toThrow('预览已更新')
  expect(mintSpendGrant).not.toHaveBeenCalled()
  expect(generateDramaImage).not.toHaveBeenCalled()
  vi.mocked(generateDramaImage).mockResolvedValue('image-B')
  await runPersistentDramaBatch(session, opts, 'second')
  expect(disk.pendingImageWriting).toEqual(waiting)
  expect(disk.additionalImageWritings).toBeUndefined()
  expect(disk.generation.B.selected?.url).toBe('image-B')
})

it.each([false, true])('新会话只继续未完成项，按是否已有回执恢复原任务（%s）', async withReceipt => {
  const first = await open()
  const calls: string[] = []
  let interruptedId = ''
  const query = { taskId: 'paid-B', vendor: 'test-vendor', modelKey: 'confirmed-model', taskKind: 'text_to_image' as const }
  vi.mocked(generateDramaImage).mockImplementation(async request => {
    calls.push(request.asset.id)
    if (request.asset.id === 'A') {
      expect(Object.values(disk.generationBatches!)[0].remaining).toEqual(['A', 'B', 'C'])
      return 'image-A'
    }
    if (request.asset.id === 'B' && !interruptedId) {
      expect(Object.values(disk.generationBatches!)[0].remaining).toEqual(['B', 'C'])
      interruptedId = request.runId
      if (withReceipt) request.onQuery(query)
      throw new Error('fetch failed')
    }
    if (request.asset.id === 'B') expect(request.runId).toBe(interruptedId)
    expect(request.modelKey).toBe('confirmed-model')
    expect(request.writing?.prompt).toBe(request.asset.id)
    return 'image-' + request.asset.id
  })
  await runPersistentDramaBatch(first, options(first))
  expect(calls).toEqual(['A', 'B'])
  expect(disk.generation.A.selected?.url).toBe('image-A')
  const batch = Object.values(disk.generationBatches!)[0]
  expect(batch.remaining).toEqual(['B', 'C'])
  const second = await open()
  vi.mocked(recoverDramaImage).mockResolvedValue('recovered-B')
  await resumeDramaImageBatch(second, batch.id)
  expect(calls).toEqual(withReceipt ? ['A', 'B', 'C'] : ['A', 'B', 'B', 'C'])
  expect(recoverDramaImage).toHaveBeenCalledTimes(withReceipt ? 1 : 0)
  expect(disk.generationBatches).toEqual({})
  expect(disk.generation.C.selected?.url).toBe('image-C')
})

it('中断的多图资产只补未交付的份数，然后继续下一项', async () => {
  const first = await open()
  const queue = { ...options(first), imageSettings: { generationVariantCount: 3 }, assetIds: ['A', 'B'] }
  let sequence = 0
  vi.mocked(generateDramaImage).mockImplementation(async request => {
    if (++sequence === 2) throw new Error('fetch failed')
    return request.asset.id + sequence
  })
  await runPersistentDramaBatch(first, queue)
  const originalId = vi.mocked(generateDramaImage).mock.calls[1][0].runId
  const batch = Object.values(disk.generationBatches!)[0]
  expect(batch.remaining).toEqual(['A', 'B'])
  expect(disk.generation.A.history).toHaveLength(1)
  await resumeDramaImageBatch(await open(), batch.id)
  expect(vi.mocked(generateDramaImage).mock.calls[2][0].runId).toBe(originalId)
  expect(disk.generation.A.history).toHaveLength(3)
  expect(disk.generation.B.history).toHaveLength(3)
  expect(disk.generationBatches).toEqual({})
})

it('进程在第三项等待供应商时崩溃，从磁盘回执找回第三项再依次处理第四、第五项', async () => {
  const ids = ['A', 'B', 'C', 'D', 'E']
  disk.library.assets = ids.map(makeAsset)
  const first = await open()
  let crashSnapshot: LibraryDocument | undefined
  const query = { taskId: 'accepted-C', vendor: 'test-vendor', modelKey: 'confirmed-model', taskKind: 'text_to_image' as const }
  vi.mocked(generateDramaImage).mockImplementation(async request => {
    if (request.asset.id === 'C') {
      request.onQuery(query)
      await vi.waitFor(() => expect(disk.generation.C.query).toEqual(query))
      crashSnapshot = structuredClone(disk)
      // Unwind the old renderer in the harness, then restore only the bytes that existed at the crash.
      throw new Error('network error')
    }
    return 'image-' + request.asset.id
  })
  await runPersistentDramaBatch(first, { ...options(first), assetIds: ids })
  disk = crashSnapshot!
  expect(disk.generation.C.status).toBe('running')
  const batch = Object.values(disk.generationBatches!)[0]
  expect(batch.remaining).toEqual(['C', 'D', 'E'])
  vi.mocked(generateDramaImage).mockClear()
  vi.mocked(recoverDramaImage).mockResolvedValue('image-C')
  await resumeDramaImageBatch(await open(), batch.id)
  expect(vi.mocked(recoverDramaImage).mock.calls[0][2]).toEqual(query)
  expect(vi.mocked(generateDramaImage).mock.calls.map(([job]) => job.asset.id)).toEqual(['D', 'E'])
  expect(ids.map(id => disk.generation[id].selected?.url)).toEqual(ids.map(id => 'image-' + id))
  expect(disk.generationBatches).toEqual({})
})

it('明确失败后可重新选模型重试该项，原批次保留其余资产和原参数', async () => {
  const session = await open()
  const confirmed = options(session)
  vi.mocked(generateDramaImage).mockRejectedValueOnce(new CatalogTaskFailure('供应商明确拒绝该图片任务'))
    .mockImplementation(async request => 'image-' + request.asset.id)
  await runPersistentDramaBatch(session, confirmed)
  const original = Object.values(disk.generationBatches!)[0].id
  await runPersistentDramaBatch(session, { ...confirmed, retryOnly: true, assetIds: ['A'], modelKey: 'changed-model' })
  expect(disk.generationBatches?.[original].remaining).toEqual(['B', 'C'])
  await resumeDramaImageBatch(await open(), original)
  expect(vi.mocked(generateDramaImage).mock.calls.map(([request]) => [request.asset.id, request.modelKey])).toEqual([
    ['A', 'confirmed-model'], ['A', 'changed-model'], ['B', 'confirmed-model'], ['C', 'confirmed-model'],
  ])
  expect(disk.generationBatches).toEqual({})
})

const edited = { prompt: 'Updated prompt.', profile: { mode: 'asset' as const, source: '本次手动编辑', fingerprint: '' } }
const replacement = { vendor: 'other-vendor', modelKey: 'other-model', parameters: { ratio: '16:9' } }

it('重新打开资产档案后，仅重试有任务号但已明确被拒的卡，保留定稿和原批剩余任务', async () => {
  const previous = { mediaKey: 'original', url: 'original', projectId: 'test-project', name: '定稿' }
  disk.generation.A = { status: 'ready', selected: previous, history: [previous] }
  const first = await open()
  vi.mocked(generateDramaImage).mockImplementationOnce(async request => {
    request.onQuery({ taskId: 'libtv-node:test', vendor: 'test-vendor', modelKey: 'confirmed-model', taskKind: 'text_to_image' })
    throw new CatalogTaskFailure('API 业务失败 [1200000136]: 算力不足')
  }).mockResolvedValue('new-image')
  await runPersistentDramaBatch(first, { ...options(first), regenerateIds: ['A'] })
  const original = Object.values(disk.generationBatches!)[0]
  const session = await open()
  const doc = session.snapshot().document!
  const [card, waiting] = doc.library.assets
  expect(studioPlan(session.projectId, doc, card, edited).reason).toBe('')
  expect(studioPlan(session.projectId, doc, waiting, edited).reason).toContain('继续本批出图')
  expect(disk.generationBatches?.[original.id]).toEqual(original)
  expect(mintSpendGrant).toHaveBeenCalledTimes(1)
  await submitStudio(session, doc, card, edited, replacement)
  const calls = vi.mocked(generateDramaImage).mock.calls.map(([job]) => job)
  expect(calls).toHaveLength(2)
  expect(calls[1]).toMatchObject({ vendor: replacement.vendor, modelKey: replacement.modelKey,
    imageSettings: replacement.parameters, writing: { prompt: edited.prompt }, asset: { id: 'A' } })
  expect(calls[1].runId).not.toBe(calls[0].runId)
  expect(calls[1].replay).toBeFalsy()
  expect(disk.generation.A.selected).toEqual(previous)
  expect(disk.generation.A.history.map(item => item.url)).toEqual(['new-image', 'original'])
  expect(disk.generationBatches?.[original.id]).toMatchObject({ settings: original.settings, remaining: ['B', 'C'] })
})

it.each([1, 3])('丢失提交响应后，换模型不能绕过原任务确认（每项 %i 张）', async count => {
  const session = await open()
  vi.mocked(generateDramaImage).mockRejectedValueOnce(new Error('fetch failed'))
  await runPersistentDramaBatch(session, { ...options(session), assetIds: ['A'], imageSettings: { generationVariantCount: count } })
  const doc = session.snapshot().document!
  const original = structuredClone(doc.generationBatches)
  await expect(submitStudio(session, doc, doc.library.assets[0], edited, replacement)).rejects.toThrow('继续本批出图')
  expect(savedDramaBatchAssetIds(doc, true).has('A')).toBe(true)
  expect(mintSpendGrant).toHaveBeenCalledTimes(1)
  expect(generateDramaImage).toHaveBeenCalledTimes(1)
  expect(disk.generationBatches).toEqual(original)
})

it('图片授权在提交前失败不会锁死当前卡或解锁同一批尚未执行的卡', async () => {
  const session = await open()
  vi.mocked(mintSpendGrant).mockRejectedValueOnce(new Error('图片授权失败'))
  await expect(runPersistentDramaBatch(session, options(session))).rejects.toThrow('图片授权失败')
  expect(generateDramaImage).not.toHaveBeenCalled()
  const doc = session.snapshot().document!
  expect(studioPlan(session.projectId, doc, doc.library.assets[0], edited).reason).toBe('')
  expect(studioPlan(session.projectId, doc, doc.library.assets[1], edited).reason).toContain('继续本批出图')
  vi.mocked(generateDramaImage).mockResolvedValue('image-A')
  await submitStudio(session, doc, doc.library.assets[0], edited, replacement)
  expect(generateDramaImage).toHaveBeenCalledTimes(1)
  expect(disk.generation.A.selected?.url).toBe('image-A')
})

it('再次生成全剧缺失素材时，跳过中断批次、它的待执行项及依赖，仍能提交独立缺失项', async () => {
  disk.library.assets[2].dependencies = [{ sourceId: 'B', sourceName: 'B', editPrompt: '参考 B' }]
  disk.library.assets.push(makeAsset('D'))
  const session = await open()
  const confirmed = options(session)
  vi.mocked(generateDramaImage).mockRejectedValueOnce(new CatalogTaskFailure('供应商拒绝该任务'))
    .mockImplementation(async request => 'image-' + request.asset.id)
  await runPersistentDramaBatch(session, { ...confirmed, assetIds: ['A', 'B'] })
  const original = structuredClone(disk.generationBatches)
  const missing = { ...confirmed, assetIds: ['A', 'B', 'C', 'D'] }
  const plan = buildDramaGenerationPlan(missing.assets, disk.generation, { ...missing, savedBatchAssetIds: savedDramaBatchAssetIds(disk) })
  expect(plan.waves).toEqual([['D']])
  expect(plan.blocked.map(item => item.id)).toEqual(['A', 'B', 'C'])
  expect(plan.blocked[0].reason).toContain('继续本批出图')
  expect((await runPersistentDramaBatch(session, missing)).completed).toEqual(['D'])
  expect(disk.generationBatches).toEqual(original)
  expect(vi.mocked(generateDramaImage).mock.calls.map(([request]) => request.asset.id)).toEqual(['A', 'D'])
})

it('只补无图时保护历史候选及等待其定稿的下游，不会为候选创建任务', async () => {
  const image = { mediaKey: 'prior', url: 'prior', name: 'prior', projectId: 'test-project' }
  disk.generation.A = { status: 'failed', history: [image] }
  disk.library.assets[1].dependencies = [{ sourceId: 'A', sourceName: 'A', editPrompt: '参考 A' }]
  const session = await open()
  vi.mocked(generateDramaImage).mockResolvedValue('image-C')
  const summary = await runPersistentDramaBatch(session, { ...options(session), missingOnly: true })
  expect(summary.completed).toEqual(['C'])
  expect(summary.pausedIds).toEqual(['B'])
  expect(disk.generation.A.history).toEqual([image])
  expect(mintSpendGrant).toHaveBeenCalledTimes(1)
  expect(mintSpendGrant).toHaveBeenCalledWith(['C'], 1)
})

it('补图清单恢复执行前新上传的候选不会被重画，显式重做仍可用', async () => {
  const image = { mediaKey: 'prior', url: 'prior', name: 'prior', projectId: 'test-project' }
  const first = await open()
  vi.mocked(generateDramaImage).mockRejectedValueOnce(new CatalogTaskFailure('模型不可用'))
    .mockImplementation(async request => 'image-' + request.asset.id)
  await runPersistentDramaBatch(first, { ...options(first), missingOnly: true })
  const batch = Object.values(disk.generationBatches!)[0].id
  disk.generation.B = { status: 'review', history: [image] }
  const session = await open()
  await resumeDramaImageBatch(session, batch)
  expect(vi.mocked(generateDramaImage).mock.calls.map(([request]) => request.asset.id)).toEqual(['A', 'A', 'C'])
  expect(disk.generation.B.history).toEqual([image])
  expect(disk.generationBatches).toEqual({})
  await runPersistentDramaBatch(session, { ...options(session), assetIds: ['B'], regenerateIds: ['B'] })
  expect(disk.generation.B.history.map(item => item.url)).toEqual(['image-B', 'prior'])
})

it('已保存批次第一项被归档时保留进度，后面的资产不会越过它提交', async () => {
  const first = await open()
  vi.mocked(generateDramaImage).mockRejectedValueOnce(new CatalogTaskFailure('模型不可用'))
  await runPersistentDramaBatch(first, options(first))
  const batch = Object.values(disk.generationBatches!)[0].id
  disk.library.assets[0].archived = true
  const summary = await resumeDramaImageBatch(await open(), batch)
  expect(summary?.blocked[0].id).toBe('A')
  expect(generateDramaImage).toHaveBeenCalledTimes(1)
  expect(disk.generationBatches?.[batch].remaining).toEqual(['A', 'B', 'C'])
})
