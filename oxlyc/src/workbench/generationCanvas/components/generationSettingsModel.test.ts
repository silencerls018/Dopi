import { describe, expect, it } from 'vitest'
import { chooseDefaultModelOption, normalizeVariantForCatalog, resolveArchetypeForOption } from '../nodes/nodeModelArchetype'
import { buildNodeModelChangePatch } from '../nodes/buildNodeModelChangePatch'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyCanvasVideoSettings, extractGenerationSettings } from './generationSettingsModel'
import { normalizeStoreSnapshot } from '../store/canvasSnapshotNormalizer'
import { applyCanvasEvent } from '../events/canvasEventReducer'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import libtvDraft from '../../../../electron/catalog/fixtures/libtv-seedance25-draft.json'
import { taskTemplateParams } from '../../../../electron/catalog/taskParams'

const options: ModelOption[] = [
  { value: 'seedance-2', modelKey: 'seedance-2', label: 'Seedance', vendor: 'one', kind: 'video' },
  { value: 'custom', modelKey: 'custom', label: 'My favorite', vendor: 'two', kind: 'video', meta: { canonicalModelId: 'favorite' } },
]

describe('canvas generation defaults', () => {
  it('prevents provider batch size from multiplying the selected repeat count', () => {
    const option: ModelOption = { value: 'libtv-seedream-50', modelKey: 'libtv-seedream-50', label: 'Seedream', kind: 'image', vendor: 'libtv', meta: { archetypeId: 'libtv-seedream-50' } }
    const node: GenerationCanvasNode = { id: 'image', kind: 'image', title: '', position: { x: 0, y: 0 }, meta: { count: 4, generationVariantCount: 2 } }
    const settings = extractGenerationSettings(node, option)
    expect(settings.count).toBe(1)
    expect(settings.generationVariantCount).toBe(2)
  })
  it('does not oscillate a connected provider alias between catalog identity and canonical variant identity', () => {
    const archetype = resolveArchetypeForOption(options[0])!
    const meta = { modelKey: 'seedance-2', modelVendor: 'one' }
    expect(normalizeVariantForCatalog(meta, archetype, [])).toBeNull()
    const patch = normalizeVariantForCatalog(meta, archetype, options)!
    expect(patch.modelKey).toBe('seedance-2')
    expect(patch.archetype.modeId).toBe('omni')
    expect(normalizeVariantForCatalog({ ...meta, ...patch }, archetype, options)).toBeNull()
  })
  it('gives an explicit favorite priority over a recognized model and tolerates removed favorites', () => {
    expect(chooseDefaultModelOption(options, false, true, ['favorite'])?.value).toBe('custom')
    expect(chooseDefaultModelOption(options, false, true, ['removed'])?.value).toBe('seedance-2')
  })
  it('copies only generation choices and restores defaults with a canvas snapshot', () => {
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot({ nodes: [], edges: [], groups: [] })
    const node: GenerationCanvasNode = { id: 'draft', kind: 'video', title: '', position: { x: 0, y: 0 }, meta: {
      referenceImageUrls: ['keep-private.png'], prompt: 'do not copy', unrelated: 3,
    } }
    const patch = buildNodeModelChangePatch({ node, nodes: [], edges: [], modelOptions: options, value: 'seedance-2', vendor: 'one' })
    const settings = extractGenerationSettings({ ...node, meta: { ...patch.meta, duration: 8, generate_audio: false, generationVariantCount: 3 } }, options[0])
    expect(settings).not.toHaveProperty('referenceImageUrls')
    expect(settings).not.toHaveProperty('prompt')
    expect(settings.archetype).toMatchObject({ modeId: 'omni' })
    expect(settings.aspect_ratio_user_set).toBe(true)
    store.setGenerationDefaults({ video: settings })
    const added = useGenerationCanvasStore.getState().addNode({ kind: 'video', categoryId: 'shots' })
    expect(added.meta).toMatchObject({ modelKey: 'seedance-2', duration: 8, generationVariantCount: 3, archetype: { modeId: 'omni' } })
    const persisted = normalizeStoreSnapshot(useGenerationCanvasStore.getState().readDocumentSnapshot())
    store.restoreSnapshot({ nodes: [], edges: [], groups: [] })
    expect(useGenerationCanvasStore.getState().generationDefaults).toEqual({})
    store.restoreSnapshot(persisted)
    expect(useGenerationCanvasStore.getState().generationDefaults.video).toEqual(settings)
    const replayed = applyCanvasEvent({ nodes: [], edges: [], groups: [] }, { type: 'canvas.snapshot.restored', payload: { snapshot: persisted } })
    expect(replayed.generationDefaults?.video).toEqual(settings)
    const explicit = useGenerationCanvasStore.getState().addNode({ kind: 'video', meta: { modelKey: 'custom' } })
    expect(explicit.meta?.modelKey).toBe('custom')
  })
})

