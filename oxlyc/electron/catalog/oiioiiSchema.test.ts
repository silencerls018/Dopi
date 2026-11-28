import { describe, expect, it } from 'vitest'
import { oiioiiAllowed, oiioiiArchetype, oiioiiDurations, parseOiioiiModel } from './oiioiiSchema'
import type { OiioiiModel } from './oiioiiContract'
export const imageModel: OiioiiModel = { id: 10, key: 'seedream45', name: 'Seedream', domain: 'image', sizes: ['2k', '4k'], aspect_ratios: ['1:1', '16:9'], members_only: false,
  reference_image_count_max: 8, generation_input_contract: { media: { image: true }, prompt_only_supported: true } }
describe('OiiOii official catalog projection', () => {
  it('keeps precise model identities and does not mistake unknown LLM inputs for unsupported image references', () => {
    const model = parseOiioiiModel({ ...imageModel, input_capabilities: [] })!
    const a = oiioiiArchetype('oiioii-10', { oiioiiModel: model })!
    expect(a.modes.map(mode => mode.id)).toEqual(['text', 'reference'])
    expect(a.modes[1].slots[0]).toMatchObject({ min: 1, max: 1, inputKey: 'oiioii_images' })
    expect(a.modes[0].params.find(control => control.key === 'resolution')?.options.map(option => option.value)).toEqual(['2k', '4k'])
    expect(oiioiiArchetype('oiioii-11', { oiioiiModel: model })).toBeNull()
  })
  it('respects explicit no-edit support and mandatory references', () => {
    expect(oiioiiArchetype('oiioii-10', { oiioiiModel: { ...imageModel, reference_image_count_max: 0 } })?.modes).toHaveLength(1)
    const a = oiioiiArchetype('oiioii-10', { oiioiiModel: { ...imageModel, reference_image_count_min: 1, generation_input_contract: { media: { image: true }, prompt_only_supported: false } } })!
    expect(a.defaultModeId).toBe('reference')
    expect(oiioiiArchetype('oiioii-10', { oiioiiModel: { ...imageModel, reference_image_count_min: 2 } })).toBeNull()
  })
  it('preserves disjoint duration choices and filters member/disabled models', () => {
    expect(oiioiiDurations(['4-6', '10'])).toEqual([4, 5, 6, 10])
    expect(oiioiiAllowed({ ...imageModel, members_only: true }, { tier: 'free' })).toBe(false)
    expect(oiioiiAllowed({ ...imageModel, members_only: true }, {})).toBe(false)
    expect(oiioiiAllowed({ ...imageModel, members_only: true }, { tier: 'member' })).toBe(true)
    expect(oiioiiAllowed(imageModel, { tier: 'member', disabledModels: ['seedream45'] })).toBe(false)
  })
  it('rejects unknown contracts instead of inventing capability defaults', () => {
    expect(parseOiioiiModel({ ...imageModel, generation_input_contract: {} })).toBeNull()
    expect(parseOiioiiModel({ ...imageModel, sizes: [{ value: '4k' }] })).toBeNull()
    expect(parseOiioiiModel({ ...imageModel, reference_image_count_max: -1 })).toBeNull()
  })
  it('separates mutually exclusive audio references into distinct canvas modes', () => {
    const audio = { ...imageModel, domain: 'audio', key: 'seed-audio', generation_input_contract: { media: { image: true, audio: true }, prompt_only_supported: true } }
    const modes = oiioiiArchetype('oiioii-10', { oiioiiModel: audio })!.modes
    expect(modes.map(mode => mode.id)).toEqual(['text', 'image-reference', 'audio-reference'])
    expect(modes[1].slots).toEqual([expect.objectContaining({ kind: 'image_ref', min: 1, max: 1 })])
    expect(modes[2].slots).toEqual([expect.objectContaining({ kind: 'audio_ref', min: 1, max: 3 })])
  })
})
