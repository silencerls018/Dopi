import { beforeEach, describe, expect, it, vi } from 'vitest'
import { doubaoMediaModels } from '../../../../electron/ai/nativeMedia/doubaoModels'
import { tapnowModelKey, type TapnowModel } from '../../../../electron/catalog/tapnowSchema'
import { taskTemplateParams } from '../../../../electron/catalog/taskParams'
import { emptyBlockingFrame } from '../../../../electron/shared/sceneBlocking'
import { getDesktopBridge } from '../../../desktop/bridge'
import { createProjectCanvas, hydrateProjectCanvases } from '../../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { buildGenerationCostRequest, ManualCostRequired } from './generationCostRequest'
import { captureGenerationOrigin } from './generationOwner'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))

const image: TapnowModel = {
  kind: 'image', name: 'mock-image',
  modes: [{ id: 'text', min: 0, max: 0, params: [] }, { id: 'reference', min: 1, max: 2, params: [] }],
}
const video: TapnowModel = {
  kind: 'video', name: 'mock-video',
  modes: [{ id: 'image_to_video', min: 1, max: 1, params: [] }],
}
const audio: TapnowModel = {
  kind: 'audio', name: 'mock-audio',
  modes: [{ id: 'speech', min: 0, max: 0, params: [] }],
}
function makeNode(model: TapnowModel): GenerationCanvasNode {
  return {
    id: 'target', kind: model.kind, title: 'Draft', position: { x: 400, y: 0 }, prompt: 'edited prompt',
    meta: { modelKey: tapnowModelKey(model), modelVendor: 'tapnow', tapnowModel: model, generationVariantCount: 3 },
  }
}
const asset: GenerationCanvasNode = {
  id: 'asset', title: 'reference', kind: 'asset', position: { x: 0, y: 0 },
  result: { id: 'saved', createdAt: 1, type: 'image', url: 'oxlyc-local://asset/project/1.png' },
}
const edge: GenerationCanvasEdge = { id: 'ref', source: asset.id, target: 'target', mode: 'reference' }
const graph = useGenerationCanvasStore.getState
function restore(nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[] = []) {
  graph().restoreSnapshot(hydrateProjectCanvases('project', {
    ...createDefaultWorkbenchProjectPayload(), generationCanvas: { nodes, edges, groups: [] },
  }))
}
const listModels = vi.fn(async () => [image, video, audio].map(model => ({
  vendorKey: 'tapnow', modelKey: tapnowModelKey(model), kind: model.kind, enabled: true, meta: { tapnowModel: model },
})))
const listVendors = vi.fn(async () => [{ key: 'tapnow', name: 'TapNow', enabled: true, authType: 'bearer', hasApiKey: true }])
const run = vi.fn(), grantSpend = vi.fn(), extractFrame = vi.fn(), upload = vi.fn(), adoptImage = vi.fn()
const bridge = {
  modelCatalog: { listModelsAsync: listModels, listVendorsAsync: listVendors },
  tasks: { run, grantSpend }, video: { extractFrame }, assets: { upload },
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getDesktopBridge).mockReturnValue(bridge as unknown as ReturnType<typeof getDesktopBridge>)
})

