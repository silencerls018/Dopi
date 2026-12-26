import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { IMAGE_PORTRAIT_RATIOS } from '../../../../electron/shared/imagePortraitRatios'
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

  it('does not extend fixed, unrelated resolution or video menus, or duplicate real choices', () => {
    expect(values(libtv(['9:16', '16:9']))).toEqual(['9:16', '16:9'])
    expect(values(active)).toEqual(['auto', '16:9', '1:2', '9:21', '6:11'])
    const option = { value: 'fixture', label: 'Fixture', meta: { parameterControls: [
      { key: 'size', label: '清晰度', type: 'select', options: ['auto', '1K'].map(value => ({ value, label: value })) },
    ] } }
    expect(values(option)).toEqual(['auto', '1K'])
    expect(values(active, true)).toEqual(['auto', '16:9', '1:2', '9:21'])
  })

  it.each(['size', 'aspectRatio', 'aspect_ratio', 'native_AspectRatio'])('keeps the automatic wire value of %s after copying defaults', key => {
    const option = { value: 'fixture', modelKey: 'fixture', vendor: 'example', label: 'Fixture', meta: { parameterControls: [
      { key, label: '比例', type: 'select', options: ['adaptive', '16:9'].map(value => ({ value, label: value })) },
    ] } }
    const { meta } = buildNodeModelChangePatch({ ...input, modelOptions: [option], value: option.value, vendor: option.vendor })
    const [ratio] = resolveRenderedControls(option, meta, true, false)
    const picked = { ...meta, ...generationControlPatch(ratio, '1:2') }
    const copied = extractGenerationSettings({ ...image, meta: picked }, option)
    const { request } = buildCatalogTaskRequest({ ...image, meta: { size: '2K', ...copied } })
    expect(request.prompt).toContain('1:2')
    expect(request.extras).toMatchObject({ [key]: 'adaptive', aspect_ratio: 'adaptive' })
    if (key !== 'size') expect(request.extras?.size).toBe('2K')
    expect(picked[key]).toBe('1:2')
  })
})
