import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { MODEL_ARCHETYPES } from '../../../config/modelArchetypes'
import { applyArchetypeVariantSwitch, archetypeModeParams } from '../nodes/controls/archetypeMeta'
import { buildDynamicControls, modelAspectRatioPatch } from '../nodes/controls/parameterControlModel'
import { applyGenerationChoice } from '../nodes/nodeGenerationMemory'
import { parameterGroup } from '../nodes/groupedParameterModel'
import { referenceAspectPatch } from '../../dramaAssets/referenceAspect'
import { IMAGE_PORTRAIT_RATIOS, REQUESTED_IMAGE_RATIOS } from '../../../../electron/shared/imagePortraitRatios'
import { generationControlPatch, extractGenerationSettings } from '../components/generationSettingsModel'
import { createGenerationNode } from '../model/graphOps'
import { buildBatchModelAspectPatch } from '../nodes/buildBatchModelAspectPatch'
import { buildNodeModelChangePatch } from '../nodes/buildNodeModelChangePatch'
import { resolveRenderedControls } from '../nodes/nodeModelArchetype'
import { buildCatalogTaskRequest } from './catalogTaskActions'

const image = { ...createGenerationNode({ kind: 'image', id: 'target' }), prompt: '一只小鸟' }
const libtv = (ratios: string[]): ModelOption => ({
  value: 'lib-image-2.6-a', modelKey: 'lib-image-2.6-a', label: 'Lib Image 2.6 Fast', vendor: 'libtv-live',
  meta: { libtvSchema: {
    modelKey: 'lib-image-2.6-a', modality: 'image',
    properties: {
      modeType: { items: { image2image: [0, 14] } },
      ratio: { enum: ratios, default: '16:9' },
      resolution: { enum: ['1K', '2K'], lockedWhen: { ratio: 'auto' } },
      frame_size: { enum: ['512x512'], activeWhen: { output_format: 'gif' } },
    },
    config: { generateTypes: { text: 92 }, settings: ['ratio', 'resolution', 'frame_size'] },
  } },
})