describe('local generation cost request', () => {
  it('previews the same visible pictures after switching from frame mode to Doubao Fast', async () => {
    const [model] = doubaoMediaModels('video')
    const vendorKey = 'doubao-native-video', modelKey = vendorKey + '/' + model.id
    const hidden = 'oxlyc-local://asset/project/hidden.png'
    const node = { ...makeNode(video), meta: { modelVendor: vendorKey, modelKey, nativeMedia: model, lastFrameUrl: hidden } }
    const second = { ...asset, id: 'second', result: { ...asset.result!, url: 'oxlyc-local://asset/project/second.png' } }
    vi.mocked(getDesktopBridge).mockReturnValue({ ...bridge, modelCatalog: {
      listModelsAsync: async () => [{ vendorKey, modelKey, enabled: true, kind: 'video', meta: { nativeMedia: model } }],
      listVendorsAsync: async () => [{ key: vendorKey, authType: 'none', enabled: true }],
    } } as unknown as ReturnType<typeof getDesktopBridge>)
    restore([asset, second, node], [
      { ...edge, mode: 'first_frame', order: 1 },
      { ...edge, id: 'end', source: second.id, mode: 'last_frame', order: 0 },
    ])
    const before = graph()
    const { request } = await buildGenerationCostRequest(node.id)
    expect(taskTemplateParams(request).reference_images).toEqual([asset.result!.url, second.result.url])
    expect(JSON.stringify(request)).not.toContain(hidden)
    expect(graph()).toBe(before)
    for (const spy of [run, grantSpend, extractFrame, upload]) expect(spy).not.toHaveBeenCalled()
  })

  it('uses the latest prompt, connected text and reference mode without mutating or submitting the draft', async () => {
    const text: GenerationCanvasNode = { id: 'text', title: 'Note', position: { x: 0, y: 100 }, kind: 'text', prompt: 'morning fog' }
    restore([asset, text, makeNode(image)], [edge, { ...edge, id: 'note', source: text.id }])
    graph().updateNode('target', { prompt: 'current draft' })
    const before = graph()
    const { vendor, request } = await buildGenerationCostRequest('target')
    expect(vendor).toBe('tapnow')
    expect(request.kind).toBe('image_edit')
    expect(request.prompt).toContain('current draft')
    expect(request.prompt).toContain('morning fog')
    expect(taskTemplateParams(request)).toMatchObject({ tapnow_mode: 'reference', tapnow_images: [asset.result!.url] })
    expect(request.extras).toMatchObject({ projectId: 'project', nodeId: 'target', modelKey: tapnowModelKey(image),
      sceneCanvasId: captureGenerationOrigin('').canvasId })
    expect(request.extras).not.toHaveProperty('grantId')
    expect(graph()).toBe(before)
    for (const spy of [run, grantSpend, extractFrame, upload]) expect(spy).not.toHaveBeenCalled()
  })

  it('hydrates the current audio model without requiring its schema on the saved node', async () => {
    restore([{ ...makeNode(audio), meta: { modelKey: tapnowModelKey(audio), modelVendor: 'tapnow' } }])
    const { request } = await buildGenerationCostRequest('target')
    expect(request.kind).toBe('text_to_audio')
    expect(taskTemplateParams(request).tapnow_mode).toBe('speech')
    expect(graph().nodes[0].meta).not.toHaveProperty('tapnowModel')
  })

  it('includes the latest saved scene draft but does not adopt it or rewrite the old prompt', async () => {
    const draft = makeNode(image)
    restore([{ ...draft, meta: { ...draft.meta, sceneBlockingSlot: 'A', sceneBlockingSceneId: '1-1', sceneBlockingPlanPrompt: draft.prompt } }])
    const snapshot = { sceneId: '1-1', readyA: false, readyB: false, record: {
      sceneId: '1-1', canvasId: captureGenerationOrigin('').canvasId, revision: 2,
      movement: '', bindings: {}, A: { ...emptyBlockingFrame(), prompt: 'updated plan' }, B: emptyBlockingFrame(),
    } }
    vi.mocked(getDesktopBridge).mockReturnValue({
      ...bridge, sceneBlocking: { inspect: async () => snapshot, adoptImage },
    } as unknown as ReturnType<typeof getDesktopBridge>)
    const { request } = await buildGenerationCostRequest('target')
    expect(request.prompt).toContain('updated plan')
    expect(graph().nodes[0].prompt).toBe(draft.prompt)
    expect(adoptImage).not.toHaveBeenCalled()
  })

  it('requires the manual flow for unavailable inputs and never extracts a new frame on hover', async () => {
    restore([{ ...asset, kind: 'image', result: undefined }, makeNode(image)], [edge])
    await expect(buildGenerationCostRequest('target')).rejects.toBeInstanceOf(ManualCostRequired)
    restore([{ ...asset, result: { id: 'clip', createdAt: 1, type: 'video', url: 'oxlyc-local://asset/project/movie.mp4' } },
      makeNode(video)], [{ ...edge, mode: 'first_frame' }])
    await expect(buildGenerationCostRequest('target')).rejects.toBeInstanceOf(ManualCostRequired)
    expect(extractFrame).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it.each(['edit', 'switch'])('discards an in-flight preview after a canvas %s', async action => {
    restore([makeNode(image)])
    const current = buildGenerationCostRequest('target')
    if (action === 'edit') graph().updateNode('target', { prompt: 'newer draft' })
    else createProjectCanvas('1-2')
    await expect(current).rejects.toMatchObject({ name: 'AbortError' })
  })
})
