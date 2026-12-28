import { describe, expect, it } from 'vitest'
import { buildSixhomeSubmitForm, readSixhomeVideoOptions, SIXHOME_MODELS } from '../../../../electron/catalog/sixhomeContract'
import { taskTemplateParams } from '../../../../electron/catalog/taskParams'
import { getArchetypeById } from '../../../config/modelArchetypes'
import type { ModelOption } from '../../../config/models'
import { applyCanvasVideoSettings } from '../components/generationSettingsModel'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { buildNodeModelChange, buildNodeModelChangePatch, videoVariantChange } from './buildNodeModelChangePatch'
import { applyArchetypeVariantSwitch } from './controls/archetypeMeta'
import { videoAdjustmentMessage } from './videoAdjustmentMessage'

const sixhome: ModelOption[] = SIXHOME_MODELS.map(model => ({
  value: model.modelKey, modelKey: model.modelKey, vendor: 'sixhome', label: model.name, kind: 'video',
  meta: { archetypeId: 'sixhome-video' },
}))
const model = (key: string) => sixhome.find(option => option.value === key)!
const standard = model('seedance-2.0-standard')
const veo = model('veo-3.1')
const shot = (option: ModelOption, values: Record<string, unknown> = {}): GenerationCanvasNode => ({
  ...createGenerationNode({ id: 'clip', kind: 'video' }), prompt: 'Tracking shot',
  meta: { modelKey: option.value, modelVendor: option.vendor, ...values },
})
function change(node: GenerationCanvasNode, target: ModelOption, options = sixhome) {
  return buildNodeModelChange({ node, nodes: [node], edges: [], modelOptions: options, value: target.value, vendor: target.vendor })
}

