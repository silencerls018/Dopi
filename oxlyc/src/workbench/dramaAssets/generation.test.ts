import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DramaAsset } from './model'
import { buildDramaGenerationPlan, dramaGenerationErrorText, dramaReferenceCount, getStaleDramaAssets, recoverDramaGeneration, runDramaGenerationBatch, selectDramaImage, setProvisionalDramaImage,
  type DramaGenerationRecord, type DramaImageRef } from './generation'
import { DramaProviderFailure, generateDramaImage, recoverDramaImage } from './generationTransport'
import { planDramaPromptWriting } from './generationReferences'
import { mintSpendGrant } from '../api/taskApi'
import { waitingDramaAssets, stopWaitingDramaAssets } from './generationQueue'
import { RecoverableTimeoutError } from '../generationCanvas/runner/recoverableTimeout'
import { CatalogTaskFailure } from '../generationCanvas/runner/catalogTaskFailure'
import { effectiveDramaImage, namedDramaImages } from '../../../electron/shared/drama/imageVersions'

vi.mock('../api/taskApi', () => ({ mintSpendGrant: vi.fn() }))
vi.mock('./generationTransport', () => ({ generateDramaImage: vi.fn(), recoverDramaImage: vi.fn(), DramaProviderFailure: class extends Error {} }))

it('全剧资产保留返还时限与完整任务号，不将返还通知视为查询失败', () => {
  const error = '生图服务异常，积分将会在2小时内返还，请稍后重新生成 (taskId=20261224093503401402429, kind=text_to_image)'
  const text = dramaGenerationErrorText({ status: 'failed', history: [], error })
  expect(text).toMatch(/生图服务异常.*2 小时.*再次扣费.*积分明细.*20261224093503401402429/)
  expect(text).not.toMatch(/kind=|请稍后重新生成/)
  const query = { vendor: 'libtv-live', modelKey: 'lib-image-2', taskId: '20261224093503401402429', taskKind: 'text_to_image' as const }
  const recovered = { status: 'failed' as const, history: [], error: error.split(' (taskId=')[0], query }
  expect(dramaGenerationErrorText(recovered)).toContain(query.taskId)
  expect(dramaGenerationErrorText({ ...recovered, query: { ...query, taskId: 'canvas-image:local' } })).not.toContain('canvas-image')
})

it('旧 LibTV 失败记录展示原厂原因或原节点，避免显示截断的创作提示词', () => {
  const node = { nodeKey: 'i-example', data: { params: { prompt: 'private character portrait' }, taskInfo: { failedReason: '积分将退还' } } }
  const suffix = ' (taskId=libtv, kind=text_to_image)'
  const record: DramaGenerationRecord = { status: 'failed', history: [], error: JSON.stringify(node) + suffix,
    query: { vendor: 'libtv-live', modelKey: 'mj-v8.2', taskId: 'canvas-image:1', taskKind: 'text_to_image' } }
  expect(dramaGenerationErrorText(record)).toBe('积分将退还')
  const text = dramaGenerationErrorText({ ...record, error: JSON.stringify(node).split('portrait')[0] + suffix })
  expect(text).toContain('i-example')
  expect(text).not.toContain('private')
  expect(dramaGenerationErrorText({ ...record, error: '登录已过期' })).toBe('登录已过期')
})

it('旧版保存超时、待查询回执和磁盘写入失败分别说明本次任务进度', () => {
  const query = { vendor: 'example', modelKey: 'model', taskId: 'private-id', taskKind: 'text_to_image' as const }
  const error = "Error invoking remote method 'oxlyc:drama-assets:image': Error: Fetch timed out after 60000ms"
  const record: DramaGenerationRecord = { status: 'recoverable', query, history: [image('旧图')], error }
  const url = 'https://example.test/?token=private'
  expect(dramaGenerationErrorText(record)).toContain('尚未确认出图结果')
  expect(dramaGenerationErrorText({ ...record, pendingUrl: url })).toContain('下载图片超时')
  expect(dramaGenerationErrorText({ ...record, pendingUrl: url, error: 'ENOSPC' })).toContain('请先释放空间')
  expect(dramaGenerationErrorText({ ...record, pendingUrl: url, error: `EACCES ${url}` })).toContain('文件夹权限')
  for (const reason of [dramaGenerationErrorText(record), dramaGenerationErrorText({ ...record, pendingUrl: url }),
    dramaGenerationErrorText({ ...record, status: 'failed', error: error + ' ' + url })]) {
    expect(reason).not.toMatch(/oxlyc:|example\.test|private/)
  }
})

function asset(id: string, upstream: string | null = '', isLead = false): DramaAsset {
  return { id, name: id, canonicalName: id, category: 'character', prompt: '画 ' + id, subject: id, subjectId: id,
    sourceName: id, sourcePrompt: '', scope: '', usages: [], variant: '', states: [], archived: false, isLead,
    dependencies: upstream === '' ? [] : [{ sourceId: upstream, sourceName: upstream || 'outside.png', editPrompt: '保持面部特征' }] }
}
const image = (id: string): DramaImageRef => ({ mediaKey: id, url: 'oxlyc-local://media/' + id, name: id, projectId: 'p' })
function session(assets: DramaAsset[]) {
  const records: Record<string, DramaGenerationRecord> = {}
  return { projectId: 'p', assets, readRecords: () => records,
    onUpdate: async (id: string, value: DramaGenerationRecord) => { records[id] = value },
    bindImage: vi.fn(async (_projectId: string, url: string, name: string) => ({ ...image(name), url })) }
}
function gate() {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  return { pending, release }
}
it('停止未开始资产，包括后续依赖批次，等待已经派发的任务保存结果', async () => {
  const io = session([asset('a'), asset('b'), asset('c'), asset('d', 'b'), asset('e', 'a')])
  const wait = gate()
  vi.mocked(generateDramaImage).mockImplementation(async req => { await wait.pending; return image(req.asset.id).url })
  const run = runDramaGenerationBatch(io)
  await vi.waitFor(() => expect(generateDramaImage).toHaveBeenCalledTimes(1))
  expect([...waitingDramaAssets('p').keys()]).toEqual(['b', 'c', 'd', 'e'])
  stopWaitingDramaAssets('p', ['a', 'd', 'e'])
  wait.release()
  const result = await run
  expect(result.stoppedIds).toEqual(['d', 'e'])
  expect(result.completed.sort()).toEqual(['a', 'b', 'c'])
  expect(io.readRecords().d).toBeUndefined()
  expect(io.readRecords().a.selected).toBeDefined()
})
it('重试只提交已确认失败的资产，不自动扩展依赖或重复提交有结果或回执的分支', async () => {
  const io = session([asset('f'), asset('up'), asset('child', 'up'), asset('partial'), asset('running')])
  for (const id of ['f', 'child', 'partial']) await io.onUpdate(id, { status: 'failed', history: [] })
  io.readRecords().partial.variantRuns = [{ runId: 'receipt', status: 'recoverable' }]
  await io.onUpdate('running', { status: 'running', runId: 'paid', history: [] })
  const result = await runDramaGenerationBatch({ ...io, retryOnly: true, assetIds: ['f', 'child', 'partial', 'running'] })
  expect(result.completed).toEqual(['f'])
  expect(vi.mocked(generateDramaImage).mock.calls.map(([req]) => req.asset.id)).toEqual(['f'])
  expect(io.readRecords().running.runId).toBe('paid')
})
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(mintSpendGrant).mockResolvedValue('grant')
  vi.mocked(generateDramaImage).mockImplementation(async request => image(request.asset.name).url)
})

