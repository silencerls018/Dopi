import { describe, expect, it } from 'vitest'
import { archetypeFromLibtvSchema } from './libtvSchema'
import draftDetail from './fixtures/libtv-seedance25-draft.json'

const schema = { modelKey: 'new-image', modality: 'image', properties: { count: [1, 2, 4], resolution: { displayName: '清晰度', enum: ['1K', '2K', '4K'], default: '2K' }, quality: { enum: ['low', 'medium', 'high', 'xhigh', 'max'], default: 'medium' }, modeType: { items: { image2image: [0, 14] } } }, config: { settings: ['resolution', 'quality'], generateTypes: { text: 92, image: 92 } } }
describe('LibTV declarative model sync', () => {
  it('discovers an unknown image model with its exact options and reference cap', () => {
    const result = archetypeFromLibtvSchema('new-image', schema)!
    expect(result.kind).toBe('image')
    expect(result.modes.map(mode => mode.id)).toEqual(['t2i', 'i2i'])
    expect(result.modes[1].slots[0]).toMatchObject({ max: 14, inputKey: 'libtv_images' })
    expect(result.modes[0].params.find(p => p.key === 'quality')?.options.map(p => p.value)).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })
  it('does not invent text generation for an edit-only model', () => {
    const result = archetypeFromLibtvSchema('new-image', { ...schema, config: { ...schema.config, generateTypes: { image: 92 } } })!
    expect(result.modes.map(mode => mode.id)).toEqual(['i2i'])
  })
  it('rejects mismatched identity and unsupported controls without guessing', () => {
    expect(archetypeFromLibtvSchema('different', schema)).toBeNull()
    expect(archetypeFromLibtvSchema('new-image', { ...schema, config: { ...schema.config, settings: ['unknown'] } })).toBeNull()
  })
  it('reads video mode-specific parameters and frame requirements', () => {
    const result = archetypeFromLibtvSchema('video', { modelKey: 'video', properties: { count: [1], duration: { min: 4, max: 30, default: 5 }, modeType: { items: { frames2video: [2, 2] } } }, config: { settings: { text2video: ['duration'], frames2video: ['duration'] }, generateTypes: { text: 47 } } })!
    expect(result.modes[1].slots[1].min).toBe(1)
    expect(result.modes[0].params[1]).toMatchObject({ min: 4, max: 30 })
  })
  it('keeps Seedance 2.5 draft generation when the live schema adds video continuation', () => {
    const result = archetypeFromLibtvSchema(draftDetail.modelKey, { ...draftDetail.schema, modality: draftDetail.modality })!
    expect(result.kind).toBe('video')
    expect(result.modes.map(mode => mode.id)).toEqual(['t2v', 'i2v', 'firstlast', 'image-reference', 'multimodal', 'audio', 'video-edit'])
    for (const mode of result.modes) {
      expect(mode.params.find(p => p.key === 'count')?.options.map(p => p.value)).toEqual([1])
      expect(mode.params.find(p => p.key === 'resolution')).toMatchObject({ defaultValue: '480p', options: [{ value: '480p', label: '480P' }] })
    }
    expect(result.modes[0].params.find(p => p.key === 'duration')).toMatchObject({ min: 4, max: 30, defaultValue: 5 })
    expect(result.modes.find(mode => mode.id === 'multimodal')?.slots.map(slot => slot.max)).toEqual([30, 10, 10])
    expect(result.modes.find(mode => mode.id === 'video-edit')?.slots[1]).toMatchObject({ kind: 'source_video', min: 1, max: 1 })
  })
  it('omits unsupported modes before reading their controls and rejects unsupported-only models', () => {
    const raw = { modelKey: 'video', properties: { modeType: { items: { videoExtend2video: [1, 50] } } }, config: { settings: { videoExtend2video: ['unknown'] }, generateTypes: { text: 47 } } }
    expect(archetypeFromLibtvSchema('video', raw)?.modes.map(mode => mode.id)).toEqual(['t2v'])
    expect(archetypeFromLibtvSchema('video', { ...raw, config: { ...raw.config, generateTypes: {} } })).toBeNull()
  })
})