describe('automatic video duration from the title', () => {
  const libtv: ModelOption = {
    value: libtvDraft.modelKey, modelKey: libtvDraft.modelKey, vendor: 'libtv-live', kind: 'video', label: 'LibTV draft',
    meta: { libtvSchema: { ...libtvDraft.schema, modality: 'video' } },
  }
  const node: GenerationCanvasNode = {
    id: 'draft', kind: 'video', title: '1-2 宴会大厅 · 镜1 惊醒与试探（23s）', prompt: '人物惊醒。',
    position: { x: 0, y: 0 }, meta: { duration: 9 },
  }
  const targetMeta = buildNodeModelChangePatch({
    node, nodes: [node], edges: [], modelOptions: [libtv], value: libtv.value, vendor: libtv.vendor,
  }).meta

  it.each([
    [node.title, 23],
    ['第一镜（12 秒）', 12],
    ['全角（１６Ｓ）', 16],
    ['Shot 5 · 18 seconds', 18],
    ['落幕（二十五秒）', 25],
    ['镜头 6（45s）', 30],
  ] as const)('sets %s to %s seconds in the node and the LibTV request', (title, seconds) => {
    const video = { ...node, title }
    const meta = applyCanvasVideoSettings(video, { ...targetMeta, duration: 6 }, libtv, [libtv])
    expect(meta).toMatchObject({ duration: seconds, videoDurationFromTitle: true })
    const { request } = buildCatalogTaskRequest({ ...video, meta })
    expect(request.extras).toMatchObject({ duration: seconds, archetypeInput: { modeType: 'mixed2video' } })
    expect(taskTemplateParams(request).duration).toBe(seconds)
    expect(request.extras).not.toHaveProperty('videoDurationFromTitle')
  })

  it('keeps the existing duration with an untimed or ambiguous title and honors fixed mode', () => {
    for (const title of ['1-2 宴会大厅 · 镜1', '慢动作 24fps', '两段 8s 和 14s']) {
      const video = { ...node, title, prompt: '23 秒', meta: { videoDuration: 9 } }
      expect(applyCanvasVideoSettings(video, { ...targetMeta, duration: 6 }, libtv, [libtv]).duration).toBe(9)
    }
    const legacy = { ...node, title: '剧本分镜', meta: { duration: 5 } }
    expect(applyCanvasVideoSettings(legacy, { ...targetMeta, duration: 6 }, libtv, [libtv]).duration).toBe(5)
    expect(applyCanvasVideoSettings(node, { ...targetMeta, videoDurationFromTitle: false, duration: 6 }, libtv, [libtv]).duration).toBe(6)
  })

  it('uses the automatic canvas default on creation and renaming and retains manually supplied durations', () => {
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot({ nodes: [], edges: [], groups: [] })
    const newCanvasNode = store.addNode({ kind: 'video', title: node.title })
    expect(newCanvasNode.meta?.videoDurationFromTitle).toBe(true)
    const firstModel = buildNodeModelChangePatch({
      node: newCanvasNode, nodes: [newCanvasNode], edges: [], modelOptions: [libtv], value: libtv.value, vendor: libtv.vendor,
    })
    expect(firstModel.meta.duration).toBe(23)
    store.setGenerationDefaults({ video: { ...targetMeta, duration: 8 } })
    const timed = store.addNode({ kind: 'video', title: node.title })
    expect(timed.meta).toMatchObject({ duration: 23, videoDurationFromTitle: true })
    const untimed = store.addNode({ kind: 'video', title: '下一镜' })
    expect(untimed.meta).toMatchObject({ duration: 8, videoDurationFromTitle: true })
    store.updateNode(untimed.id, { title: '下一镜（12s）' }, { canvasTitleEdit: true })
    const read = () => useGenerationCanvasStore.getState().nodes.find(item => item.id === untimed.id)
    expect(read()?.meta).toMatchObject({ duration: 12, canvasTitleOverride: true })
    store.updateNode(untimed.id, { title: '下一镜' })
    expect(read()?.meta?.duration).toBe(12)
    store.updateNode(untimed.id, { meta: { ...read()?.meta, duration: 11, videoDurationFromTitle: false } })
    store.updateNode(untimed.id, { title: '下一镜（21s）' })
    expect(read()?.meta?.duration).toBe(11)
    store.setGenerationDefaults({ video: { ...targetMeta, duration: 8, videoDurationFromTitle: true } })
    const explicit = store.addNode({ kind: 'video', title: node.title, meta: { duration: 14 } })
    expect(explicit.meta).toMatchObject({ duration: 14, videoDurationFromTitle: false })
    store.setGenerationDefaults({ video: { ...targetMeta, duration: 10, videoDurationFromTitle: false } })
    expect(store.addNode({ kind: 'video', title: node.title }).meta).toMatchObject({ duration: 10, videoDurationFromTitle: false })
  })
})