describe('全剧资产生成', () => {
  it.each(['换回来时的衣服，穿高跟鞋。', '在原有衣着外披上伊森的工装衬衫。'])('旧预览不能把剧情指代提交给图片模型：%s', async prompt => {
    const io = session([asset('伊森·科尔'), asset('林岚'), asset('外出服', '林岚')])
    io.readRecords()['林岚'] = { status: 'ready', selected: image('林岚'), history: [image('林岚')] }
    const reviewedWriting = new Map([['外出服', { prompt, profile: { mode: 'external' as const, source: 'Skill', fingerprint: 'v1' } }]])
    const onPrepared = vi.fn()
    await expect(runDramaGenerationBatch({ ...io, assetIds: ['外出服'], reviewedWriting, onPrepared })).rejects.toThrow('服装参考图')
    expect(onPrepared).not.toHaveBeenCalled()
    expect(mintSpendGrant).not.toHaveBeenCalled()
    expect(generateDramaImage).not.toHaveBeenCalled()
    expect(reviewedWriting.get('外出服')?.prompt).toBe(prompt)
  })

  it('旧项目的服装依据在实际请求中使用图1人物和具体衣物，原来的卡片与图片不变', async () => {
    const look = { ...asset('新造型', '林岚'), variant: '男士工装衬衫', prompt: '',
      usages: [{ sceneId: '1-1', sceneName: '室内', fragment: '', roleKey: 'L', roleName: '林岚', fit: '在原有衣着外披上伊森的工装衬衫。', state: '无' }],
      dependencies: [{ sourceId: '林岚', sourceName: '林岚', editKind: 'wardrobe' as const, editPrompt: '' }] }
    const io = session([asset('伊森·科尔'), asset('林岚'), look])
    io.readRecords()['林岚'] = { status: 'ready', selected: image('林岚'), history: [image('林岚')] }
    await runDramaGenerationBatch({ ...io, assetIds: ['新造型'] })
    expect(generateDramaImage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(generateDramaImage).mock.calls[0][0]).toMatchObject({
      references: [image('林岚').url], writing: { prompt: '保留图1人物的长相、发型、体型和构图，仅调整衣装。在图1人物现有衣着外披上一件男士工装衬衫。' },
    })
    expect(look.prompt).toBe('')
    expect(io.readRecords()['林岚'].selected).toEqual(image('林岚'))
  })

  it('核对成品词后可直接提交空资产卡，其余缺词项继续显示原因', async () => {
    const assets = ['已有成品词', '尚待写词'].map(id => ({ ...asset(id), prompt: '', sourcePrompt: '' }))
    const io = session(assets)
    const saved = { prompt: 'A person in a red coat.', profile: { mode: 'asset' as const, source: '已核对的提示词', fingerprint: '' as const } }
    const approved = { ...io, reviewedWriting: new Map([[assets[0].id, saved]]) }
    const plan = buildDramaGenerationPlan(assets, io.readRecords(), approved)
    expect(plan.waves).toEqual([[assets[0].id]])
    expect(plan.blocked).toEqual([{ id: assets[1].id, reason: '缺少图片提示词' }])
    const summary = await runDramaGenerationBatch(approved)
    expect(summary.completed).toEqual([assets[0].id])
    expect(generateDramaImage).toHaveBeenCalledTimes(1)
    expect(vi.mocked(generateDramaImage).mock.calls[0][0].writing?.prompt).toBe(saved.prompt)
  })
  it('项目切换语言后仅新任务重新选词，恢复原运行保留当时的双语正文，分段不明时在授权前报错', async () => {
    const prompt = '中文：潮湿的车票。\nEnglish: A wet ticket.'
    const card = { ...asset('票'), prompt, sourcePrompt: prompt }
    const io = session([card])
    const old = { prompt, profile: { mode: 'asset' as const, source: '本次生图提示词' as const, fingerprint: '' as const } }
    io.readRecords()[card.id] = { status: 'running', runId: 'already-submitted', history: [], runWriting: old,
      runReferences: [], runSettings: { modelKey: 'old-model' } }
    await runDramaGenerationBatch({ ...io, imagePromptLanguage: 'zh' })
    expect(vi.mocked(generateDramaImage).mock.calls[0][0]).toMatchObject({ runId: 'already-submitted', writing: old })
    const ambiguous = '中文：第一个版本。\nEnglish: English version.\n中文：第二个版本。'
    await expect(runDramaGenerationBatch({ ...io, regenerateIds: [card.id], assetPromptDrafts: { [card.id]: ambiguous } })).rejects.toThrow('中英文')
    expect(mintSpendGrant).toHaveBeenCalledTimes(1)
    expect(generateDramaImage).toHaveBeenCalledTimes(1)
    expect(io.readRecords()[card.id].writingByImage?.[card.id]?.prompt).toBe(prompt)
    io.readRecords()[card.id].status = 'failed'
    await runDramaGenerationBatch({ ...io, regenerateIds: [card.id], retryOnly: true, imagePromptLanguage: 'zh' })
    expect(vi.mocked(generateDramaImage).mock.calls[1][0].writing).toMatchObject({ prompt: '潮湿的车票。', promptLanguage: 'zh' })
  })
  it('本次编辑可以替换已有资产词，清空后必须重新填写，原资产词保留', async () => {
    const look = asset('客场', '原型')
    const io = session([asset('原型'), look])
    io.readRecords()['原型'] = selectDramaImage(undefined, image('原型'))
    const scope = { assetIds: [look.id], assetPromptDrafts: { [look.id]: '  ' } }
    expect((await runDramaGenerationBatch({ ...io, ...scope })).blocked).toEqual([{ id: look.id, reason: '请填写本次生图提示词，或恢复原文' }])
    expect(mintSpendGrant).not.toHaveBeenCalled()
    const edited = '沿用原型。\n换成蓝色球衣。'
    await runDramaGenerationBatch({ ...io, ...scope, assetPromptDrafts: { [look.id]: edited } })
    expect(vi.mocked(generateDramaImage).mock.calls[0][0].writing?.prompt).toBe(edited)
    expect(look.prompt).toBe('画 客场')
  })
  it('跟随项目时只跳过有原型和本次服装要求的角色，明确选定 Skill 时仍按要求写词', () => {
    const coat = asset('换装')
    const plain = asset('无底图')
    const source = asset('自动加入的上游', '原型')
    const saved = asset('已提交', '原型')
    const planned = [coat, plain, source, saved]
    const selected = [coat.id, plain.id, saved.id]
    const records: Record<string, DramaGenerationRecord> = { [saved.id]: { status: 'running', runId: 'saved', history: [] } }
    const refs = { [coat.id]: { image: image('定稿'), sourceId: null, sourceName: '定稿' } }
    const notes = Object.fromEntries(planned.map(a => [a.id, '  日常便装  ']))
    expect(planDramaPromptWriting(planned, selected, records, refs, notes, true)).toEqual({
      notes: { [coat.id]: '日常便装' }, skillAssets: [plain, source],
    })
    expect(planDramaPromptWriting(planned, selected, records, refs, notes, false)).toEqual({
      notes: { [coat.id]: '日常便装' }, skillAssets: [coat, plain, source],
    })
  })

  it('衣服图单独成图2，角色图先到位，附加来源排在后面；无文字时也可提交', async () => {
    const coat = asset('换装', '角色')
    coat.dependencies.push({ sourceId: '附件', sourceName: '附件', editPrompt: '原配饰' })
    coat.prompt = ''
    const io = session([coat, asset('角色'), asset('附件')])
    const records = io.readRecords()
    records['附件'] = selectDramaImage(undefined, image('手提包'))
    const upload = { image: image('服装'), sourceId: null, sourceName: '@黄色夹克' }
    const outfitReferences = { [coat.id]: upload }
    const opts = { ...io, assetIds: [coat.id], outfitReferences }
    expect(buildDramaGenerationPlan(io.assets, records, opts).waves).toEqual([['角色'], [coat.id]])
    expect(dramaReferenceCount(coat, records, {}, outfitReferences)).toBe(3)
    expect(planDramaPromptWriting([coat], [coat.id], records, {}, {}, true, outfitReferences).skillAssets).toEqual([])
    expect(planDramaPromptWriting([coat], [coat.id], records, {}, {}, false, outfitReferences).skillAssets).toEqual([coat])
    expect((await runDramaGenerationBatch(opts)).completed).toContain(coat.id)
    const request = vi.mocked(generateDramaImage).mock.calls.at(-1)![0]
    expect(request.references).toEqual([image('角色').url, image('服装').url, image('手提包').url])
    expect(request.writing?.prompt).toContain('为图1中的角色换上图2中的服装')
    expect(records[coat.id].sourcesByImage?.[coat.id][1]).toMatchObject({ role: 'outfit', pinned: true, mediaKey: '服装' })
    expect(getStaleDramaAssets(io.assets, records)).toEqual([])
    records['角色'] = selectDramaImage(records['角色'], image('新脸'))
    expect(getStaleDramaAssets(io.assets, records)).toContain(coat.id)
    const savedWriting = request.writing
    records[coat.id] = { status: 'running', runId: 'old', history: [], runWriting: savedWriting, runReferences: request.references }
    await runDramaGenerationBatch({ ...opts, outfitReferences: { [coat.id]: { ...upload, image: image('新衣') } } })
    expect(vi.mocked(generateDramaImage).mock.calls.at(-1)![0]).toMatchObject({ runId: 'old', references: request.references, writing: savedWriting })
    records[coat.id] = { status: 'running', runId: 'previous-version', history: [], runWriting: savedWriting }
    await runDramaGenerationBatch(opts)
    expect(vi.mocked(generateDramaImage).mock.calls.at(-1)![0]).toMatchObject({ runId: 'previous-version',
      references: [image('新脸').url, image('手提包').url] })
  })
  it('衣服图未配人物、图片重复或不属于当前项目时，在授权前阻止任务', async () => {
    const target = asset('造型')
    const io = session([target])
    const clothing = { image: image('白衬衫'), sourceName: '白衬衫', sourceId: null }
    const opts = { ...io, assetIds: [target.id], outfitReferences: { [target.id]: clothing } }
    expect((await runDramaGenerationBatch(opts)).blocked[0].reason).toContain('角色原型图')
    const same = { [target.id]: clothing }
    expect((await runDramaGenerationBatch({ ...opts, referenceOverrides: same })).blocked[0].reason).toContain('同一张图')
    const other = { [target.id]: { ...clothing, image: { ...image('外部图片'), projectId: 'p2' } } }
    expect((await runDramaGenerationBatch({ ...opts, referenceOverrides: same, outfitReferences: other })).blocked[0].reason).toContain('服装参考图已变化或不可用')
    expect(mintSpendGrant).not.toHaveBeenCalled()
  })
  it.each(['', '原型待生成', null])('单次上传的角色原型可以新增或替换 %s 的底图，原项目依赖和原型定稿保持原样', async original => {
    const coat = asset('夜班造型', original)
    coat.prompt = ''
    const io = session([asset('原型待生成'), coat])
    const chosen = { image: image('上传的原型.png'), sourceName: '上传的原型', sourceId: null }
    const scope = { assetIds: [coat.id], referenceOverrides: { [coat.id]: chosen }, outfitNotes: { [coat.id]: '换成深蓝色制服' } }
    expect(buildDramaGenerationPlan(io.assets, io.readRecords(), scope)).toEqual({ waves: [[coat.id]], blocked: [], pausedIds: [] })
    expect(dramaReferenceCount(coat, io.readRecords(), scope.referenceOverrides)).toBe(1)
    await runDramaGenerationBatch({ ...io, ...scope })
    expect(generateDramaImage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ references: [chosen.image.url],
      writing: expect.objectContaining({ prompt: '沿用参考图中的人物和构图，只调整以下衣装。\n换成深蓝色制服',
        profile: { mode: 'asset', source: '本次服装要求', fingerprint: '' } }) }))
    expect(io.readRecords()[coat.id].sourcesByImage?.[coat.id]).toEqual([{ sourceId: null, sourceName: chosen.sourceName, mediaKey: chosen.image.mediaKey, pinned: true }])
    expect(io.readRecords()['原型待生成']).toBeUndefined()
    expect(getStaleDramaAssets(io.assets, io.readRecords())).toEqual([])
    expect(coat).toEqual({ ...asset('夜班造型', original), prompt: '' })
  })

  it('自选项目定稿改变或图片来自其他项目时，在授权前阻止换装', async () => {
    const io = session([asset('原型'), asset('衬衫')])
    const first = image('project-portrait')
    const chosen = { image: first, sourceId: '原型', sourceName: '原型' }
    const scope = { assetIds: ['衬衫'], referenceOverrides: { 衬衫: chosen } }
    io.readRecords()['原型'] = selectDramaImage(undefined, first)
    expect(buildDramaGenerationPlan(io.assets, io.readRecords(), scope).waves).toEqual([['衬衫']])
    io.readRecords()['原型'] = selectDramaImage(io.readRecords()['原型'], image('project-portrait-v2'))
    expect((await runDramaGenerationBatch({ ...io, ...scope })).blocked).toHaveLength(1)
    expect((await runDramaGenerationBatch({ ...io, ...scope, referenceOverrides: {
      衬衫: { ...chosen, sourceId: null, image: { ...first, projectId: '另一个项目' } },
    } })).blocked).toHaveLength(1)
    expect(mintSpendGrant).not.toHaveBeenCalled()
  })

  it('多个必要来源继续等待就绪，同时保留本次选择的角色原型；重放只使用已保存的提交输入', async () => {
    const coat = asset('衬衫', '造型')
    coat.dependencies.push({ sourceId: '帽子', sourceName: '帽子', editPrompt: '加帽子' })
    const io = session([coat, asset('造型'), asset('帽子')])
    const selected = image('原型1')
    const scope = { assetIds: ['衬衫'], referenceOverrides: { 衬衫: { image: selected, sourceId: null, sourceName: '上传' } } }
    expect(dramaReferenceCount(coat, io.readRecords(), scope.referenceOverrides)).toBe(3)
    expect(buildDramaGenerationPlan(io.assets, io.readRecords(), scope).waves[1]).toEqual(['衬衫'])
    await runDramaGenerationBatch({ ...io, ...scope })
    expect(vi.mocked(generateDramaImage).mock.calls.at(-1)![0].references).toEqual([selected.url, image('造型').url, image('帽子').url])
    const replay = session([coat])
    replay.readRecords()['衬衫'] = { history: [], status: 'running', runId: 'saved', runReferences: [image('已提交原型').url] }
    await runDramaGenerationBatch({ ...replay, ...scope })
    expect(vi.mocked(generateDramaImage).mock.calls.at(-1)![0]).toMatchObject({ runId: 'saved', references: [image('已提交原型').url] })
  })
  it('提交逐项确认过的成品词，缺少任何预览时不授权图片任务', async () => {
    const io = session([asset('A'), asset('B')])
    const profile = { mode: 'external' as const, source: '水彩', fingerprint: 'v2' }
    const writing = new Map([['A', { prompt: '水墨画，留白。', profile }]])
    const prepareWriting = vi.fn()
    const options = { ...io, reviewedWriting: writing, prepareWriting }
    await expect(runDramaGenerationBatch(options)).rejects.toThrow('重新预览')
    expect(mintSpendGrant).not.toHaveBeenCalled()
    expect(generateDramaImage).not.toHaveBeenCalled()
    writing.set('B', { prompt: 'Ciel gris --no flowers', profile })
    await runDramaGenerationBatch(options)
    expect(prepareWriting).not.toHaveBeenCalled()
    expect(vi.mocked(generateDramaImage).mock.calls.map(([request]) => request.writing)).toEqual(Array.from(writing.values()))
  })
  it('角色三视图只用当前定稿底图和图片节点原提示词，跳过上游工作和写词；单张成为正式图', async () => {
    const io = session([asset('角色', '未制作的上游'), asset('未制作的上游')])
    io.bindImage.mockImplementation(async (_p, url) => image(url))
    const records = io.readRecords()
    records['角色'] = { status: 'ready', selected: image('原定稿'), provisional: image('暂用'), history: [image('暂用')] }
    const prepareWriting = vi.fn()
    const prompt = '  原样保留第一行。\n\n第二行。'
    const turnaround = { assetId: '角色', sourceMediaKey: '原定稿', prompt }
    const opts = { ...io, turnaround, prepareWriting, imageSettings: { aspect_ratio: '16:9' } }
    vi.mocked(generateDramaImage).mockResolvedValueOnce('三视图').mockResolvedValueOnce('重做')
    expect((await runDramaGenerationBatch(opts)).completed).toEqual(['角色'])
    expect(prepareWriting).not.toHaveBeenCalled()
    expect(generateDramaImage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ turnaround: true, references: [image('原定稿').url],
      imageSettings: { aspect_ratio: '16:9' }, regenerate: true, writing: { prompt, profile: { mode: 'asset', source: '图片节点 · 人物三视图', fingerprint: '' } } }))
    expect(records['角色']).toMatchObject({ selected: image('三视图'), history: [image('三视图'), image('原定稿'), image('暂用')],
      turnaroundSources: { 三视图: '原定稿' }, writingByImage: { 三视图: { prompt } } })
    expect(records['角色'].provisional).toBeUndefined()
    await runDramaGenerationBatch(opts)
    expect(vi.mocked(generateDramaImage).mock.calls[1][0].references).toEqual([image('原定稿').url])
    expect(records['角色']).toMatchObject({ selected: image('三视图'), turnaroundSources: { 重做: '原定稿', 三视图: '原定稿' } })
    expect(() => setProvisionalDramaImage(records['角色'], image('暂用'))).toThrow('定稿')
    expect(selectDramaImage(records['角色'], image('重做')).turnaroundSources).toEqual(records['角色'].turnaroundSources)
  })

  it.each(['单请求多张', '分开多份', '只到一张的原生多张'])('%s 的三视图必须手选，首张到达也不会替换原定稿', async kind => {
    const io = session([asset('A')])
    io.bindImage.mockImplementation(async (_p, url) => image(url))
    const records = io.readRecords()
    records.A = selectDramaImage(undefined, image('底图'))
    const split = kind === '分开多份'
    const imageSettings = split ? { generationVariantCount: 2 } : kind === '只到一张的原生多张' ? { count: 3 } : {}
    vi.mocked(generateDramaImage).mockResolvedValueOnce(kind === '单请求多张' ? ['a', 'b'] : 'a').mockImplementationOnce(async () => {
      expect(records.A.selected).toEqual(image('底图'))
      return 'b'
    })
    await runDramaGenerationBatch({ ...io, turnaround: { assetId: 'A', sourceMediaKey: '底图', prompt: '转面' }, imageSettings })
    expect(records.A.selected).toEqual(image('底图'))
    expect(records.A.turnaroundSources?.a).toBe('底图')
    expect(() => setProvisionalDramaImage(records.A, image('a'))).toThrow('定稿')
    records.A = selectDramaImage(records.A, image('a'))
    expect(records.A.selected).toEqual(image('a'))
    expect(records.A.turnaroundSources?.a).toBe('底图')
    // A later ordinary generation and selection must keep the earlier sheets identifiable.
    vi.mocked(generateDramaImage).mockReset().mockResolvedValueOnce('其他候选')
    await runDramaGenerationBatch({ ...io, assetIds: ['A'], regenerateIds: ['A'] })
    expect(records.A.turnaroundSources?.a).toBe('底图')
    expect(records.A.selected).toEqual(image('a'))
  })

  it('三视图失败保留底图，原任务找回以后尊重其间人工改选的正式资产', async () => {
    const io = session([asset('A')])
    io.bindImage.mockImplementation(async (_p, url) => image(url))
    const records = io.readRecords()
    records.A = { status: 'ready', selected: image('原定稿'), history: [] }
    const query = { taskId: 'accepted-turnaround', vendor: 'v', modelKey: 'm', taskKind: 'image_edit' as const }
    vi.mocked(generateDramaImage).mockRejectedValueOnce(new RecoverableTimeoutError(query))
    const opts = { ...io, turnaround: { assetId: 'A', sourceMediaKey: '原定稿', prompt: '角色正侧背面' } }
    expect((await runDramaGenerationBatch(opts)).failed).toEqual(['A'])
    expect(records.A).toMatchObject({ status: 'recoverable', selected: image('原定稿'), runTurnaroundSource: '原定稿', query })
    records.A = selectDramaImage(JSON.parse(JSON.stringify(records.A)), image('新定稿'))
    vi.mocked(recoverDramaImage).mockResolvedValueOnce('找回的三视图')
    await recoverDramaGeneration({ ...io, assetId: 'A' })
    expect(records.A).toMatchObject({ status: 'ready', selected: image('新定稿'), turnaroundSources: { 找回的三视图: '原定稿' } })
    expect(records.A.history).toContainEqual(image('原定稿'))
    expect(generateDramaImage).toHaveBeenCalledTimes(1)
  })

  it('供应商返回不同 URL 但与底图相同的文件，明确失败且不登记为三视图', async () => {
    const io = session([asset('A')])
    const records = io.readRecords()
    records.A = { status: 'ready', selected: image('原定稿'), history: [] }
    const opts = { ...io, turnaround: { assetId: 'A', sourceMediaKey: '原定稿', prompt: '角色正侧背面' } }
    io.bindImage.mockResolvedValue(image('原定稿'))
    vi.mocked(generateDramaImage).mockResolvedValueOnce('不同地址同一文件')
    expect((await runDramaGenerationBatch(opts)).failed).toEqual(['A'])
    expect(records.A).toMatchObject({ status: 'failed', selected: image('原定稿'), history: [image('原定稿')],
      error: expect.stringContaining('与定稿底图相同') })
    expect(records.A.turnaroundSources).toBeUndefined()
    expect(records.A.pendingUrl).toBeUndefined()
    const query = { taskId: 'interrupted-sheet', vendor: 'v', modelKey: 'm', taskKind: 'image_edit' as const }
    vi.mocked(generateDramaImage).mockRejectedValueOnce(new RecoverableTimeoutError(query))
    await runDramaGenerationBatch(opts)
    vi.mocked(recoverDramaImage).mockResolvedValueOnce('原任务再次返回原图')
    await expect(recoverDramaGeneration({ ...io, assetId: 'A' })).rejects.toThrow('与定稿底图相同')
    expect(records.A.status).toBe('failed')
    expect(records.A.pendingUrl).toBeUndefined()
  })

  it('无角色定稿、过期底图、其他项目的定稿、非角色以及空提示词均在付费前拦截', async () => {
    const io = session([asset('A'), { ...asset('B'), category: 'prop' }])
    const records = io.readRecords()
    records.B = selectDramaImage(undefined, image('底图'))
    const opts = { ...io, turnaround: { assetId: 'A', sourceMediaKey: '底图', prompt: '四面图' } }
    expect((await runDramaGenerationBatch(opts)).blocked).toHaveLength(1)
    records.A = selectDramaImage(undefined, image('新底图'))
    expect((await runDramaGenerationBatch(opts)).blocked).toHaveLength(1)
    records.A = selectDramaImage(undefined, { ...image('底图'), projectId: 'other' })
    expect((await runDramaGenerationBatch(opts)).blocked).toHaveLength(1)
    expect((await runDramaGenerationBatch({ ...opts, turnaround: { ...opts.turnaround, assetId: 'B' } })).blocked).toHaveLength(1)
    records.A = selectDramaImage(undefined, image('底图'))
    expect((await runDramaGenerationBatch({ ...opts, turnaround: { ...opts.turnaround, prompt: ' ' } })).blocked).toHaveLength(1)
    expect(mintSpendGrant).not.toHaveBeenCalled()
    expect(generateDramaImage).not.toHaveBeenCalled()
  })

  it('画布多份数共享每资产预算，保留独立任务和候选，原生数量只提交一次', async () => {
    const io = session([asset('林岚')])
    io.bindImage.mockImplementation(async (_project, url) => image(url))
    let serial = 0
    vi.mocked(generateDramaImage).mockImplementation(async ({ runId, onQuery }) => {
      onQuery({ taskId: 'canvas-image:' + runId, vendor: 'v', modelKey: 'm', taskKind: 'text_to_image' })
      return '图' + ++serial
    })
    const imageSettings = { generationVariantCount: 3, aspect_ratio: '2:3', negative_prompt: '避免反光' }
    const result = await runDramaGenerationBatch({ ...io, imageSettings })
    expect(result.completed).toEqual(['林岚'])
    expect(mintSpendGrant).toHaveBeenCalledWith(['林岚'], 3)
    const calls = vi.mocked(generateDramaImage).mock.calls.map(([call]) => call)
    expect(calls.map(call => call.regenerate)).toEqual([false, true, true])
    expect(new Set(calls.map(call => call.runId)).size).toBe(3)
    for (const call of calls) expect(call.imageSettings).toEqual({ generationVariantCount: 3, aspect_ratio: '2:3' })
    expect(io.readRecords()['林岚']).toMatchObject({ status: 'review', history: ['图3', '图2', '图1'].map(image),
      writingByImage: { 图1: { prompt: '画 林岚' } } })
    expect(io.readRecords()['林岚'].writingByImage?.['图1'].negativePrompt).toBeUndefined()
    expect(io.readRecords()['林岚'].variantRuns?.every(run => !!run.query)).toBe(true)
    await runDramaGenerationBatch({ ...io, regenerateIds: ['林岚'], imageSettings: { count: 4, generationVariantCount: 1 } })
    expect(generateDramaImage).toHaveBeenCalledTimes(4)
    expect(mintSpendGrant).toHaveBeenLastCalledWith(['林岚'], 1)
  })

  it('多份候选全部失败时仍保留已写好的词和当次参数，供重试使用', async () => {
    const io = session([asset('A')])
    const writing = { prompt: '已写好的正向词', negativePrompt: 'Skill 负向词', inputHash: 'hash',
      promptSkillId: 'director', profile: { mode: 'external' as const, source: 'director', fingerprint: 'abc' } }
    const imageSettings = { generationVariantCount: 2, negative_prompt: '本次手填负向词' }
    vi.mocked(generateDramaImage).mockRejectedValue(new Error('供应商拒绝任务'))
    const result = await runDramaGenerationBatch({ ...io, imageSettings, prepareWriting: async () => new Map([['A', writing]]) })
    expect(result.failed).toEqual(['A'])
    expect(io.readRecords().A).toMatchObject({ status: 'failed', history: [], runSettings: { imageSettings: { generationVariantCount: 2 } },
      runWriting: { prompt: '已写好的正向词\n\nNegative prompt: Skill 负向词', inputHash: 'hash', promptSkillId: 'director' } })
    expect(io.readRecords().A.runSettings?.imageSettings).not.toHaveProperty('negative_prompt')
    expect(io.readRecords().A.runWriting?.negativePrompt).toBeUndefined()
  })

  it('旧版并行批次含多份回执时分别找回，保留已出图和真实失败', async () => {
    const io = session([asset('道具')])
    const checkpoint = { taskId: 'cpu-2', vendor: 'v', modelKey: 'm', taskKind: 'text_to_image' as const }
    const records = io.readRecords()
    records['道具'] = { status: 'recoverable', history: [image('一')], candidateOnly: true,
      query: checkpoint, runId: 'second', variantTotal: 4,
      runWriting: { prompt: '道具', profile: { mode: 'asset', source: '资产提示词', fingerprint: '' } },
      variantRuns: [{ runId: 'first', status: 'review' }, { runId: 'second', status: 'recoverable', query: checkpoint },
        { runId: 'third', status: 'recoverable', pendingUrl: '三' }, { runId: 'fourth', status: 'failed', error: '配额不足' }] }
    io.bindImage.mockImplementation(async (_project, url) => image(url))
    vi.mocked(recoverDramaImage).mockResolvedValueOnce('二')
    await recoverDramaGeneration({ ...io, assetId: '道具' })
    expect(recoverDramaImage).toHaveBeenCalledExactlyOnceWith('p', io.assets[0], checkpoint, expect.anything())
    expect(records['道具']).toMatchObject({ status: 'review', history: ['三', '二', '一'].map(image), error: '第 4 份：配额不足' })
    expect(records['道具'].selected).toBeUndefined()
    expect(records['道具'].variantRuns?.map(item => item.status)).toEqual(['review', 'review', 'review', 'failed'])
    await recoverDramaGeneration({ ...io, assetId: '道具' })
    expect(generateDramaImage).not.toHaveBeenCalled()
    expect(mintSpendGrant).not.toHaveBeenCalled()
  })

  it('中断后只查询已经提交的份数，并标出原计划尚未提交的份数', async () => {
    const io = session([asset('角色')])
    io.bindImage.mockImplementation(async (_project, url) => image(url))
    const query = { taskId: 'accepted-1', vendor: 'v', modelKey: 'm', taskKind: 'text_to_image' as const }
    const record: DramaGenerationRecord = { status: 'running', history: [], query, runId: 'first',
      candidateOnly: true, variantTotal: 4, variantRuns: [{ status: 'running', query, runId: 'first' }] }
    io.readRecords()['角色'] = record
    vi.mocked(recoverDramaImage).mockResolvedValueOnce('找回的图')
    await recoverDramaGeneration({ ...io, assetId: '角色' })
    expect(io.readRecords()['角色']).toMatchObject({ status: 'review', history: [image('找回的图')], error: '本批还有 3 份尚未提交。' })
    expect(generateDramaImage).not.toHaveBeenCalled()
    expect(mintSpendGrant).not.toHaveBeenCalled()
  })

  it('一次多图需手选，暂用沿用正式名，切换与撤销保留正式定稿及历史顺序', async () => {
    const io = session([asset('林岚'), asset('林岚夜', '林岚')])
    vi.mocked(generateDramaImage).mockResolvedValueOnce(['一', '二', '三'])
    io.bindImage.mockImplementation(async (_project, url) => image(url))
    const result = await runDramaGenerationBatch(io)
    const records = io.readRecords()
    const captured = records['林岚'].writingByImage
    io.assets[0].prompt = '后来修改的造型提示词'
    for (const key of ['一', '二', '三']) expect(captured?.[key]).toMatchObject({ prompt: '画 林岚', profile: { mode: 'asset' } })
    expect(result.pausedIds).toContain('林岚夜')
    expect(effectiveDramaImage(records['林岚'])).toBeUndefined()
    const names = () => namedDramaImages('林岚', records['林岚']).map(x => [x.name, x.image.mediaKey])
    expect(names()).toEqual([['林岚-1', '一'], ['林岚-2', '二'], ['林岚-3', '三']])
    records['林岚'] = setProvisionalDramaImage(records['林岚'], image('二'))
    expect(names()).toEqual([['林岚', '二'], ['林岚-1', '一'], ['林岚-2', '三']])
    expect(namedDramaImages('林岚', records['林岚'], new Set(['林岚-1'])).map(x => x.name)).toEqual(['林岚', '林岚-2', '林岚-3'])
    expect(buildDramaGenerationPlan(io.assets, records).pausedIds).toContain('林岚夜')
    records['林岚'] = selectDramaImage(records['林岚'], image('三'))
    expect(records['林岚'].provisional).toBeUndefined()
    records['林岚'] = setProvisionalDramaImage(records['林岚'], image('一'))
    expect(records['林岚'].selected?.mediaKey).toBe('三')
    records['林岚'] = setProvisionalDramaImage(records['林岚'])
    expect(names()).toEqual([['林岚', '三'], ['林岚-1', '一'], ['林岚-2', '二']])
  })

  it('多图部分绑定失败后一次找回整组，不会再次提交或重复候选', async () => {
    const io = session([asset('林岚')])
    vi.mocked(generateDramaImage).mockResolvedValueOnce(['一', '二'])
    io.bindImage.mockResolvedValueOnce(image('一')).mockRejectedValueOnce(new Error('绑定失败'))
    expect((await runDramaGenerationBatch(io)).failed).toEqual(['林岚'])
    const records = io.readRecords()
    expect(records['林岚']).toMatchObject({status:'recoverable', pendingUrls:['一','二'], history:[]})
    io.bindImage.mockImplementation(async (_project, url) => image(url))
    await recoverDramaGeneration({ ...io, assetId:'林岚' })
    expect(records['林岚']).toMatchObject({status:'review', history:[image('二'), image('一')]})
    expect(generateDramaImage).toHaveBeenCalledTimes(1)
    expect(recoverDramaImage).not.toHaveBeenCalled()
  })
  it('全剧清单中由配角底图派生的多级造型也等待人工定稿', async () => {
    const io = session([asset('原型'), asset('制服', '原型'), asset('湿制服', '制服'), asset('车票')])
    const options = { ...io, pauseForLead: true, reviewReferenceIds: new Set(['原型', '制服']) }
    const first = await runDramaGenerationBatch(options)
    expect(first.completed.sort()).toEqual(['原型', '车票'])
    expect(first.pausedIds.sort()).toEqual(['制服', '湿制服'].sort())
    const records = io.readRecords()
    expect(records['原型'].status).toBe('review')
    records['原型'] = selectDramaImage(records['原型'], records['原型'].history[0])
    const second = await runDramaGenerationBatch(options)
    expect(second.completed).toEqual(['制服'])
    expect(second.pausedIds).toEqual(['湿制服'])
    expect(records['制服'].status).toBe('review')
  })
  it('独立场景照常生成，两位主角待挑图，挑定一位只解锁这一支', async () => {
    const io = session([asset('A', '', true), asset('B', '', true), asset('A夜', 'A'), asset('B夜', 'B'), asset('场景')])
    const result = await runDramaGenerationBatch({ ...io, pauseForLead: true })
    expect(result.pausedIds.sort()).toEqual(['A夜', 'B夜'])
    const records = io.readRecords()
    expect(records.A).toMatchObject({ status: 'review', history: [image('A')] })
    expect(records['场景'].selected).toEqual(image('场景'))
    expect(records.A.selected).toBeUndefined()
    records.A = selectDramaImage(records.A, records.A.history[0])
    expect((await runDramaGenerationBatch({ ...io, pauseForLead: true })).completed).toEqual(['A夜'])
    expect(vi.mocked(generateDramaImage).mock.calls.at(-1)?.[0].references).toEqual([image('A').url])
    expect(await runDramaGenerationBatch({ ...io, pauseForLead: true })).toMatchObject({ completed: [] })
    expect(mintSpendGrant).toHaveBeenCalledTimes(4)
  })

  it('外图缺失时只拦相应资产，绑定后传真 URL；重做保留旧图并保存新候选', async () => {
    const io = session([asset('变体', null), asset('独立')])
    expect(buildDramaGenerationPlan(io.assets, {}).blocked[0]).toEqual({ id: '变体', reason: '缺少来源资产：outside.png' })
    const first = image('已有图')
    io.readRecords()['变体'] = { ...selectDramaImage(undefined, first), externalReferences: { 'outside.png': image('外图') } }
    const options = { ...io, assetIds: ['变体'], regenerateIds: ['变体'] }
    await runDramaGenerationBatch(options)
    expect(generateDramaImage).toHaveBeenCalledWith(expect.objectContaining({ references: [image('外图').url] }))
    expect(io.readRecords()['变体']).toMatchObject({ status: 'ready', selected: first,
      history: [image('变体'), first], externalReferences: { 'outside.png': image('外图') } })
  })

  it('先生成来源，来源失败即暂停当前批次，重试后按依赖顺序继续', async () => {
    const io = session([asset('分身', '本体'), asset('本体'), asset('道具')])
    vi.mocked(generateDramaImage).mockImplementation(async ({ asset }) => {
      if (asset.id === '本体') throw new Error('失败')
      return image(asset.id).url
    })
    const summary = await runDramaGenerationBatch({ ...io, assetIds: ['分身', '道具'] })
    expect(summary).toMatchObject({ failed: ['本体'], completed: [] })
    vi.mocked(generateDramaImage).mockImplementation(async ({ asset }) => image(asset.id).url)
    expect((await runDramaGenerationBatch(io)).completed).toEqual(['本体', '道具', '分身'])
  })

  it('下载失败及服务商超时只找回原图，不再付费生成', async () => {
    const io = session([asset('第一张')])
    io.bindImage.mockRejectedValueOnce(new Error('磁盘繁忙'))
    await runDramaGenerationBatch(io)
    expect(io.readRecords()['第一张']).toMatchObject({ status: 'recoverable', pendingUrl: image('第一张').url })
    await recoverDramaGeneration({ ...io, assetId: '第一张' })
    expect(recoverDramaImage).not.toHaveBeenCalled()
    expect(generateDramaImage).toHaveBeenCalledTimes(1)
    const query = { taskId: 'job', vendor: 'vendor', modelKey: 'm', taskKind: 'image_edit' as const }
    vi.mocked(generateDramaImage).mockRejectedValueOnce(new RecoverableTimeoutError(query))
    await runDramaGenerationBatch({ ...io, regenerateIds: ['第一张'] })
    await runDramaGenerationBatch({ ...io, regenerateIds: ['第一张'] })
    vi.mocked(recoverDramaImage).mockResolvedValueOnce(image('找回').url)
    await recoverDramaGeneration({ ...io, assetId: '第一张' })
    expect(recoverDramaImage).toHaveBeenCalledWith('p', io.assets[0], query, expect.objectContaining({ prompt: '画 第一张' }))
    expect(io.readRecords()['第一张'].selected?.url).toBe(image('第一张').url)
    expect(generateDramaImage).toHaveBeenCalledTimes(2)
  })

  describe('从原任务刷新失效的候选图地址', () => {
    const first = 'https://images.example/first'
    const expired = 'https://images.example/expired'
    const fresh = 'https://images.example/fresh'
    const query = { taskId: 'original', vendor: 'vendor', modelKey: 'm', taskKind: 'image_edit' as const }
    function setup() {
      const io = session([asset('A')])
      io.readRecords().A = { status: 'recoverable', query, history: [], pendingUrl: first, pendingUrls: [first, expired] }
      return io
    }

    it.each([401, 403, 404, 410])('先收到可用图再遇到 HTTP %i 时只读一次原任务并完整交付', async status => {
      const io = setup()
      io.bindImage.mockImplementation(async (_project, url) => {
        if (url === expired) throw new Error("Error invoking remote method 'oxlyc:drama-assets:image': Error: Fetch failed: HTTP " + status)
        return image(url)
      })
      vi.mocked(recoverDramaImage).mockResolvedValueOnce([first, fresh])
      await recoverDramaGeneration({ ...io, assetId: 'A' })
      expect(recoverDramaImage).toHaveBeenCalledExactlyOnceWith('p', io.assets[0], query, undefined)
      expect(io.bindImage.mock.calls.map(call => call[1])).toEqual([first, expired, fresh])
      expect(io.readRecords().A).toMatchObject({ status: 'review', history: [image(fresh), image(first)] })
      expect(generateDramaImage).not.toHaveBeenCalled()
      expect(mintSpendGrant).not.toHaveBeenCalled()
    })

    it.each([{ result: [first, expired] }, { result: [fresh] }, { result: new DramaProviderFailure('服务商不再提供查询') }])('原任务未能刷新完整结果时保留旧的多图回执', async ({ result }) => {
      const io = setup()
      io.bindImage.mockResolvedValueOnce(image(first)).mockRejectedValueOnce(new Error('Fetch failed: HTTP 403'))
      if (result instanceof Error) vi.mocked(recoverDramaImage).mockRejectedValueOnce(result)
      else vi.mocked(recoverDramaImage).mockResolvedValueOnce(result)
      await expect(recoverDramaGeneration({ ...io, assetId: 'A' })).rejects.toThrow()
      expect(io.readRecords().A).toMatchObject({ status: 'recoverable', query, pendingUrl: first, pendingUrls: [first, expired], history: [] })
      expect(io.bindImage).toHaveBeenCalledTimes(2)
      expect(generateDramaImage).not.toHaveBeenCalled()
    })

    it.each(['EACCES: permission denied', 'ENOSPC: no space left on device', 'Fetch timed out after 60000ms', 'Fetch failed: HTTP 503'])('普通下载和磁盘错误不刷新链接：%s', async reason => {
      const io = setup()
      io.bindImage.mockRejectedValueOnce(new Error(reason))
      await expect(recoverDramaGeneration({ ...io, assetId: 'A' })).rejects.toThrow(reason)
      expect(recoverDramaImage).not.toHaveBeenCalled()
      expect(io.readRecords().A.pendingUrls).toEqual([first, expired])
    })
  })

  it('同一项目重复点击只发一个任务，后来手选的图在结果到达后仍是定稿', async () => {
    const io = session([asset('A')])
    let finish!: (url: string) => void
    vi.mocked(generateDramaImage).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const first = runDramaGenerationBatch(io)
    await vi.waitFor(() => expect(finish).toBeDefined())
    await expect(runDramaGenerationBatch(io)).rejects.toThrow('正在处理')
    io.readRecords().A = selectDramaImage(io.readRecords().A, image('手选'))
    finish(image('候选').url)
    await first
    expect(io.readRecords().A.selected).toEqual(image('手选'))
    expect(io.readRecords().A.history).toHaveLength(2)
  })

  it('同一批一次只派发一个资产，用户单独确认的另一批可独立执行', async () => {
    const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
    const io = session(ids.map(id => asset(id)))
    const hold = gate()
    const started: string[] = []
    vi.mocked(generateDramaImage).mockImplementation(async ({ asset }) => {
      started.push(asset.id)
      await hold.pending
      return image(asset.id).url
    })
    const jobs: ReturnType<typeof runDramaGenerationBatch>[] = []
    try {
      jobs.push(runDramaGenerationBatch({ ...io, assetIds: ids.slice(0, 4) }))
      await vi.waitFor(() => expect(started).toEqual(['A']))
      jobs.push(runDramaGenerationBatch({ ...io, assetIds: ids.slice(4) }))
      await vi.waitFor(() => expect(started).toEqual(['A', 'E']))
    } finally {
      hold.release()
      await Promise.allSettled(jobs)
    }
    await Promise.all(jobs)
    for (const id of ids) expect(io.readRecords()[id].selected).toEqual(image(id))
  })

  it('两批共享未完成的角色时，独立道具可先出图，不重复生成角色或抢跑衍生图', async () => {
    const io = session([asset('角色'), asset('衍生', '角色'), asset('道具')])
    const portrait = gate()
    vi.mocked(generateDramaImage).mockImplementation(async ({ asset }) => {
      if (asset.id === '角色') await portrait.pending
      return image(asset.id).url
    })
    const first = runDramaGenerationBatch({ ...io, assetIds: ['角色'] })
    try {
      await vi.waitFor(() => expect(generateDramaImage).toHaveBeenCalledTimes(1))
      const second = await runDramaGenerationBatch({ ...io, assetIds: ['角色', '衍生', '道具'] })
      expect(second.completed).toEqual(['道具'])
      expect(second.blocked.map(item => item.id)).toContain('衍生')
      await vi.waitFor(() => expect(io.readRecords()['道具']?.selected).toEqual(image('道具')))
      expect(vi.mocked(generateDramaImage).mock.calls.map(([req]) => req.asset.id).sort()).toEqual(['角色', '道具'])
    } finally {
      portrait.release()
      await first
    }
    expect((await first).completed).toContain('角色')
    await runDramaGenerationBatch({ ...io, assetIds: ['衍生'] })
    const submissions = vi.mocked(generateDramaImage).mock.calls.map(([req]) => req)
    expect(submissions.filter(req => req.asset.id === '角色')).toHaveLength(1)
    expect(submissions.filter(req => req.asset.id === '衍生').map(req => req.references)).toEqual([[image('角色').url]])
    expect(vi.mocked(mintSpendGrant).mock.calls.flatMap(([ids]) => ids).filter(id => id === '角色')).toHaveLength(1)
  })

  it('一项正在生成时，另一项授权失败后可立即重试，也能找回其他资产的原任务', async () => {
    const io = session([asset('A'), asset('B'), asset('C')])
    const first = gate(), recovery = gate()
    vi.mocked(generateDramaImage).mockImplementationOnce(async () => {
      await first.pending
      return image('A').url
    })
    const a = runDramaGenerationBatch({ ...io, assetIds: ['A'] })
    try {
      await vi.waitFor(() => expect(generateDramaImage).toHaveBeenCalledTimes(1))
      vi.mocked(mintSpendGrant).mockRejectedValueOnce(new Error('授权失败'))
      const options = { ...io, assetIds: ['B'] }
      await expect(runDramaGenerationBatch(options)).rejects.toThrow('授权失败')
      expect((await runDramaGenerationBatch(options)).completed).toEqual(['B'])
      io.readRecords().C = { status: 'recoverable', history: [], query: {
        taskId: 'accepted', vendor: 'v', modelKey: 'm', taskKind: 'text_to_image',
      } }
      vi.mocked(recoverDramaImage).mockImplementationOnce(async () => {
        await recovery.pending
        return image('C').url
      })
      const recover = () => recoverDramaGeneration({ ...io, assetId: 'C' })
      const c = recover()
      try {
        await vi.waitFor(() => expect(recoverDramaImage).toHaveBeenCalledTimes(1))
        await expect(recover()).rejects.toThrow()
      } finally {
        recovery.release()
        await c
      }
      expect(io.readRecords().C.selected).toEqual(image('C'))
      expect(generateDramaImage).toHaveBeenCalledTimes(2)
      expect(recoverDramaImage).toHaveBeenCalledTimes(1)
    } finally {
      first.release()
      await a
    }
  })

  it('保留每一候选的实际来源，旧图仍选定时显示变化，选定新候选后下游才受影响', async () => {
    const io = session([asset('底图'), asset('造型', '底图'), asset('镜面', '造型')])
    const records = io.readRecords()
    let serial = 0
    io.bindImage.mockImplementation(async (_p, url, name) => ({ ...image(name + ++serial), name, url }))
    await runDramaGenerationBatch(io)
    const oldVariant = records['造型'].selected!
    expect(getStaleDramaAssets(io.assets, records)).toEqual([])
    records['底图'] = selectDramaImage(records['底图'], image('底图二'))
    expect(getStaleDramaAssets(io.assets, records)).toEqual(['造型'])
    expect((await runDramaGenerationBatch(io)).completed).toEqual([])
    await runDramaGenerationBatch({ ...io, assetIds: ['造型'], regenerateIds: ['造型'] })
    expect(records['造型'].selected).toEqual(oldVariant)
    expect(getStaleDramaAssets(io.assets, records)).toEqual(['造型'])
    records['造型'] = selectDramaImage(records['造型'], records['造型'].history[0])
    expect(getStaleDramaAssets(io.assets, records)).toEqual(['镜面'])
  })

  it('恢复已有提交时，即使传入新的预览文字也使用原始提示词', async () => {
    const io = session([asset('底图')])
    const original = { prompt: '提交时的文字', profile: { mode: 'asset' as const, source: '资产提示词' as const, fingerprint: '' as const } }
    io.readRecords()['底图'] = { status: 'running', runId: '原始runId', runWriting: original, history: [] }
    await runDramaGenerationBatch({ ...io, reviewedWriting: new Map([['底图', { ...original, prompt: '后改的文字' }]]) })
    expect(generateDramaImage).toHaveBeenCalledWith(expect.objectContaining({ runId: '原始runId', writing: original }))
  })

  it('中断在回执保存前重用原 runId，已有回执的恢复只查不重新下单', async () => {
    const io = session([asset('底图')])
    const records = io.readRecords()
    records['底图'] = { status: 'running', runId: '原始runId', history: [] }
    const query = { taskId: 'canvas-image:原始runId', vendor: 'v', modelKey: 'm', taskKind: 'text_to_image' as const }
    vi.mocked(generateDramaImage).mockImplementationOnce(async request => {
      request.onQuery(query)
      throw new Error('图片提交回执尚未返回，请找回原任务')
    })
    await runDramaGenerationBatch(io)
    expect(generateDramaImage).toHaveBeenCalledWith(expect.objectContaining({ runId: '原始runId' }))
    expect(records['底图']).toMatchObject({ status: 'recoverable', query })
    await runDramaGenerationBatch(io)
    expect(generateDramaImage).toHaveBeenCalledTimes(1)
  })

  it('收到带任务号的明确失败后，重试失败项可以按当前项目语言生成', async () => {
    const raw = '中文：蓝色车票。\nEnglish: A blue ticket.'
    const io = session([{ ...asset('票'), prompt: raw, sourcePrompt: raw }])
    const query = { taskId: 'accepted', vendor: 'v', modelKey: 'm', taskKind: 'text_to_image' as const }
    vi.mocked(generateDramaImage).mockImplementationOnce(async request => {
      request.onQuery(query)
      throw new CatalogTaskFailure('测试图片任务失败')
    })
    await runDramaGenerationBatch(io)
    expect(io.readRecords()['票']).toMatchObject({ status: 'failed', query, runWriting: { prompt: 'A blue ticket.' } })
    const retry = await runDramaGenerationBatch({ ...io, retryOnly: true, imagePromptLanguage: 'zh' })
    expect(retry.completed).toEqual(['票'])
    expect(vi.mocked(generateDramaImage).mock.lastCall?.[0].writing?.prompt).toBe('蓝色车票。')
  })
})