describe('image size formats', () => {
  it.each(REQUESTED_IMAGE_RATIOS)('keeps RunningHub Seedream 4.5 resolution-only until %s is explicitly chosen', ratio => {
    const option = { modelKey: 'seedream-v4.5', value: 'seedream-v4.5', label: 'Seedream', vendor: 'runninghub' }
    const select = { ...input, modelOptions: [option], value: option.value, vendor: option.vendor }
    const { meta } = buildNodeModelChangePatch(select)
    const controls = resolveRenderedControls(option, meta, true, false)
    expect(controls.map(c => c.key)).toEqual(['aspect_ratio', 'resolution'])
    expect(controls[0]).toMatchObject({ optional: true })
    expect(meta.aspect_ratio).toBeFalsy()
    expect(referenceAspectPatch(controls, 1, meta)).toEqual({})
    expect(referenceAspectPatch(controls, 9 / 16, meta)).toEqual({})
    const picked = buildBatchModelAspectPatch(select, ratio)!.patch
    expect(controls[1].defaultValue).toBe('2k')
    const selected = { ...picked.meta, ...generationControlPatch(controls[1], '4k') }
    const { request } = buildCatalogTaskRequest({ ...image, ...picked, meta: selected })
    expect(request.extras).toMatchObject({ aspect_ratio: ratio, resolution: '4k' })
    expect(request.prompt).toBe(image.prompt)
    const restored = { ...picked.meta, ...generationControlPatch(controls[0], '') }
    expect(buildCatalogTaskRequest({ ...image, meta: restored }).request.extras?.aspect_ratio).toBeFalsy()
  })

  it('leaves ModelScope edits at the source size unless a portrait is requested', () => {
    const modelKey = 'Qwen/Qwen-Image-Edit-2511'
    const option = { modelKey, value: modelKey, label: 'Qwen', vendor: 'modelscope' }
    const [control] = resolveRenderedControls(option, {}, true, false)
    expect(control).toMatchObject({ key: 'aspect_ratio', optional: true })
    expect(values(option)).toEqual(['1:2', '9:21'])
    expect(referenceAspectPatch([control], 9 / 16, {})).toEqual({})
    expect(generationControlPatch(control, '1:2').aspect_ratio).toEqual('1:2')
  })

  it('uses the same ratio picker on synced RunningHub Seedream endpoints without conflicting dimension fields', () => {
    const control = (key: string) => ({ key, label: key, type: 'number', defaultValue: 2048, options: [] })
    const modelKey = 'synced-seedream'
    const option = { modelKey, value: modelKey, label: 'Seedream', vendor: 'runninghub',
      meta: { runninghubSchema: { version: 1, modelKey, endpoints: [{
        endpoint: 'seedream-v4.5/text-to-image', kind: 'image', create: {},
        mode: { id: 'text', slots: [], params: [control('width'), control('height')], transportTaskKind: 'text_to_image' },
      }] } } }
    const fields = (ratio: string) => resolveRenderedControls(option, { aspect_ratio: ratio }, true, false).map(c => c.key)
    expect(fields('')).toEqual(['aspect_ratio', 'width', 'height'])
    expect(fields('1:2')).toEqual(['aspect_ratio'])
  })

  it.each([
    ['modelscope', 'Tongyi-MAI/Z-Image-Turbo', '720x1440', '672x1568', '720x1280'],
    ['agnes', 'agnes-image-2.0-flash', '720x1440', '672x1568', '720x1280'],
    ['volcengine', 'volcengine-seedream', '1456x2912', '1344x3136', '1440x2560'],
    ['runninghub', 'rh-qwen-image-2.0', '720*1440', '672*1568', '720*1280'],
  ])('preserves the %s size encoding and restores existing sizes', (vendor, key, half, tall, original) => {
    const option = { modelKey: key, value: key, vendor, label: key, meta: { archetypeId: key } }
    const select = { ...input, modelOptions: [option], value: key, vendor }
    const { meta } = buildNodeModelChangePatch(select)
    const controls = resolveRenderedControls(option, meta, true, false)
    const size = controls.find(control => control.key === 'size')!
    expect(parameterGroup(size)).toBe('ratio')
    for (const [ratio, pixels] of [['1:2', half], ['9:21', tall], ['9:16', original]]) {
      const { patch } = buildBatchModelAspectPatch(select, ratio)!
      expect(patch.meta).toMatchObject({ size: pixels, aspect_ratio: ratio })
      const saved = { ...image, ...patch }
      expect(buildCatalogTaskRequest(saved).request).toMatchObject({ prompt: image.prompt, extras: { size: pixels } })
      expect(generationControlPatch(size, pixels)).toMatchObject({ size: pixels, aspect_ratio: ratio })
    }
    const pendingGenerationChoice = { modelKey: key, vendor, resolution: original }
    expect(applyGenerationChoice('image', { pendingGenerationChoice }, meta, option)).toMatchObject({ size: original })
  })

  it('keeps the provider field and does not infer extra automatic presets on a custom ratio selector', () => {
    const option = { value: 'custom', label: 'custom', meta: { parameterControls: [
      { key: 'output_shape', label: '画幅', type: 'select', options: ['auto', '16:9', '9:16'].map(value => ({ value, label: value })) },
    ] } }
    expect(values(option)).toEqual(['auto', '16:9', '9:16', '1:2', '9:21'])
    const [control] = resolveRenderedControls(option, {}, true, false)
    expect(parameterGroup(control)).toBe('ratio')
    expect(generationControlPatch(control, '9:21')).toMatchObject({ output_shape: '9:21', aspect_ratio: '9:21' })
  })

  it('keeps editable image fields editable and can clear a requested ratio', () => {
    const option = { value: 'editable', label: 'editable', meta: { parameterControls: [
      { key: 'aspectRatio', label: '比例', type: 'text', defaultValue: '16:9', optional: true },
    ] } }
    const [control] = resolveRenderedControls(option, {}, true, false)
    expect(control).toMatchObject({ type: 'select', allowCustom: true, defaultValue: '16:9' })
    expect(values(option)).toEqual(['16:9', '1:2', '9:21'])
    expect(generationControlPatch(control, '5:7')).toMatchObject({ aspectRatio: '5:7', aspect_ratio: '5:7' })
    expect(generationControlPatch(control, '')).toMatchObject({ aspectRatio: '', aspect_ratio: null })
  })

  it('uses the same extended ratio list during an image variant switch', () => {
    const base = MODEL_ARCHETYPES.find(item => item.id === 'seedream')!
    const model = { ...base, variants: [{ id: 'new', label: 'New', modelKey: 'new', identifierPatterns: ['new'] }] }
    const meta = applyArchetypeVariantSwitch({ aspect_ratio: '9:21', quality: 'unsupported' }, model, 'new')
    expect(meta.aspect_ratio).toBe('9:21')
    expect(meta.quality).not.toBe('unsupported')
  })

  it('offers both portrait presets in every built-in image mode with a 16:9 choice', () => {
    for (const model of MODEL_ARCHETYPES.filter(item => item.kind === 'image')) {
      for (const mode of model.modes) {
        const params = archetypeModeParams(mode)
        if (!params.some(p => p.options.some(o => o.value === '16:9' || o.label === '16:9'))) continue
        const controls = buildDynamicControls({ parameterControls: params, isImageLike: true, isVideoLike: false,
          imageCatalogConfig: null, videoCatalogConfig: null })
        for (const ratio of REQUESTED_IMAGE_RATIOS) {
          expect(modelAspectRatioPatch(controls, ratio), model.id + '/' + mode.id).not.toEqual({})
        }
      }
    }
  })
})

const active = libtv(['auto', '16:9', '1:2', '9:21'])
const input = { node: image, nodes: [image], edges: [], modelOptions: [active], value: active.value, vendor: active.vendor }
const values = (option: ModelOption, video = false) => resolveRenderedControls(option, {}, !video, video)[0]
  .options.map(item => typeof item === 'string' ? item : item.value)

