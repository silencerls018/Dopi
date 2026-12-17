import { describe, expect, it } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { availableConnectionCreateKinds, connectedMediaInput } from './connectionCreateMenuKinds'
import { collectInputAspectRatios } from '../nodes/aspectRatio'
import { applyLinkedImageAspect, buildAutomaticComposerModelPatch, resolveComposerModelOption } from '../nodes/composerModelSelection'
import { buildAspectRatioNodePatch, resolveNodeVisualSize } from '../nodes/nodeSizing'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { completeNodeConnection } from '../nodes/completeNodeConnection'
import { normalizeStoreSnapshot } from '../store/canvasSnapshotNormalizer'

function node(kind: GenerationCanvasNode['kind'], resultType?: 'image' | 'video' | 'audio'): GenerationCanvasNode {
  const value = createGenerationNode({ id: `source-${kind}`, kind })
  return resultType
    ? { ...value, result: { id: 'result', type: resultType, url: `result.${resultType}`, createdAt: 1 } }
    : value
}

describe('availableConnectionCreateKinds', () => {
  it.each(['cast', 'scene', 'prop'])('only offers video for outgoing image references in %s', categoryId => {
    const source = { ...node('image', 'image'), categoryId }
    expect(availableConnectionCreateKinds(source, 'right', [])).toEqual(['video', 'image', 'whiteboard'])
    expect(availableConnectionCreateKinds(source, 'left', [])).toEqual(['image', 'whiteboard'])
    expect(availableConnectionCreateKinds({ ...node('text'), categoryId }, 'right', [])).toEqual(['image'])
    expect(connectedMediaInput(source, 'left', 'image', {})).toEqual({})
    expect(connectedMediaInput(source, 'right', 'whiteboard', {})).toEqual({})
  })

  it('retains the audio board restriction and rejects a saved text-only model before adding an orphan', () => {
    const source = node('asset', 'image')
    expect(availableConnectionCreateKinds({ ...source, categoryId: 'audio' }, 'right', [])).toEqual([])
    expect(connectedMediaInput(source, 'right', 'image', { image: { modelKey: 'imagen-4' } })).toBeNull()
  })

  it('图片从右侧拖出时保留图片改图入口，并继续显示文本、画板和视频', () => {
    expect(availableConnectionCreateKinds(node('image', 'image'), 'right', [])).toEqual([
      'video',
      'image',
      'whiteboard',
      'text',
    ])
  })

  it('导入的视频素材按真实媒体类型过滤，不显示图片、画板和声音', () => {
    expect(availableConnectionCreateKinds(node('asset', 'video'), 'right', [])).toEqual([
      'video',
      'text',
    ])
  })

  it('文本只显示真正接受文本提示词连接的图片、视频和声音', () => {
    expect(availableConnectionCreateKinds(node('text'), 'right', [])).toEqual([
      'video',
      'image',
      'audio',
    ])
  })

  it('画板不会继续派生另一个画板', () => {
    expect(availableConnectionCreateKinds(node('whiteboard'), 'right', [])).toEqual([
      'video',
      'image',
      'text',
    ])
  })

  it('从图片左侧反向拖出时按真实方向过滤', () => {
    expect(availableConnectionCreateKinds(node('image', 'image'), 'left', [])).toEqual(['image', 'whiteboard', 'text'])
  })
})

