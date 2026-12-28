import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProjectCanvas, hydrateProjectCanvases, serializeProjectCanvases, switchProjectCanvas } from '../../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { confirmAndRunNode, confirmAndRunNodeVariants, regenerateNodeInPlace, runGenerationNode, runGenerationNodesBatch } from './generationRunController'
import { localizeRemoteResultUrl } from './resultAssetLocalization'
import { recoverNodeResult } from './recoverTaskActions'
import { fetchWorkbenchTaskResultByVendor, mintSpendGrant, runWorkbenchTaskByVendor } from '../../api/taskApi'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { emptyBlockingFrame } from '../../../../electron/shared/sceneBlocking'
import { blockingLineArtPrompt } from '../../../../electron/shared/blockingLineArt'
import { encodeMention } from '../../assets/promptMentions'
import { generationCanvasTools } from '../agent/generationCanvasTools'
import * as modelHealth from './modelHealthMemory'
import { captureGenerationOrigin, generationRunTarget, originDocument } from './generationOwner'

vi.mock('../../../desktop/bridge', () => {
  const getDesktopBridge = vi.fn()
  return { getDesktopBridge, isDesktopRuntime: () => Boolean(getDesktopBridge()) }
})
vi.mock('../../api/taskApi', async importOriginal => ({ ...await importOriginal<typeof import('../../api/taskApi')>(), fetchWorkbenchTaskResultByVendor: vi.fn(), mintSpendGrant: vi.fn(), runWorkbenchTaskByVendor: vi.fn() }))
const graph = useGenerationCanvasStore.getState
const node: GenerationCanvasNode = { id: 'shared', title: '雨巷.近景', kind: 'video', position: { x: 22, y: 75 },
  meta: { modelKey: 'libtv-seedance-25', archetype: { id: 'libtv-seedance-25', modeId: 't2v' } },
  prompt: '街边一盏灯', status: 'idle' }
const initial = { nodes: [node], edges: [], groups: [] }
const localUrl = 'oxlyc-local://asset/project/1-1/video.mp4'
const importRemoteUrl = vi.fn(async () => ({ data: { url: localUrl } }))
function switchAway() {
  createProjectCanvas('1-2')
  graph().restoreSnapshot({ ...initial, nodes: [{ ...node, title: '另一场', position: { x: 500, y: 499 } }] })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getDesktopBridge).mockReturnValue({
    assets: { importRemoteUrl },
    modelCatalog: { listModels: () => [] },
  } as unknown as ReturnType<typeof getDesktopBridge>)
  graph().restoreSnapshot(hydrateProjectCanvases('project', { ...createDefaultWorkbenchProjectPayload(), generationCanvas: initial }))
})

