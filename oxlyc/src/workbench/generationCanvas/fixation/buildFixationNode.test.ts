import { beforeEach, describe, expect, it } from 'vitest'
import { applyFixationMakeup, applySceneTurnaround, buildFixationNodeSpec, buildSceneTurnaroundNodeSpec } from './buildFixationNode'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { DEFAULT_CHARACTER_TURNAROUND_PROMPT, resetCharacterTurnaroundPrompt, writeCharacterTurnaroundPrompt } from './characterTurnaroundPromptPreference'
import { resetSceneTurnaroundPrompt } from './sceneTurnaroundPromptPreference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { buildAutomaticComposerModelPatch, needsAutomaticComposerModel } from '../nodes/composerModelSelection'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { applyCharacterTurnaroundDefaults } from './characterTurnaroundSettings'
import type { ModelOption } from '../../../config/models'

function node(patch: Partial<GenerationCanvasNode>): GenerationCanvasNode {
  return { id: 'src', kind: 'image', title: '阿狸', position: { x: 0, y: 0 }, ...patch }
}

describe('buildFixationNodeSpec', () => {
  beforeEach(() => {
    resetCharacterTurnaroundPrompt()
    resetSceneTurnaroundPrompt()
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
  })

  it('源节点无图 → null', () => {
    expect(buildFixationNodeSpec(node({}))).toBeNull()
  })

  it('源节点有模型 → 照搬源模型 meta（含供应商）', () => {
    const spec = buildFixationNodeSpec(node({
      result: { type: 'image', url: 'https://x/a.png' },
      meta: { modelKey: 'seedream', modelVendor: 'apimart', vendor: 'apimart', modelLabel: 'Seedream', aspect_ratio: '16:9' },
    }))
    expect(spec?.meta.modelKey).toBe('seedream')
    expect(spec?.meta.vendor).toBe('apimart')
    expect(spec?.meta.aspect_ratio).toBe('9:16')
  })

  it('新节点使用设置中保存的人物三视图提示词', () => {
    writeCharacterTurnaroundPrompt('我的人物三视图预设')
    const spec = buildFixationNodeSpec(node({ result: { type: 'image', url: 'https://x/person.png' } }))
    expect(spec?.prompt).toBe('我的人物三视图预设')
    expect(spec?.meta.referenceImageUrls).toBeUndefined()
  })

  it('场景三视图节点使用独立的场景预设和标题', () => {
    const spec = buildSceneTurnaroundNodeSpec(node({
      title: '湖边栈道',
      categoryId: 'scene',
      result: { type: 'image', url: 'https://x/scene.png' },
    }))
    expect(spec?.title).toContain('湖边栈道')
    expect(spec?.title).toContain('场景三视图')
    expect(spec?.prompt).toContain('上方 50% · 广角平视图')
    expect(spec?.meta.aspect_ratio).toBeUndefined()
  })

  it('源节点无模型（上传图）→ 不写入未接入的固定模型，留给画布默认模型选择', () => {
    const spec = buildFixationNodeSpec(node({ result: { type: 'image', url: 'https://x/up.png' } }))
    expect(spec).not.toBeNull()
    expect(spec?.meta.vendor).toBeUndefined()
    expect(spec?.meta.modelVendor).toBeUndefined()
    expect(spec?.meta.imageModelVendor).toBeUndefined()
    expect(spec?.meta.modelKey).toBeUndefined()
    expect(spec?.meta.archetype).toBeUndefined()
  })

  it.each([applySceneTurnaround, applyFixationMakeup])('上传图创建三视图继承画布默认模型，参考边自动启用改图模式', (apply) => {
    const store = useGenerationCanvasStore.getState()
    const source = store.addNode({ kind: 'asset', categoryId: 'scene', title: '上传场景' })
    store.addNodeResult(source.id, { type: 'image', url: 'https://x/upload.png' })
    store.setGenerationDefaults({ image: {
      modelKey: 'seedream-4.5', modelVendor: 'apimart', vendor: 'apimart', modelLabel: 'Seedream 4.5',
      aspect_ratio: '16:9', generationVariantCount: 2,
    } })
    apply(useGenerationCanvasStore.getState().nodes.find(item => item.id === source.id)!)
    const state = useGenerationCanvasStore.getState()
    const target = state.nodes.find(item => item.id !== source.id)!
    expect(target.meta?.modelKey).toBe('seedream-4.5')
    expect(target.meta?.modelVendor).toBe('apimart')
    expect(target.meta?.generationVariantCount).toBe(2)
    expect(target.meta?.aspect_ratio).toBe(apply === applyFixationMakeup ? '9:16' : '16:9')
    expect(target.meta?.archetype).toEqual(expect.objectContaining({ modeId: 'i2i' }))
    expect(resolveGenerationReferences(target, state).referenceImages).toEqual(['https://x/upload.png'])
    expect(target.result).toBeUndefined()
  })

  it('复用原图模型时保留原生能力档案，但不复制旧参考图', () => {
    const nativeMedia = { provider: 'antigravity-agent', params: [] }
    const spec = buildSceneTurnaroundNodeSpec(node({
      result: { type: 'image', url: 'https://x/scene.png' },
      meta: { modelKey: 'antigravity-native-image/default', modelVendor: 'antigravity-native-image',
        nativeMedia, referenceImageUrls: ['https://x/old-reference.png'] },
    }))!
    expect(spec.meta.nativeMedia).toEqual(nativeMedia)
    expect(spec.meta.referenceImageUrls).toBeUndefined()
  })

  it('点击人物三视图后，以正式参考边连接原图与新节点', () => {
    const createdSource = useGenerationCanvasStore.getState().addNode({
      kind: 'image',
      title: '人物',
    })
    useGenerationCanvasStore.getState().addNodeResult(createdSource.id, {
      type: 'image',
      url: 'https://x/person.png',
    })
    const source = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === createdSource.id)!

    applyFixationMakeup(source)

    const state = useGenerationCanvasStore.getState()
    const target = state.nodes.find((candidate) => candidate.id !== source.id)
    expect(target).toBeDefined()
    expect(target?.prompt).toBe(DEFAULT_CHARACTER_TURNAROUND_PROMPT)
    expect(target?.meta?.aspect_ratio).toBe('9:16')
    expect(target?.meta?.aspect_ratio_user_set).toBe(true)
    expect(target?.result).toBeUndefined()
    expect(state.selectedNodeIds).toEqual([target?.id])
    const size = resolveNodeVisualSize(target!)
    expect(size.width / size.height).toBeCloseTo(9 / 16, 2)
    expect(state.edges).toContainEqual(expect.objectContaining({
      source: source.id,
      target: target?.id,
      mode: 'reference',
    }))
    expect(target?.references).toEqual([])
    expect(target?.meta?.referenceImageUrls).toBeUndefined()
    expect(resolveGenerationReferences(target!, state).referenceImages).toEqual(['https://x/person.png'])
  })

  it('点击场景三视图后，以正式参考边连接场景原图与新节点', () => {
    const createdSource = useGenerationCanvasStore.getState().addNode({
      kind: 'scene',
      title: '审讯室',
      categoryId: 'scene',
    })
    useGenerationCanvasStore.getState().addNodeResult(createdSource.id, {
      type: 'image',
      url: 'https://x/scene.png',
    })
    const source = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === createdSource.id)!

    applySceneTurnaround(source)

    const state = useGenerationCanvasStore.getState()
    const target = state.nodes.find((candidate) => candidate.id !== source.id)
    expect(target?.title).toContain('场景三视图')
    expect(target?.categoryId).toBe('scene')
    expect(state.edges).toContainEqual(expect.objectContaining({
      source: source.id,
      target: target?.id,
      mode: 'reference',
    }))
    expect(resolveGenerationReferences(target!, state).referenceImages).toEqual(['https://x/scene.png'])
  })

  it.each([true, false])('人物三视图把继承或稍后选中的模型参数传入改图请求 (inherited=%s)', inherited => {
    const option = { value: 'lib-image-2.5-s', modelKey: 'lib-image-2.5-s', vendor: 'libtv-live', label: 'Lib Image' }
    const original = node({ meta: inherited ? { modelKey: option.value, vendor: option.vendor, ratio: '16:9', quality: 'low' } : {},
      result: { type: 'image', url: 'https://x/person.png' } })
    const spec = buildFixationNodeSpec(original)!
    const target = node({ id: 'sheet', ...spec, meta: { ...spec.meta, generationVariantCount: 2 } })
    const edges = [{ id: 'ref', source: original.id, target: target.id, mode: 'reference' as const }]
    const state = useGenerationCanvasStore.getState()
    state.restoreSnapshot({ nodes: [original, target], edges, groups: [], selectedNodeIds: [] })
    const current = useGenerationCanvasStore.getState()
    const patch = buildAutomaticComposerModelPatch(current.nodes[1], option, [option], current.nodes, current.edges)
    state.updateNode(target.id, patch)
    const saved = useGenerationCanvasStore.getState().nodes[1]
    const references = resolveGenerationReferences(saved, useGenerationCanvasStore.getState())
    const { request } = buildCatalogTaskRequest(saved, { references })
    expect(request.kind).toBe('image_edit')
    expect(request.extras).toMatchObject({ aspect_ratio: '9:16', ratio: '9:16', quality: 'high', resolution: '4K', generationVariantCount: 2 })
    expect(saved.meta).not.toHaveProperty('pendingCharacterTurnaroundDefaults')
    const manual = { ...saved.meta, ratio: '1:1', aspect_ratio: '1:1', quality: 'low', resolution: '1K' }
    expect(needsAutomaticComposerModel(manual)).toBe(false)
    expect(applyCharacterTurnaroundDefaults(manual, option)).toBe(manual)
  })

  it.each([
    ['seedream-5', 'libtv-live', { ratio: '9:16', quality: '3K' }],
    ['qwen-image-3', 'libtv-live', { ratio: '9:16', quality: 'pro', resolution: '2K' }],
    ['agnes-image-2.1-flash', 'agnes', { size: '720x1280' }],
  ] as const)('按 %s 参考图模式支持的真实选项匹配竖图和最高分辨率', (modelKey, vendor, expected) => {
    const option = { modelKey, value: modelKey, vendor, label: modelKey }
    const meta = applyCharacterTurnaroundDefaults({ pendingCharacterTurnaroundDefaults: true }, option)
    expect(meta).toMatchObject({ ...expected, aspect_ratio: '9:16' })
  })

  it('按协议控件的实际键和选项编码填写，缺少模型时保留待应用设置', () => {
    const control = (key: string, values: string[]) => ({
      key, label: key, type: 'select', options: values.map(value => ({ value, label: value })) })
    const option: ModelOption = { value: 'custom-image', label: '自定义', meta: { parameterControls: [
      control('codex_prompt_aspect_ratio', ['16:9', '9:16']),
      control('codex_prompt_resolution', ['2K', '4K', '1K']),
      control('native_quality', ['medium', 'high']),
      control('count', ['1', '8']),
    ] } }
    const meta = { pendingCharacterTurnaroundDefaults: true, count: 1 }
    expect(applyCharacterTurnaroundDefaults(meta, null)).toBe(meta)
    expect(applyCharacterTurnaroundDefaults(meta, option)).toMatchObject({
      codex_prompt_aspect_ratio: '9:16', codex_prompt_resolution: '4K', native_quality: 'high', count: 1,
    })
  })
})