describe('image portrait presets', () => {
  it.each(IMAGE_PORTRAIT_RATIOS)('uses the selected LibTV %s in both the image picker and Markdown batches', ratio => {
    const { patch } = buildBatchModelAspectPatch(input, ratio)!
    const saved = JSON.parse(JSON.stringify({ ...image, ...patch }))
    const guided = ratio === '6:11'
    const keys = resolveRenderedControls(active, saved.meta, true, false).map(item => item.key)
    expect(keys).toEqual(guided ? ['ratio'] : ['ratio', 'resolution'])
    const { request } = buildCatalogTaskRequest(saved)
    expect(saved.meta.ratio).toBe(ratio)
    expect(request.extras?.ratio).toBe(guided ? 'auto' : ratio)
    expect(request.extras).not.toHaveProperty('imageRatioGuide')
    if (guided) expect(request.prompt).toContain('6:11')
    else expect(request.prompt).toBe(image.prompt)
    expect(saved.prompt).toBe(image.prompt)
  })

  it('switches back to native or rejects a removed automatic option before billing', () => {
    const { patch } = buildBatchModelAspectPatch(input, '6:11')!
    const updated = (options: string[]) => ({ ...image, meta: { ...patch.meta, ...libtv(options).meta } })
    expect(buildCatalogTaskRequest(updated(['16:9', '6:11'])).request)
      .toMatchObject({ prompt: image.prompt, extras: { ratio: '6:11' } })
    expect(() => buildCatalogTaskRequest(updated(['16:9']))).toThrow(/6:11/)
  })

  it('extends fixed image menus without duplicating presets or changing resolution and video menus', () => {
    expect(values(libtv(['9:16', '16:9']))).toEqual(['9:16', '16:9', '1:2', '9:21'])
    expect(values(libtv(['9:16', '16:9']), true)).toEqual(['9:16', '16:9'])
    expect(values(active)).toEqual(['auto', '16:9', '1:2', '9:21', '6:11'])
    const option = { value: 'fixture', label: 'Fixture', meta: { parameterControls: [
      { key: 'size', label: '清晰度', type: 'select', options: ['auto', '1K'].map(value => ({ value, label: value })) },
    ] } }
    expect(values(option)).toEqual(['auto', '1K'])
    expect(values(active, true)).toEqual(['auto', '16:9', '1:2', '9:21'])
  })

  it.each(REQUESTED_IMAGE_RATIOS)('sends %s directly after reopening an old automatic preset and allows changing back', ratio => {
    const model = libtv(['16:9', '9:16'])
    const { patch } = buildBatchModelAspectPatch({ ...input, modelOptions: [model] }, ratio)!
    expect(patch.meta?.imageRatioGuide).toBeUndefined()
    const saved = { ...image, meta: { ...patch.meta, imageRatioGuide: { key: 'ratio', ratio, auto: 'auto' } } }
    const { request } = buildCatalogTaskRequest(saved)
    expect(request.extras).toMatchObject({ ratio, aspect_ratio: ratio })
    expect(request.extras).not.toHaveProperty('imageRatioGuide')
    expect(request.prompt).toBe(image.prompt)
    const [control] = resolveRenderedControls(model, saved.meta, true, false)
    const meta = { ...saved.meta, ...generationControlPatch(control, '9:16') }
    expect(buildCatalogTaskRequest({ ...image, meta }).request)
      .toMatchObject({ prompt: image.prompt, extras: { ratio: '9:16', aspect_ratio: '9:16' } })
  })

  it.each(['size', 'aspectRatio', 'aspect_ratio', 'native_AspectRatio'])('copies explicit ratios and keeps 6:11 adaptive for %s', key => {
    const option = { value: 'fixture', modelKey: 'fixture', vendor: 'example', label: 'Fixture', meta: { parameterControls: [
      { key, label: '比例', type: 'select', options: ['adaptive', '16:9'].map(value => ({ value, label: value })) },
    ] } }
    const { meta } = buildNodeModelChangePatch({ ...input, modelOptions: [option], value: option.value, vendor: option.vendor })
    const [ratio] = resolveRenderedControls(option, meta, true, false)
    for (const value of IMAGE_PORTRAIT_RATIOS) {
      const picked = { ...meta, ...generationControlPatch(ratio, value) }
      const copied = extractGenerationSettings({ ...image, meta: picked }, option)
      const { request } = buildCatalogTaskRequest({ ...image, meta: { size: '2K', ...copied } })
      const sent = value === '6:11' ? 'adaptive' : value
      if (value === '6:11') expect(request.prompt).toContain(value)
      else expect(request.prompt).toBe(image.prompt)
      expect(request.extras).toMatchObject({ [key]: sent, aspect_ratio: sent })
      if (key !== 'size') expect(request.extras?.size).toBe('2K')
      expect(picked[key]).toBe(value)
    }
  })
})
