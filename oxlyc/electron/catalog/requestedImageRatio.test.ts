import { describe, expect, it } from 'vitest'
import { renderTemplateValue } from '../ai/requestPipeline'
import { REQUESTED_IMAGE_RATIOS, parseImagePixelSize } from '../shared/imagePortraitRatios'
import { AGNES_IMAGE_MODELS } from './agnesImages'
import { APIMART_IMAGE_MODELS } from './apimartImages'
import { NANO_BANANA_EDIT_CREATE_OP, NANO_BANANA_T2I_CREATE_OP } from './kieNanoBanana'
import { MODELSCOPE_IMAGE_MODELS } from './modelscopeImages'
import { NEWAPI_IMAGE_CREATE_OP, NEWAPI_IMAGE_EDIT_OP, NEWAPI_VIDEO_CREATE_OP, OPENAI_MULTIPART_IMAGE_EDIT_OP, XAI_JSON_IMAGE_EDIT_OP } from './newapiTransport'
import { buildProfileHttpRequest, templateContext } from './profileHttpRequest'
import { RUNNINGHUB_IMAGE_CURATED_MAPPINGS, RUNNINGHUB_IMAGE_CURATED_MODELS } from './runninghubImages'
import { applyHeadlessParamDefaults } from './taskParams'
import type { HttpOperation, Model, ProfileKind } from './types'
import { VOLCENGINE_IMAGE_MODELS } from './volcengineImages'

const model: Model = { vendorKey: 'relay', modelKey: 'example', labelZh: 'example', enabled: true, kind: 'image' }
const vendor = { key: 'relay', name: 'relay', enabled: true, baseUrlHint: 'https://example.invalid' }
const prompt = '原始提示词'
const referenceImages = ['https://example.invalid/ref.png']
type Params = Record<string, unknown>

function render(operation: HttpOperation, extras: Params | undefined, kind: ProfileKind = 'text_to_image', key = vendor.key) {
  const request = { kind, prompt, extras }
  if (operation.multipart) {
    return renderTemplateValue(operation.multipart.fields, templateContext(request, model, '', {}, operation.paramMap)) as Params
  }
  return buildProfileHttpRequest({ model, vendor: { ...vendor, key }, apiKey: '', request, operation }).body as Params
}