describe('generation belongs to the canvas and node that submitted it', () => {
  it.each(['生图服务异常，积分将会在2小时内返还，请稍后重新生成', 'Provider timeout'])('never resubmits a terminal failure: %s', async error => {
    const source: GenerationCanvasNode = { ...node, kind: 'image', meta: { modelKey: 'fixture-image', modelVendor: 'fixture' } }
    graph().restoreSnapshot({ ...initial, nodes: [source] })
    const id = '20261224093503401402429'
    vi.mocked(runWorkbenchTaskByVendor).mockResolvedValueOnce({ id, kind: 'text_to_image', status: 'failed', error, assets: [], raw: {} })
    await expect(runGenerationNode(source.id, { retry: { maxAttempts: 3, baseDelayMs: 0 } })).rejects.toThrow(error)
    expect(runWorkbenchTaskByVendor).toHaveBeenCalledOnce()
    expect(fetchWorkbenchTaskResultByVendor).not.toHaveBeenCalled()
    expect(graph().nodes[0]).toMatchObject({ status: 'error', error: error + ' (taskId=' + id + ', kind=text_to_image)' })
  })
  it('retries an edited legacy scene blocking node with its canvas prompt and keeps the previous result in history', async () => {
    const previous = { id: 'old-board', type: 'image' as const, url: 'oxlyc-local://asset/project/1-1/old-board.png', createdAt: 1 }
    const source: GenerationCanvasNode = { ...node, kind: 'image', status: 'error', title: '1-1 · 起始站位', result: previous,
      prompt: '俯拍，队长站在桌旁', meta: { modelKey: 'fixture-image', modelVendor: 'fixture', sceneDraftKey: 'blocking:1-1:A',
        sceneBlockingSceneId: '1-1', sceneBlockingSlot: 'A' } }
    graph().restoreSnapshot({ ...initial, nodes: [source] })
    const { canvasId } = captureGenerationOrigin(source.title)
    const snapshot = { sceneId: '1-1', readyA: true, readyB: false, record: { sceneId: '1-1', canvasId, revision: 5,
      movement: '', bindings: {}, A: { ...emptyBlockingFrame(), prompt: '俯拍，队长站在门边' }, B: emptyBlockingFrame() } }
    const inspect = vi.fn(async () => snapshot)
    const adoptImage = vi.fn()
    vi.mocked(getDesktopBridge).mockReturnValue({ sceneBlocking: { inspect, adoptImage } } as unknown as ReturnType<typeof getDesktopBridge>)
    vi.mocked(mintSpendGrant).mockResolvedValueOnce('blocking-grant')
    const url = 'oxlyc-local://asset/project/1-1/new-board.png'
    vi.mocked(runWorkbenchTaskByVendor).mockResolvedValueOnce({ id: 'new-board', status: 'succeeded', kind: 'text_to_image',
      assets: [{ type: 'image', url }], raw: {} })

    await confirmAndRunNode(source.id)

    expect(runWorkbenchTaskByVendor).toHaveBeenCalledExactlyOnceWith('fixture', expect.objectContaining({ prompt: blockingLineArtPrompt(source.prompt!) }), undefined)
    expect(graph().nodes[0]).toMatchObject({ status: 'success', prompt: source.prompt, result: { url }, history: expect.arrayContaining([previous]) })
    expect(adoptImage).not.toHaveBeenCalled()
  })

  it('refreshes a node still using its previous scene plan and adopts the new result on the original canvas', async () => {
    const source: GenerationCanvasNode = { ...node, kind: 'image', prompt: '旧场次草稿',
      meta: { sceneBlockingSlot: 'A', sceneBlockingSceneId: '1-1', sceneBlockingPlanPrompt: '旧场次草稿' } }
    graph().restoreSnapshot({ ...initial, nodes: [source] })
    const origin = captureGenerationOrigin(source.title)
    const prompt = '修改后的场次草稿'
    const snapshot = { sceneId: '1-1', readyA: false, readyB: false, record: { sceneId: '1-1', canvasId: origin.canvasId, revision: 2,
      movement: '', bindings: {}, A: { ...emptyBlockingFrame(), prompt }, B: emptyBlockingFrame() } }
    const inspect = vi.fn(async () => snapshot).mockImplementationOnce(async () => { switchAway(); return snapshot })
    const adoptImage = vi.fn(async () => snapshot)
    vi.mocked(getDesktopBridge).mockReturnValue({ sceneBlocking: { inspect, adoptImage } } as unknown as ReturnType<typeof getDesktopBridge>)
    const url = 'oxlyc-local://asset/project/1-1/new-board.png'
    const executor = vi.fn(async () => ({ id: 'new-board', type: 'image' as const, url, createdAt: 1 }))

    await runGenerationNode(source.id, { executor })

    expect(executor).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt }), expect.anything())
    expect(originDocument(origin)?.nodes[0]).toMatchObject({ prompt, meta: { sceneBlockingPlanPrompt: prompt }, result: { url } })
    expect(graph().nodes[0].title).toBe('另一场')
    expect(adoptImage).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', canvasId: origin.canvasId, sceneId: '1-1', slot: 'A', expectedRevision: 2, url })
  })

  it('does not retry a superseded queue run when a newer run starts before authorization returns', async () => {
    const source: GenerationCanvasNode = { ...node, kind: 'image', status: 'error',
      runs: [{ id: 'earlier', status: 'error', startedAt: 1, updatedAt: 2 }], meta: { vendor: 'fixture', modelKey: 'image' } }
    graph().restoreSnapshot({ ...initial, nodes: [source] })
    const origin = captureGenerationOrigin(source.title)
    vi.mocked(mintSpendGrant).mockImplementationOnce(async () => {
      graph().appendNodeRun(source.id, { id: 'newer', status: 'running' })
      switchAway()
      return 'earlier-grant'
    })
    await confirmAndRunNode(source.id, { origin, expectedRunId: 'earlier' })
    expect(runWorkbenchTaskByVendor).not.toHaveBeenCalled()
    expect(originDocument(origin)?.nodes[0].runs?.[0].id).toBe('newer')
    expect(graph().nodes[0].status).toBe('idle')
  })
  it.each([confirmAndRunNode, regenerateNodeInPlace])('keeps a manual image on 01B when 02 becomes active while its spend grant is issued', async submit => {
    const originCanvas = createProjectCanvas('01B')
    const source: GenerationCanvasNode = { ...node, kind: 'image', title: '同名镜头', prompt: '来自01B', meta: { vendor: 'fixture', modelKey: 'image' } }
    graph().restoreSnapshot({ ...initial, nodes: [source] })
    const origin = captureGenerationOrigin(source.title)
    const other = { ...source, prompt: '来自02' }
    vi.mocked(mintSpendGrant).mockImplementationOnce(async () => {
      createProjectCanvas('02')
      graph().restoreSnapshot({ ...initial, nodes: [other] })
      return 'grant-01B'
    })
    vi.mocked(runWorkbenchTaskByVendor).mockResolvedValueOnce({ id: 'original-order', status: 'succeeded', kind: 'text_to_image',
      assets: [{ type: 'image', url: 'oxlyc-local://asset/project/01B/still.png' }], raw: {} })
    await submit(source.id)
    expect(runWorkbenchTaskByVendor).toHaveBeenCalledOnce()
    expect(vi.mocked(runWorkbenchTaskByVendor).mock.calls[0][1]).toMatchObject({ prompt: source.prompt, extras: {
      projectId: origin.projectId, sceneName: originCanvas.name, nodeId: source.id, grantId: 'grant-01B',
    } })
    expect(captureGenerationOrigin('').sceneName).toBe('02')
    expect(graph().nodes[0]).toMatchObject({ prompt: other.prompt, status: 'idle' })
    expect(graph().nodes[0].result).toBeUndefined()
    expect(originDocument(origin)?.nodes[0]).toMatchObject({ status: 'success', result: { type: 'image', taskId: 'original-order' } })
  })
  it('projects pending and sibling assets through the regular video executor and retries the original request after switching', async () => {
    const original = captureGenerationOrigin('')
    const mention = (name: string) => encodeMention(buildDramaCardReference('project', 'card-' + name, name))
    const prompt = '[素材引用]\n' + mention('手机') + '；' + mention('门厅') + '。'
    const video = { ...node, prompt, meta: { modelKey: 'sixhome', modelVendor: 'sixhome',
      archetype: { id: 'sixhome-video', modeId: 'reference', variantId: 'seedance-2.0-standard' } } }
    const pending: GenerationCanvasNode = { id: 'prop', title: '手机', kind: 'image', position: { x: 0, y: 0 } }
    const picture = (id: string, title: string): GenerationCanvasNode => ({ ...pending, id, title,
      result: { id, type: 'image', url: 'oxlyc-local://asset/project/other/' + id + '.png', createdAt: 1 } })
    graph().restoreSnapshot({ ...initial, nodes: [video, pending] })
    const sibling = createProjectCanvas('其他场')
    const hall = picture('hall', '门厅')
    graph().restoreSnapshot({ ...initial, nodes: [picture('phone', '手机'), hall] })
    switchProjectCanvas(original.canvasId)
    vi.mocked(runWorkbenchTaskByVendor).mockImplementationOnce(async () => {
      switchProjectCanvas(sibling.id)
      graph().restoreSnapshot({ ...initial, nodes: [picture('new', '门厅')] })
      throw new TypeError('Failed to fetch')
    }).mockResolvedValueOnce({ id: 'local-fixture', status: 'succeeded', kind: 'text_to_video',
      assets: [{ type: 'video', url: localUrl }], raw: {} })
    await runGenerationNode(video.id, { retry: { maxAttempts: 2, baseDelayMs: 0 } })
    const requests = vi.mocked(runWorkbenchTaskByVendor).mock.calls.map(([,request]) => request)
    expect(requests).toHaveLength(2)
    expect(requests[0]).toEqual(requests[1])
    expect(requests[0]).toMatchObject({ prompt: '[素材引用]\n手机；@图1。', extras: { referenceImages: [hall.result!.url] } })
    switchProjectCanvas(original.canvasId)
    expect(graph().nodes.find(candidate => candidate.id === video.id)?.prompt).toBe(prompt)
  })
  it('updates the owning shot’s mention when a downloaded result arrives after switching scenes', () => {
    const shot={...node,meta:{shotBlockingReferenceMentions:true}}
    const diagram:GenerationCanvasNode={id:'diagram',kind:'image',title:'站位',position:{x:0,y:0},
      meta:{sceneDraftKey:'shot-blocking:'+shot.id,blockingForVideoNodeId:shot.id}}
    graph().restoreSnapshot({...initial,nodes:[shot,diagram]})
    const owner=generationRunTarget(captureGenerationOrigin(diagram.title),diagram.id)
    switchAway()
    const preview={id:'pending',type:'image' as const,url:'https://fixture.test/diagram.png',createdAt:1}
    const downloaded={...preview,url:'oxlyc-local://asset/project/1-1/diagram.png'}
    owner.complete(preview)
    owner.finishDownload(preview.id,downloaded)
    expect(graph().nodes[0].prompt).toBe(node.prompt)
    switchProjectCanvas('canvas-1-1')
    const prompt=graph().nodes.find(item=>item.id===shot.id)!.prompt!
    expect(prompt).toContain('@[asset:'+encodeURIComponent(downloaded.url)+'] 这是人物站位参考图（开场与结尾）')
    expect(prompt).not.toContain(encodeURIComponent(preview.url))
    expect(graph().edges).toEqual([expect.objectContaining({source:diagram.id,target:shot.id,mode:'character_ref'})])
  })
  it('keeps an outstanding formal blocking delivery and a manually selected model when the renderer is asked to generate again', async () => {
    const deliveryId = 'shot-fixture'
    const model = { modelKey: 'gemini-3.0', modelVendor: 'sixhome', blockingForVideoNodeId: node.id,
      sceneDraftKey: 'shot-blocking:'+node.id, capabilityGenerationId: deliveryId }
    const run = {id: deliveryId, status:'recoverable' as const, startedAt:1, updatedAt:2}
    const target: GenerationCanvasNode = {...node, id:'drawing', kind:'image', meta:model, status:'recoverable', runs:[run]}
    graph().restoreSnapshot({...initial, nodes:[node, target]})
    const executor = vi.fn(async () => ({id:'new',type:'image' as const,url:'drawn.png',createdAt:1}))
    await expect(runGenerationNode(target.id,{executor})).rejects.toThrow('请先找回原任务')
    expect(executor).not.toHaveBeenCalled()
    expect(graph().nodes.find(n=>n.id===target.id)).toMatchObject({meta:{modelKey:'gemini-3.0'},runs:[run]})
    graph().updateNode(target.id,{status:'success',runs:[{...run,status:'success'}]})
    await runGenerationNode(target.id,{executor})
    expect(executor).toHaveBeenCalledOnce()
  })
  it('runs an unfinished transition and places the full written directions into the asset references once available', async () => {
    const frame = { actors: [], anchors: [], prompt: '蓝色草图，45°俯拍', description: '林夏留在门口' }
    const scene = { sceneId: '1-1', readyA: false, readyB: false, record: { sceneId: '1-1', A: frame,
      B: { ...frame, description: '' }, movement: '横穿过道', bindings: { shared: 'transition' } } }
    const inspect = vi.fn(async () => scene)
    vi.mocked(getDesktopBridge).mockReturnValue({ sceneBlocking: { inspect } } as unknown as ReturnType<typeof getDesktopBridge>)
    const executor = vi.fn(async (_node: GenerationCanvasNode) => ({ id: 'clip', type: 'video' as const, url: localUrl, createdAt: 1 }))
    await runGenerationNode('shared', { executor })
    expect(executor).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: node.prompt }), expect.anything())
    scene.record.B.description = '林夏横移到桌旁'
    await runGenerationNode('shared', { executor })
    const prompt = executor.mock.lastCall![0].prompt!
    expect(prompt).toContain('[素材引用]')
    expect(prompt).toContain('开始站位：林夏留在门口；走位：横穿过道；结束站位：林夏横移到桌旁')
    expect(graph().nodes[0].prompt).toBe(node.prompt)
    expect(inspect).toHaveBeenCalledTimes(2)
  })
  it('creates and writes video nodes without fetching a diagram, including when authorization later fails', async () => {
    const inspect = vi.fn(async () => { throw new Error('意外读取站位') })
    vi.mocked(getDesktopBridge).mockReturnValue({ sceneBlocking: { inspect, diagramUrls: inspect } } as unknown as ReturnType<typeof getDesktopBridge>)
    const created = await generationCanvasTools.execute({ tool: 'create_nodes', nodes: [{ kind: 'video', prompt: '第一版' }] })
    expect(created.ok).toBe(true)
    const updated = await generationCanvasTools.execute({ tool: 'update_node_prompt', nodeId: 'shared', prompt: '第二版' })
    expect(updated.ok).toBe(true)
    vi.mocked(mintSpendGrant).mockRejectedValue(new Error('余额不足'))
    await confirmAndRunNode('shared')
    await regenerateNodeInPlace('shared')
    await confirmAndRunNodeVariants('shared', 3)
    expect(mintSpendGrant).toHaveBeenCalledTimes(3)
    expect(inspect).not.toHaveBeenCalled()
    expect(graph().nodes.find(n => n.id === 'shared')).toMatchObject({ prompt: '第二版', status: 'idle' })
  })
  it('batches shots without a layout and reuses the same submitted diagram state on a transient provider retry', async () => {
    const inspect = vi.fn(async () => ({ sceneId: '01', record: null, readyA: false, readyB: false }))
    const diagramUrls = vi.fn(async () => [])
    vi.mocked(getDesktopBridge).mockReturnValue({ sceneBlocking: { inspect, diagramUrls } } as unknown as ReturnType<typeof getDesktopBridge>)
    graph().restoreSnapshot({ ...initial, nodes: [node, { ...node, id: 'other' }] })
    const executor = vi.fn(async (_node: GenerationCanvasNode) => ({ id: 'clip', type: 'video' as const, url: localUrl, createdAt: 1 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const results = await runGenerationNodesBatch(['shared', 'other'], { executor, retry: { maxAttempts: 2, baseDelayMs: 0 } })
    expect(results.failures).toEqual([])
    expect(results.successes).toHaveLength(2)
    expect(executor).toHaveBeenCalledTimes(3)
    expect(executor.mock.calls.every(([submitted]) => submitted.prompt === node.prompt)).toBe(true)
    expect(inspect).toHaveBeenCalledTimes(2)
    expect(diagramUrls).toHaveBeenCalledTimes(2)
  })
  it('runs ordinary videos even when optional scene data is unavailable and reports the error for assigned staging', async () => {
    const inspect = vi.fn(async () => { throw new Error('场次与画布不匹配') })
    vi.mocked(getDesktopBridge).mockReturnValue({ sceneBlocking: { inspect } } as unknown as ReturnType<typeof getDesktopBridge>)
    const failure = vi.spyOn(modelHealth, 'recordModelFailure')
    try {
      const executor = vi.fn(async () => ({ id: 'video-1', type: 'video' as const, url: localUrl, createdAt: 1 }))
      await runGenerationNode('shared', { executor })
      expect(executor).toHaveBeenCalledWith(expect.objectContaining({ prompt: node.prompt }), expect.anything())
      executor.mockClear()
      graph().updateNode('shared', { meta: { ...node.meta, shotBlockingReferenceMentions: true } })
      await expect(runGenerationNode('shared', { executor })).rejects.toThrow('场次与画布不匹配')
      expect(executor).not.toHaveBeenCalled()
      expect(failure).not.toHaveBeenCalled()
      expect(graph().nodes[0]).toMatchObject({ status: 'error', error: '场次与画布不匹配' })
    } finally { failure.mockRestore() }
  })
  it('downloads under 1-1 with the submitted name when 1-2 is active, without moving either node', async () => {
    let finish!: () => void
    const latch = new Promise<void>(resolve => { finish = resolve })
    const pending = runGenerationNode('shared', { executor: async (_node, context) => {
      await latch
      context!.onProgress!({ phase: 'waiting', message: '', taskId: 'original-task' })
      return localizeRemoteResultUrl({ id: 'done', type: 'video', createdAt: 100, url: 'https://example.com/cdn.mp4' }, 'project', 'shared', context!.origin)
    } })
    const runId = graph().nodes[0].runs![0].id
    switchAway()
    switchProjectCanvas('canvas-1-1')
    expect(graph().nodes[0].status).toBe('running')
    const secondId = serializeProjectCanvases().generationCanvases![1].id
    switchProjectCanvas(secondId)
    finish()
    await pending
    expect(importRemoteUrl).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project', sceneName: '1-1', nodeTitle: node.title, ownerNodeId: 'shared' }))
    expect(graph().nodes[0]).toMatchObject({ title: '另一场', status: 'idle', position: { x: 500, y: 499 } })
    expect(graph().nodes[0].result).toBeUndefined()
    switchProjectCanvas('canvas-1-1')
    expect(graph().nodes[0]).toMatchObject({ title: node.title, status: 'success', position: node.position, result: { id: 'done', url: localUrl }, runs: [{ id: runId, taskId: 'original-task' }] })
  })
  it('runs storyboard images through unavailable or unassigned scene boards, adding only the selected shot layout', async () => {
    const frame = { actors: [], anchors: [], prompt: '绿色人物色块', description: '队长站在围板旁' }
    const scene = { sceneId: '01', readyA: false, readyB: false, record: { sceneId: '01', A: { ...frame, description: '' }, B: frame, movement: '', bindings: {} } }
    const inspect = vi.fn(async () => scene).mockRejectedValueOnce(new Error('站位图未关联'))
    vi.mocked(getDesktopBridge).mockReturnValue({ sceneBlocking: { inspect } } as unknown as ReturnType<typeof getDesktopBridge>)
    const still: GenerationCanvasNode = { ...node, kind: 'image', categoryId: 'shots', meta: {} }
    graph().restoreSnapshot({ ...initial, nodes: [still] })
    const executor = vi.fn(async (_input: GenerationCanvasNode) => ({ id: 'still', type: 'image' as const, url: 'oxlyc-local://asset/project/still.png', createdAt: 1 }))
    await runGenerationNode(still.id, { executor })
    expect(executor.mock.calls[0]?.[0]).toMatchObject({ prompt: node.prompt })
    scene.record.A.description = '队长站在围板旁'
    await runGenerationNode(still.id, { executor })
    expect(executor.mock.lastCall?.[0].prompt).toBe(node.prompt)
    scene.record.bindings = { [still.id]: 'A' }
    await runGenerationNode(still.id, { executor })
    const submitted = executor.mock.lastCall?.[0]
    expect(submitted?.prompt).toContain('队长站在围板旁')
    expect(submitted?.prompt).not.toContain('绿色人物色块')
  })

  it('recovers a persisted image with the original vendor/model/task; simultaneous reconnects share the same query', async () => {
    const query = { vendor: 'original', modelKey: 'original-model', taskKind: 'image_edit' as const, taskId: 'vendor-22' }
    graph().restoreSnapshot({ ...initial, nodes: [{ ...node, kind: 'image', status: 'running', runs: [{ id: 'run22', taskId: query.taskId, query, status: 'running', startedAt: 1, updatedAt: 2 }] }] })
    expect(graph().nodes[0].status).toBe('recoverable')
    vi.mocked(fetchWorkbenchTaskResultByVendor).mockResolvedValue({ vendor: 'original', result: { id: query.taskId, kind: 'image_edit', status: 'succeeded', assets: [{ type: 'image', url: 'oxlyc-local://asset/project/result.png' }], raw: {} } })
    const pending = Promise.all([recoverNodeResult('shared'), recoverNodeResult('shared')])
    switchAway()
    await pending
    expect(fetchWorkbenchTaskResultByVendor).toHaveBeenCalledTimes(1)
    expect(fetchWorkbenchTaskResultByVendor).toHaveBeenCalledWith(expect.objectContaining({ ...query, projectId: 'project', sceneName: '1-1', nodeId: 'shared' }))
    expect(graph().nodes[0].result).toBeUndefined()
    switchProjectCanvas('canvas-1-1')
    expect(graph().nodes[0]).toMatchObject({ status: 'success', result: { type: 'image' } })
  })
})