describe('connected media', () => {
  const source: GenerationCanvasNode = {
    ...node('asset'), categoryId: 'cast',
    result: { id: 'r', type: 'image', url: 'https://media.test/frame.png', width: 540, height: 960, createdAt: 1 },
    meta: { imageWidth: 1200, imageHeight: 800, aspect_ratio: '1:1', userResized: true },
  }
  const video = { value: 'agnes-video', modelKey: 'agnes-video', label: 'Video', vendor: 'test' }

  it.each([true, false])('sends the original image through an image-capable mode with a saved model = %s', saved => {
    const store = useGenerationCanvasStore.getState
    store().restoreSnapshot({ nodes: [source], edges: [], groups: [] })
    if (saved) store().setGenerationDefaults({ video: {
      modelKey: video.value, vendor: video.vendor, archetype: { id: video.value, modeId: 't2v' },
      aspect_ratio: '16:9', aspect_ratio_user_set: true, duration: 8,
    } })
    const input = connectedMediaInput(source, 'right', 'video', store().generationDefaults)
    const created = store().addNode({ ...input, kind: 'video', categoryId: source.categoryId, prompt: '人物回头' })
    store().startConnection(source.id)
    completeNodeConnection(created.id)
    const { nodes, edges } = store()
    const target = nodes.find(item => item.id === created.id)!
    const initialized = saved ? target : { ...target, ...buildAutomaticComposerModelPatch(target, video, [video], nodes, edges) }
    const meta = applyLinkedImageAspect(initialized, video)
    expect(meta).toMatchObject({ archetype: { modeId: 'i2v' }, aspect_ratio: '9:16' })
    if (saved) expect(meta?.duration).toBe(8)
    store().updateNode(target.id, { meta })
    const restored = normalizeStoreSnapshot(JSON.parse(JSON.stringify(store().readDocumentSnapshot())))
    const linked = restored.nodes.find(item => item.id === target.id)!
    expect(linked.renderKind).toBe('shot-frame')
    expect(resolveNodeVisualSize(linked)).toEqual({ width: 292.5, height: 520 })
    const references = resolveGenerationReferences(linked, restored)
    expect(references.firstFrameUrl).toBe(source.result!.url)
    expect(references.lastFrameUrl).toBeUndefined()
    const { request } = buildCatalogTaskRequest(linked, { references })
    expect(request.kind).toBe('image_to_video')
    expect(JSON.stringify(request.extras)).toContain(source.result!.url)
    expect(request.extras).not.toHaveProperty('linkedImageAspectRatio')
  })

  it('reads imported portrait measurements for legacy and character reference edges', () => {
    const asset = { ...source, result: { ...source.result!, width: undefined, height: undefined },
      meta: { imageWidth: 600, imageHeight: 800, aspect_ratio: '16:9' } }
    const edge = { id: 'e', source: source.id, target: 'v' }
    expect(collectInputAspectRatios('v', [edge], [asset])).toEqual([3 / 4])
    expect(collectInputAspectRatios('v', [{ ...edge, mode: 'character_ref' }], [source])).toEqual([9 / 16])
  })

  it('keeps a custom frame local until a manual choice or actual result replaces it', () => {
    const input = connectedMediaInput({ ...source, result: { ...source.result!, width: 800, height: 620 } }, 'right', 'video', {})
    const linked = { ...node('video'), ...input, prompt: '人物回头',
      meta: { ...input?.meta, modelKey: video.value, vendor: video.vendor, aspect_ratio: '16:9' } }
    expect(applyLinkedImageAspect(linked, video)).toBe(linked.meta)
    const size = resolveNodeVisualSize(linked)
    expect(size.width / size.height).toBeCloseTo(800 / 620)
    expect(buildCatalogTaskRequest(linked).request.extras).not.toHaveProperty('linkedImageAspectRatio')
    const manual = buildAspectRatioNodePatch(linked, { ...linked.meta, aspect_ratio: '1:1', aspect_ratio_user_set: true }, 1, 'bottom')
    expect(resolveNodeVisualSize({ ...linked, ...manual })).toEqual({ width: 390, height: 390 })
    expect(resolveNodeVisualSize({ ...linked, result: source.result })).toEqual({ width: 292.5, height: 520 })
  })

  it('skips known text-only automatic defaults for image editing and maps the provider ratio field', () => {
    const image = { ...node('image'), ...connectedMediaInput(source, 'right', 'image', {}) }
    const textOnly = { value: 'imagen-4', modelKey: 'imagen-4', label: 'Text', vendor: 'test' }
    const edit = { value: 'codex-imagegen', modelKey: 'codex-imagegen', label: 'Edit', vendor: 'codex-local' }
    expect(resolveComposerModelOption(image, [textOnly, edit], [])).toBe(edit)
    const initialized = buildAutomaticComposerModelPatch(image, edit, [edit], [source, image],
      [{ id: 'wire', source: source.id, target: image.id, mode: 'reference' }])
    expect(applyLinkedImageAspect({ ...image, ...initialized }, edit)).toMatchObject({
      codex_prompt_aspect_ratio: '9:16', aspect_ratio: '9:16', archetype: { modeId: 'i2i' },
    })
  })
})