describe('video settings when changing a model', () => {
  it('keeps supported choices and projects them through the request builder for every built-in 6Home pair', () => {
    for (const source of SIXHOME_MODELS) {
      const duration = source.durations.at(-1)!
      const resolution = source.qualities.at(-1)!
      const aspect = source.aspectRatios.includes('9:16') ? '9:16' : source.aspectRatios[0]
      const node = shot(model(source.modelKey), { duration, resolution, aspect_ratio: aspect, aspect_ratio_user_set: true })
      for (const target of SIXHOME_MODELS) {
        if (source.modelKey === target.modelKey) continue
        const { meta, adjustments } = change(node, model(target.modelKey))
        const seconds = target.durations.reduce((a, b) => Math.abs(a - duration) <= Math.abs(b - duration) ? a : b)
        expect(meta.duration).toBe(seconds)
        expect(target.qualities).toContain(meta.resolution)
        if (target.qualities.includes(resolution)) expect(meta.resolution).toBe(resolution)
        if (target.aspectRatios.includes(aspect)) expect(meta.aspect_ratio).toBe(aspect)
        expect(adjustments.some(item => item.field === 'duration')).toBe(seconds !== duration)
        const { request } = buildCatalogTaskRequest({ ...node, meta })
        const form = buildSixhomeSubmitForm({
          ...readSixhomeVideoOptions(taskTemplateParams(request)), prompt: node.prompt || '', modelKey: target.modelKey,
          referenceFileIds: [], audioFileIds: [],
        })
        expect(form).toMatchObject({ duration: String(seconds), quality: meta.resolution, aspectRatio: meta.aspect_ratio })
        expect(request.extras).not.toHaveProperty('adjustments')
      }
    }
  })

  it('chooses the nearest orientation and restores the requested ratio on a compatible model', () => {
    const node = shot(standard, { aspect_ratio_user_set: true, aspect_ratio: '3:4', duration: 10, resolution: '1080p' })
    const first = change(node, veo)
    expect(first.meta).toMatchObject({ aspect_ratio: '9:16', pendingAspectRatio: '3:4', duration: 8, resolution: '1080p' })
    expect(first.adjustments).toEqual([
      { field: 'duration', from: '10', to: '8' }, { field: 'aspect', from: '3:4', to: '9:16' },
    ])
    const back = change({ ...node, meta: first.meta }, standard)
    expect(back.meta).toMatchObject({ aspect_ratio: '3:4', aspect_ratio_user_set: true, duration: 8 })
    expect(back.meta.pendingAspectRatio).toBeUndefined()
    expect(back.adjustments).toEqual([])
    expect(node.meta?.duration).toBe(10)
  })

  it('uses target field names, normalizes catalog aliases and does not copy notification state into patches', () => {
    const target: ModelOption = { vendor: 'legacy', value: 'legacy-video', modelKey: 'legacy-video', label: 'Legacy',
      meta: { ratios: ['16:9', '9:16'], durs: [{ key: 4 }, { key: 8 }], resolutions: ['480P', '1080P'] } }
    const node = shot(standard, { duration: 8, resolution: '1080p', aspect_ratio: '9:16', aspect_ratio_user_set: true })
    const input = { node, nodes: [node], edges: [], modelOptions: [standard, target], value: target.value, vendor: target.vendor }
    const patch = buildNodeModelChangePatch(input)
    expect(Object.keys(patch)).toEqual(['meta'])
    expect(patch.meta).toMatchObject({ durationSeconds: 8, videoDuration: 8, resolution: '1080P', videoResolution: '1080P', videoSize: '9:16' })
    expect(patch.meta.duration).toBeUndefined()
    const back = change({ ...node, meta: patch.meta }, standard, input.modelOptions)
    expect(back.meta).toMatchObject({ duration: 8, resolution: '1080p', aspect_ratio: '9:16' })
    expect(back.meta.videoDuration).toBeUndefined()
    expect(back.adjustments).toEqual([])
  })

  it('respects number bounds and step for both individual and canvas-wide changes', () => {
    const target: ModelOption = { vendor: 'custom', value: 'numeric-model', modelKey: 'numeric-model', label: 'Numeric', meta: {
      parameterControls: [{ key: 'seconds', label: 'Duration', type: 'number', min: 2, max: 10, step: 2, defaultValue: 4, options: [] }],
    } }
    for (const [value, result] of [[7, 8], [14, 10], [6, 6]]) {
      const node = shot(standard, { duration: value })
      const next = change(node, target, [standard, target])
      expect(next.meta.seconds).toBe(result)
      expect(next.meta.duration).toBeUndefined()
      expect(applyCanvasVideoSettings(node, next.meta, target, [standard, target])).toMatchObject({ seconds: result })
    }
  })

  it('recovers values when the source is offline and removes obsolete aliases even on a fixed target', () => {
    const old = shot({ value: 'disconnected', vendor: 'removed', label: 'Old' }, {
      videoDuration: 8, native_resolution: '1080p', aspect_ratio: '1080:1920', aspect_ratio_user_set: true,
    })
    const changed = change(old, veo)
    expect(changed.meta).toMatchObject({ duration: 8, resolution: '1080p', aspect_ratio: '9:16' })
    expect(changed.adjustments).toEqual([])
    const fixed: ModelOption = { value: 'fixed-video', modelKey: 'fixed-video', vendor: 'custom', label: 'Fixed' }
    const result = change(old, fixed, [fixed])
    for (const key of ['videoDuration', 'native_resolution', 'duration', 'resolution']) expect(result.meta).not.toHaveProperty(key)
    expect(result.adjustments.map(item => item.field)).toEqual(['duration', 'resolution', 'aspect'])
  })

  it('keeps automatic title timing separate from manually edited clips', () => {
    const titled = { ...shot(standard, { duration: 6, videoDurationFromTitle: true }), title: 'Scene 2 · 10s' }
    const capped = change(titled, veo)
    expect(capped.meta.duration).toBe(8)
    expect(change({ ...titled, meta: capped.meta }, standard).meta.duration).toBe(10)
    const manual = { ...titled, meta: { ...titled.meta, videoDurationFromTitle: false } }
    expect(change(manual, veo).meta.duration).toBe(6)
  })

  it('preserves compatible settings on a variant and announces only the changed tier', () => {
    const option: ModelOption = { value: 'seedance-2-apimart', modelKey: 'seedance-2-apimart', vendor: 'apimart',
      label: 'Seedance', meta: { archetypeId: 'seedance-2-apimart' } }
    const archetype = getArchetypeById('seedance-2-apimart')!
    const node = shot(option, { archetype: { id: archetype.id, modeId: 't2v', variantId: 'standard' },
      resolution: '4k', duration: 8, size: '21:9', aspect_ratio_user_set: true })
    const next = applyArchetypeVariantSwitch(node.meta!, archetype, 'fast')
    const changed = videoVariantChange(node, next, option, '16:9')
    expect(changed.meta).toMatchObject({ size: '21:9', resolution: '720p', duration: 8, archetype: { variantId: 'fast' } })
    expect(changed.adjustments.map(item => item.field)).toEqual(['resolution'])
  })

  it('uses a separate fallback per node and one summary for only the adjusted nodes', () => {
    const changes = [8, 12, 15].map(duration => change(shot(standard, { duration, resolution: '1080p' }), veo))
    expect(changes.map(item => item.meta.duration)).toEqual([8, 8, 8])
    expect(changes[0].adjustments).toEqual([])
    expect(videoAdjustmentMessage(changes.map(item => item.adjustments))).toContain('2')
    expect(videoAdjustmentMessage([[]])).toBe('')
  })
})
