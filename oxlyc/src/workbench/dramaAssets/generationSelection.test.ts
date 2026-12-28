import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asset, image, session } from './generationTestFixtures'
import { buildDramaGenerationPlan, runDramaGenerationBatch, selectDramaImage, type DramaGenerationRecord } from './generation'
import { generateDramaImage } from './generationTransport'
import { mintSpendGrant } from '../api/taskApi'

vi.mock('../api/taskApi', () => ({ mintSpendGrant: vi.fn() }))
vi.mock('./generationTransport', () => ({ generateDramaImage: vi.fn(), recoverDramaImage: vi.fn(), DramaProviderFailure: class extends Error {} }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(mintSpendGrant).mockResolvedValue('grant')
  vi.mocked(generateDramaImage).mockImplementation(async request => image(request.asset.name).url)
})

describe('资产总览选中范围与底图依赖', () => {
  it('总览只补所选缺图，不为未勾选的底图写词、申请额度或创建图片', async () => {
    const io = session([asset('换装', '人物'), asset('人物'), asset('路人')])
    const scope = { ...io, selectionOnly: true, missingOnly: true, assetIds: ['换装'] }
    expect(buildDramaGenerationPlan(io.assets, {}, { ...scope, selectionOnly: false }).waves).toEqual([['人物'], ['换装']])
    expect(buildDramaGenerationPlan(io.assets, {}, { selectionOnly: true }).waves).toEqual([])
    const prepareWriting = vi.fn(async () => new Map())
    const result = await runDramaGenerationBatch({ ...scope, prepareWriting })
    expect(result.blocked).toEqual([{ id: '换装', reason: expect.stringContaining('一起勾选') }])
    expect(prepareWriting).not.toHaveBeenCalled()
    expect(mintSpendGrant).not.toHaveBeenCalled()
    expect(generateDramaImage).not.toHaveBeenCalled()
    const partial = await runDramaGenerationBatch({ ...scope, assetIds: ['换装', '路人'] })
    expect(partial.completed).toEqual(['路人'])
    expect(vi.mocked(generateDramaImage).mock.calls.map(([req]) => req.asset.id)).toEqual(['路人'])
    expect(io.readRecords()['人物']).toBeUndefined()
  })

  it('先生成勾选的上游，允许使用已有定稿或手动底图，不替候选图自动定稿', async () => {
    const io = session([asset('换装', '人物'), asset('人物')])
    const scope = { ...io, selectionOnly: true, missingOnly: true, assetIds: ['换装'] }
    const both = { ...scope, assetIds: ['换装', '人物'] }
    expect(buildDramaGenerationPlan(io.assets, {}, both).waves).toEqual([['人物'], ['换装']])
    const record: DramaGenerationRecord = { status: 'review', history: [image('候选')] }
    expect(buildDramaGenerationPlan(io.assets, { 人物: record }, scope).blocked[0]?.id).toBe('换装')
    expect(buildDramaGenerationPlan(io.assets, { 人物: record }, both).pausedIds).toEqual(['换装'])
    const referenceOverrides = { 换装: { image: image('手动底图'), sourceId: null, sourceName: '手动底图' } }
    expect(buildDramaGenerationPlan(io.assets, {}, { ...scope, referenceOverrides }).waves).toEqual([['换装']])
    io.readRecords()['人物'] = selectDramaImage(record, image('定稿'))
    expect((await runDramaGenerationBatch(scope)).completed).toEqual(['换装'])
    expect(generateDramaImage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(generateDramaImage).mock.calls[0][0].references).toEqual([image('定稿').url])
  })
})
