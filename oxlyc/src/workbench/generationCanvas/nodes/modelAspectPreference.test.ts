import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { generationControlPatch, extractGenerationSettings } from '../components/generationSettingsModel'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { readNodeAspectRatio } from './aspectRatio'
import { buildBatchModelAspectPatch } from './buildBatchModelAspectPatch'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { buildAutomaticComposerModelPatch } from './composerModelSelection'
import { resolveRenderedControls } from './nodeModelArchetype'

function model(key: string, values: string[]): ModelOption {
  return { value: key, modelKey: key, vendor: 'test', label: key, meta: { parameterControls: [
    { key, type: 'select', label: '规格', defaultValue: values[0], options: values.map(value => ({ value, label: value })) },
  ] } }
}
const landscape = model('aspect_ratio', ['16:9', '9:16', '21:9', 'auto'])
const tablet = model('ratio', ['1:1', '16:9', '9:16', 'adaptive'])
const native = model('native_aspect_ratio', ['auto', '16:9', '9:16'])
const buckets = model('image_size', ['square', 'portrait_16_9'])
const resolution = model('size', ['2K', '4K'])
const codex: ModelOption = { value: 'codex-imagegen', modelKey: 'codex-imagegen', vendor: 'codex-local', label: 'Codex' }
const models = [landscape, tablet, native, buckets, resolution, codex]

function change(node: GenerationCanvasNode, target: ModelOption) {
  const patch = buildNodeModelChangePatch({
    node, nodes: [node], edges: [], modelOptions: models.includes(target) ? models : [...models, target],
    value: target.value, vendor: target.vendor,
  })
  return { ...node, ...patch }
}

function select(node: GenerationCanvasNode, option: ModelOption, value: string) {
  const current = change(node, option)
  const [control] = resolveRenderedControls(option, current.meta, node.kind === 'image', node.kind === 'video')
  return { ...current, meta: { ...current.meta, ...generationControlPatch(control, value) } }
}