describe.each(REQUESTED_IMAGE_RATIOS)('image transport for %s', ratio => {
  const input = { aspect_ratio: ratio, referenceImages }
  it('preserves Kie and APIMart wire fields for both generation and edit', () => {
    for (const op of [NANO_BANANA_T2I_CREATE_OP, NANO_BANANA_EDIT_CREATE_OP]) {
      expect(render(op, input)).toMatchObject({ input: { prompt, aspect_ratio: ratio } })
    }
    for (const { archetypeId, mappings } of APIMART_IMAGE_MODELS) {
      for (const { create, taskKind } of mappings) {
        const extras = applyHeadlessParamDefaults(input, archetypeId, taskKind, 'apimart', create.defaultParams)
        expect(render(create, extras, taskKind)).toMatchObject({ size: ratio, prompt })
      }
    }
  })

  it('keeps the exact ratio and the native separator on pixel-only APIs', () => {
    for (const { archetypeId, mappings } of [...VOLCENGINE_IMAGE_MODELS, ...AGNES_IMAGE_MODELS, ...MODELSCOPE_IMAGE_MODELS]) {
      if (archetypeId === 'modelscope-image-edit') {
        const operation = mappings[0].create
        const body = render(operation, input, 'image_edit', 'modelscope')
        expect(parseImagePixelSize(body.size)?.ratio).toBe(ratio)
        expect(body.image_url).toBe(referenceImages[0])
        expect(render(operation, { referenceImages }, 'image_edit', 'modelscope')).not.toHaveProperty('size')
        expect(render(operation, input, 'image_edit', 'custom')).not.toHaveProperty('size')
        continue
      }
      for (const { create, taskKind } of mappings) {
        const extras = applyHeadlessParamDefaults(input, archetypeId, taskKind, '*', create.defaultParams)
        const pixels = parseImagePixelSize(render(create, extras, taskKind).size)
        expect(pixels?.ratio).toBe(ratio)
        expect(pixels?.separator).toBe('x')
        if (archetypeId === 'volcengine-seedream') expect(pixels?.pixels).toBeGreaterThan(3700000)
      }
    }
  })

  it('keeps both RunningHub aspectRatio and star-separated pixel controls', () => {
    for (const { modelKey, taskKind, create } of RUNNINGHUB_IMAGE_CURATED_MAPPINGS) {
      const archetype = RUNNINGHUB_IMAGE_CURATED_MODELS.find(m => m.modelKey === modelKey)!.archetypeId
      const extras = applyHeadlessParamDefaults(input, archetype, taskKind, 'runninghub', create.defaultParams)
      const body = render(create, extras, taskKind, 'runninghub')
      if (archetype === 'rh-qwen-image-2.0') expect(parseImagePixelSize(body.size)).toMatchObject({ ratio, separator: '*' })
      else if (archetype === 'rh-seedream-4.5') expect(parseImagePixelSize(body.width + 'x' + body.height)?.ratio).toBe(ratio)
      else expect(body.aspectRatio).toBe(ratio)
    }
  })

  it.each(['1K', '2K', '4K'])('keeps OpenAI create and multipart edit aligned at %s', resolution => {
    const extras = { ...input, resolution }
    const { size } = render(NEWAPI_IMAGE_CREATE_OP, extras)
    expect(render(OPENAI_MULTIPART_IMAGE_EDIT_OP, extras, 'image_edit')).toMatchObject({ prompt, size })
    expect(parseImagePixelSize(size)?.ratio).toBe(ratio)
    const [w, h] = String(size).split('x').map(Number)
    expect(w % 16 + h % 16).toBe(0)
    expect(h).toBeLessThanOrEqual(3840)
    expect(w * h).toBeGreaterThanOrEqual(655360)
  })

  it('keeps xAI single and multi edits and persisted relay chat edits explicit', () => {
    expect(render(XAI_JSON_IMAGE_EDIT_OP, input, 'image_edit')).toMatchObject({ prompt, aspect_ratio: ratio })
    expect(render(XAI_JSON_IMAGE_EDIT_OP, { ...input, referenceImages: [...referenceImages, 'b'] }, 'image_edit')).toMatchObject({ aspect_ratio: ratio })
    const stored: HttpOperation = JSON.parse(JSON.stringify(NEWAPI_IMAGE_EDIT_OP))
    expect(render(stored, input, 'image_edit')).toMatchObject({ image_config: { aspect_ratio: ratio } })
    expect(render(stored, { aspect_ratio: '16:9' }, 'image_edit')).not.toHaveProperty('image_config')
    expect(stored.body).not.toHaveProperty('image_config')
    const custom = { ...stored, body: { ...(stored.body as Params), ratio: '{{request.params.aspect_ratio}}' } }
    expect(render(custom, input, 'image_edit')).not.toHaveProperty('image_config')
    expect(render(custom, input, 'image_edit').ratio).toBe(ratio)
  })

  it('resolves ratio aliases without replacing other controls or the prompt', () => {
    const extras = applyHeadlessParamDefaults({ aspectRatio: ratio, size: '2K' }, 'gpt-image-2', 'text_to_image', 'relay', undefined)
    const custom = { method: 'POST', path: '/custom', body: { config: {
      aspectRatio: '{{request.params.aspect_ratio}}', size: '{{request.params.size}}', text: '{{request.prompt}}',
    } } }
    expect(render(custom, extras)).toEqual({ config: { aspectRatio: ratio, size: '2K', text: prompt } })
  })
})

it('keeps the legacy video pixel rounding and original default values', () => {
  expect(render(NEWAPI_VIDEO_CREATE_OP, { aspect_ratio: '9:21', resolution: '2K' }, 'text_to_video').size).toBe('880x2048')
  expect(applyHeadlessParamDefaults({ aspect_ratio: '6:11' }, 'seedream', 'text_to_image', 'apimart', undefined)?.size).toBe('1:1')
})
