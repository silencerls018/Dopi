import { describe, expect, it } from 'vitest'
import { mediaCliArchetype, nadouModel, xiaoyunqueModel } from './mediaCliSchema'
import { mediaCliModelKey } from './mediaCliContract'
import { validateMediaCliInputs, xiaoyunqueGenerationArgs } from './mediaCliInputs'

export const xyqImageFixture = { name: 'Official image name', kind: 'image', ratio: { options: [0, 3], option_labels: { 0: 'adaptive', 3: '9:16' } }, resolution: { options: ['2K', '4K'] }, effort: { options: ['low', 'high'] } }
export const nadouImageFixture = { name: 'server-image-id', defaults: { ratio: '1:1', count: 1 }, enums: { ratio: ['1:1', '16:9'] }, ranges: { count: { min: 1, max: 4 } }, limits: { max_images: 3 } }
describe('official media model projection', () => {
  it('preserves exact image display names and numeric ratio enums without invented models', () => {
    const model = xiaoyunqueModel(xyqImageFixture, 'image')!
    expect(model.id).toBe('image:Official image name')
    expect(model.modes[0].params[0].options).toEqual([{ value: 0, label: 'adaptive' }, { value: 3, label: '9:16' }])
    expect(model.modes[0].params[0].defaultValue).toBeUndefined()
    expect(xiaoyunqueModel({}, 'image')).toBeNull()
    const checked = validateMediaCliInputs(model, model.modes[0], '中文 " $() ` prompt', { ratio: '3', effort: 'high' })
    expect(xiaoyunqueGenerationArgs(model, model.modes[0], '中文 " $() ` prompt', checked.values, [])).toEqual(['generate-image', '--model', 'Official image name', '--prompt', '中文 " $() ` prompt', '--ratio', '3', '--effort', 'high'])
  })
  it('projects server modes and explicit first/last slots without changing their order', () => {
    const model = xiaoyunqueModel({ key: 'model-key', name: 'Display', material_limits: { image_total_limit: 2, video_total_limit: 1 }, duration: { min: 4, max: 30, step: 1 }, creation_modes: [{ key: 'first_last_frame', ratio: { options: ['adaptive'] } }, { key: 'video_edit', task_type: 'edit' }] }, 'video')!
    expect(model.modes[0].slots.map(s => s.kind)).toEqual(['first_frame', 'last_frame'])
    expect(model.modes[0].flags).toEqual(['--generate-type', '1'])
    expect(model.modes[1].params.some(p => p.key === 'duration')).toBe(false)
    expect(model.modes[1].slots.find(s => s.kind === 'video_ref')?.min).toBe(1)
  })
  it('uses Nadou scenario identity and only schema-supported reference kinds', () => {
    const model = nadouModel(nadouImageFixture, 'image_ref', 'Display')!
    expect(model.id).toBe('server-image-id#image_ref')
    expect(model.modes[0].functionId).toBe('F_IMAGE_I2IPARAM')
    expect(model.modes[0].slots[0].max).toBe(3)
    expect(mediaCliArchetype(mediaCliModelKey(model), { mediaCliModel: model })?.modes[0].transportTaskKind).toBe('image_edit')
    expect(nadouModel({ ...nadouImageFixture, history_only: true }, 'text2img', '')).toBeNull()
    expect(nadouModel(nadouImageFixture, 'first_last_frame', '')).toBeNull()
    expect(nadouModel({ name: 'video', limits: {} }, 'multi_reference', '')).toBeNull()
  })
  it('rejects stale parameters and wrong references before any upload or billed submit', () => {
    const model = nadouModel(nadouImageFixture, 'image_ref', '')!, mode = model.modes[0]
    expect(() => validateMediaCliInputs(model, mode, 'prompt', {})).toThrow('数量')
    expect(() => validateMediaCliInputs(model, mode, 'prompt', { media_cli_image_ref: ['a'], ratio: '7:2' })).toThrow('可用范围')
    expect(() => validateMediaCliInputs(model, mode, 'prompt', { media_cli_image_ref: ['a'], media_cli_audio_ref: ['b'] })).toThrow('不接受')
    expect(() => validateMediaCliInputs(model, mode, 'prompt', { media_cli_image_ref: ['a'], count: 2 })).toThrow('可用范围')
  })
})