describe('explicit node aspect preferences', () => {
  const image = { ...createGenerationNode({ id: 'img', kind: 'image' }), prompt: '人像' }

  it('maps the picked aspect to the new model’s wire format without changing other preferences', () => {
    const picked = select(image, landscape, '9:16')
    const portrait = change(picked, buckets)
    expect(portrait.meta).toMatchObject({ image_size: 'portrait_16_9', aspect_ratio: '9:16', aspect_ratio_user_set: true })
    const ratio = change(portrait, tablet)
    expect(ratio.meta).toMatchObject({ ratio: '9:16', aspect_ratio: '9:16' })
    expect(ratio.meta.image_size).toBeUndefined()
    expect(change(ratio, native).meta.native_aspect_ratio).toBe('9:16')
    expect(readNodeAspectRatio(ratio)).toBe(9 / 16)
    expect(picked.meta.modelKey).toBe(landscape.value)
  })

  it('keeps an explicit video choice over the automatic landscape default, but still infers unpicked ratios', () => {
    const video = createGenerationNode({ id: 'video', kind: 'video' })
    expect(change(video, tablet).meta.ratio).toBe('16:9')
    expect(change(select(video, native, '9:16'), tablet).meta.ratio).toBe('9:16')
    expect(change(select(video, landscape, 'auto'), tablet).meta.ratio).toBe('adaptive')
    expect(change(video, native).meta.native_aspect_ratio).toBe('auto')
  })

  it('uses the actual Codex control and recognises choices stored by previous releases', () => {
    expect(change(select(image, native, '9:16'), codex).meta.codex_prompt_aspect_ratio).toBe('9:16')
    const previous = { ...image, meta: { modelKey: codex.value, modelVendor: codex.vendor, codex_prompt_aspect_ratio: '9:16' } }
    const next = change(previous, tablet)
    expect(next.meta).toMatchObject({ ratio: '9:16', aspect_ratio_user_set: true })
    expect(next.meta.codex_prompt_aspect_ratio).toBeUndefined()
    expect(change({ ...previous, meta: { ...previous.meta, codex_prompt_aspect_ratio: '' } }, tablet).meta.ratio).toBe('16:9')
  })

  it('uses the current model default when unsupported and restores the choice after a reload', () => {
    const picked = select(image, landscape, '21:9')
    const fallback = change(picked, tablet)
    expect(fallback.meta).toMatchObject({ pendingAspectRatio: '21:9', ratio: '16:9' })
    expect(fallback.meta.aspect_ratio).toBeUndefined()
    const saved = JSON.parse(JSON.stringify(fallback))
    const restored = change(saved, landscape)
    expect(restored.meta).toMatchObject({ aspect_ratio: '21:9', aspect_ratio_user_set: true })
    expect(restored.meta.pendingAspectRatio).toBeUndefined()
    const settings = extractGenerationSettings(fallback, tablet)
    expect(change({ ...fallback, meta: settings }, landscape).meta.aspect_ratio).toBe('21:9')
  })

  it('lets a new explicit selection, auto or a batch action replace any pending ratio', () => {
    const picked = select(image, landscape, '21:9')
    expect(change(select(picked, tablet, '9:16'), landscape).meta.aspect_ratio).toBe('9:16')
    expect(change(select(picked, tablet, 'adaptive'), landscape).meta.aspect_ratio).toBe('auto')
    const batch = buildBatchModelAspectPatch({ node: picked, nodes: [picked], edges: [], modelOptions: models,
      value: tablet.value, vendor: tablet.vendor }, '1:1')
    expect(batch?.patch.meta?.pendingAspectRatio).toBeUndefined()
    expect(batch?.patch.meta?.ratio).toBe('1:1')
  })

  it('does not treat resolution as a ratio or forget an incompatible preference during resolution changes', () => {
    const untimed = select(image, resolution, '4K')
    expect(untimed.meta.aspect_ratio_user_set).toBeUndefined()
    expect(untimed.meta.aspect_ratio).toBeUndefined()
    const changed = select(select(image, landscape, '9:16'), resolution, '4K')
    expect(changed.meta).toMatchObject({ size: '4K', pendingAspectRatio: '9:16' })
    expect(readNodeAspectRatio(changed)).toBeNull()
    expect(change(changed, tablet).meta.ratio).toBe('9:16')
  })

  it('keeps resolution defaults separate from an unsupported ratio on the same model', () => {
    const option: ModelOption = { value: 'mixed', modelKey: 'mixed', vendor: 'test', label: 'Mixed',
      meta: { parameterControls: [
        { key: 'ratio', label: '比例', type: 'select', defaultValue: '1:1', options: [{ value: '1:1', label: '1:1' }] },
        { key: 'size', label: '分辨率', type: 'select', defaultValue: '2K', options: [{ value: '2K', label: '2K' }] },
      ] } }
    expect(change(select(image, landscape, '9:16'), option).meta)
      .toMatchObject({ ratio: '1:1', size: '2K', pendingAspectRatio: '9:16' })
  })

  it('honours an explicitly chosen ratio on a node without a catalog entry, including automatic model selection', () => {
    const draft = { ...image, meta: { aspect_ratio_user_set: true, aspect_ratio: '9：16' } }
    expect(buildAutomaticComposerModelPatch(draft, tablet, models, [draft], []).meta.ratio).toBe('9:16')
    const unsupported = buildAutomaticComposerModelPatch(draft, resolution, models, [draft], [])
    expect(unsupported.meta.aspect_ratio).toBeUndefined()
    expect(unsupported.meta).toMatchObject({ size: '2K', pendingAspectRatio: '9：16' })
  })

  it('never submits an unsupported or pending ratio as a model parameter', () => {
    const option: ModelOption = { value: 'z-image', label: 'Z Image Turbo', vendor: 'libtv', modelKey: 'z-image',
      meta: { archetypeId: 'libtv-z-image' } }
    const node = change(select(image, landscape, '21:9'), option)
    expect(node.meta.pendingAspectRatio).toBe('21:9')
    const { request } = buildCatalogTaskRequest(node)
    expect(request.extras).not.toHaveProperty('pendingAspectRatio')
    expect(request.extras?.ratio).not.toBe('21:9')
    expect(request.extras?.aspect_ratio).not.toBe('21:9')
  })
})
