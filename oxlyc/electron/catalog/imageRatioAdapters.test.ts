import { describe, expect, it } from 'vitest'
import { REQUESTED_IMAGE_RATIOS, portraitPixelSize } from '../shared/imagePortraitRatios'
import { fixedCreativeCapabilities } from './creativeMediaSchema'
import { skyworkBody } from './creativeMediaApi'
import { validateMediaCliInputs, xiaoyunqueGenerationArgs } from './mediaCliInputs'
import { nadouModel, xiaoyunqueModel } from './mediaCliSchema'
import { oiioiiGenerationArgs } from './oiioiiJobs'
import { buildSixhomeImageSubmitForm, SIXHOME_IMAGE_MODELS } from './sixhomeImageContract'
import { tapnowArguments } from './tapnowArguments'
import type { TapnowModel } from './tapnowSchema'
import { prepareUpdreamGeneration } from './updreamArguments'
import { parseUpdreamModels, updreamModelKey } from './updreamSchema'

const prompt = '原始提示词'
const aspect = { key: 'aspect_ratio', label: '比例', type: 'select' as const, options: [
  { value: '16:9', label: '16:9' },
], defaultValue: '16:9' }
const tapnow: TapnowModel = {
  kind: 'image', name: 'new image model', modes: [{ id: 'text', min: 0, max: 0, params: [aspect] }],
}

describe.each(REQUESTED_IMAGE_RATIOS)('provider-side image presets for %s', ratio => {
  it('retains the actual ratio in all 6Home forms regardless of model defaults', () => {
    for (const { modelKey } of SIXHOME_IMAGE_MODELS) {
      const form = buildSixhomeImageSubmitForm({
        modelKey, quality: '1080p', aspectRatio: ratio, detailLevel: 'medium', imageCount: 1, prompt, referenceFileIds: [],
      })
      expect(form).toMatchObject({ aspectRatio: ratio })
    }
  })

  it('sends the image preset in Skywork and OiiOii', () => {
    const model = fixedCreativeCapabilities('skywork')[0]
    const input = { aspect_ratio: ratio }
    const checked = validateMediaCliInputs(model, model.modes[0], prompt, input)
    expect(skyworkBody(prompt, checked.values, []).body).toMatchObject({ style: { aspect_ratio: ratio }, content: prompt })
    const args = oiioiiGenerationArgs({
      id: 10, key: 'image', name: 'Image', domain: 'image', aspect_ratios: ['16:9'],
      generation_input_contract: { media: { image: true }, prompt_only_supported: true },
    }, prompt, input, { image: [], audio: [], video: [] })
    expect(args.slice(-2)).toEqual(['--aspect-ratio', ratio])
  })

  it('routes TapNow and Updream through their existing fields, leaving video validation intact', () => {
    const input = { aspect_ratio: ratio }
    expect(tapnowArguments(tapnow, prompt, input).args).toMatchObject({ aspect_ratio: ratio, prompt })
    expect(() => tapnowArguments({ ...tapnow, kind: 'video' }, prompt, input)).toThrow('比例')
    const image = parseUpdreamModels('image', [{ value: 'example', ratios: ['16:9'], resolutions: ['2k'] }])[0]
    const video = parseUpdreamModels('video', [{ value: 'example', operations: ['text_to_video'], aspect_ratios: ['16:9'] }])[0]
    const run = (model: typeof image) => prepareUpdreamGeneration(updreamModelKey(model), { updreamModel: model }, prompt, input)
    expect(run(image).params).toMatchObject({ ratio, num_images: 1 })
    expect(() => run(video)).toThrow('可用范围')
  })

  it('keeps enum checks for unrelated settings and accepts declared ratio controls only', () => {
    const model = xiaoyunqueModel({ name: 'example', ratio: { options: [0, 3] }, effort: { options: ['low', 'high'] } }, 'image')!
    const mode = model.modes[0]
    const checked = validateMediaCliInputs(model, mode, prompt, { ratio })
    expect(xiaoyunqueGenerationArgs(model, mode, prompt, checked.values, []).slice(-2)).toEqual(['--ratio', ratio])
    expect(() => validateMediaCliInputs(model, mode, prompt, { effort: ratio })).toThrow('可用范围')
    expect(() => validateMediaCliInputs(model, mode, prompt, { ratio: '6:11' })).toThrow('可用范围')
    expect(() => validateMediaCliInputs({ ...model, kind: 'video' }, mode, prompt, { ratio })).toThrow('可用范围')
    const nadou = nadouModel({ name: 'example', enums: { frameShape: ['1:1', '16:9'], size: ['1024x1024'] } }, 'text2img', 'example')!
    const values = { frameShape: ratio, size: portraitPixelSize(ratio, 1024 ** 2) }
    expect(validateMediaCliInputs(nadou, nadou.modes[0], prompt, values).values).toMatchObject(values)
    expect(() => validateMediaCliInputs(nadou, nadou.modes[0], prompt, { size: '30000x60000' })).toThrow('可用范围')
  })
})
