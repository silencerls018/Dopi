import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildAutomaticComposerModelPatch, resolveComposerModelOption } from './composerModelSelection'

const available: ModelOption[] = [
  { value: 'gpt-image-2', modelKey: 'gpt-image-2', label: 'GPT Image 2', vendor: 'apimart' },
  { value: 'codex-imagegen', modelKey: 'codex-imagegen', label: 'Codex 生图', vendor: 'codex-local', meta: { canonicalModelId: 'favorite-image' } },
]
const legacy: GenerationCanvasNode = {
  id: 'target', kind: 'image', position: { x: 400, y: 0 }, prompt: '三视图提示词',
  meta: { modelKey: 'gpt-image-2-image-to-image', modelLabel: 'GPT Image 2 · 图生图',
    archetype: { id: 'gpt-image-2', modeId: 'i2i' }, aspect_ratio: '9:16', aspect_ratio_user_set: true },
}

describe('composer model selection', () => {
  it.each([legacy, { ...legacy, meta: {} }])('新节点及旧三视图占位模型都优先选可用收藏', node => {
    expect(resolveComposerModelOption(node, available, ['favorite-image'])).toBe(available[1])
  })
  it('无可用收藏时选择可用模型，无模型时返回空选择', () => {
    expect(resolveComposerModelOption(legacy, available, ['not-connected'])).toBe(available[0])
    expect(resolveComposerModelOption(legacy, [], ['favorite-image'])).toBeNull()
  })
  it('已选中的可用模型不被收藏覆盖，不可用的显式模型不伪装为可用', () => {
    const node = { ...legacy, meta: { modelKey: 'gpt-image-2', modelVendor: 'apimart' } }
    expect(resolveComposerModelOption(node, available, ['favorite-image'])).toBe(available[0])
    expect(resolveComposerModelOption(node, [], ['favorite-image'])).toBeNull()
  })
  it('替换旧占位模型保留提示词、竖图比例、正式参考边，并切到新模型改图模式', () => {
    const source: GenerationCanvasNode = { id: 'source', kind: 'asset', position: { x: 0, y: 0 },
      result: { type: 'image', url: 'https://example.test/scene.png' } }
    const nodes = [source, legacy]
    const edges = [{ id: 'reference', source: source.id, target: legacy.id, mode: 'reference' as const }]
    const patch = buildAutomaticComposerModelPatch(legacy, available[1], available, nodes, edges)
    const target = { ...legacy, ...patch }
    expect(target.meta).toMatchObject({ modelKey: 'codex-imagegen', modelVendor: 'codex-local',
      archetype: { id: 'codex-imagegen', modeId: 'i2i' }, aspect_ratio: '9:16', aspect_ratio_user_set: true })
    expect(target.prompt).toBe(legacy.prompt)
    expect(resolveGenerationReferences(target, { nodes: [source, target], edges }).referenceImages).toEqual([source.result!.url])
  })
})
