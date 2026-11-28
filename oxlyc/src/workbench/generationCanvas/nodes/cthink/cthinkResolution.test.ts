import { describe, expect, it } from 'vitest'
import type { SimpaiPreset } from '../../../../desktop/simpaiBridgeTypes'
import { defaultResolutionValue, resolutionChoicesForPreset } from './cthinkResolution'

describe('studio resolution preference', () => {
  const preset: SimpaiPreset = {
    name: 'test',
    resolution_config: {
      aspect_ratios: ['720*1280', '1280*720', '1024*1024'],
      default_aspect_ratio: '1280*720',
    },
  }
  it('retains the 21:9 default while ordering common ratios first', () => {
    const choices = resolutionChoicesForPreset(preset)
    expect(defaultResolutionValue(preset, choices)).toBe('1680*720')
    expect(choices).toEqual(['1280*720', '720*1280', '1680*720', '1024*1024'])
  })
  it('respects noninteractive and keep-input tools', () => {
    const fixed = {
      ...preset,
      resolution_config: { ...preset.resolution_config, resolution_control: { interactive: false } },
    }
    expect(defaultResolutionValue(fixed, resolutionChoicesForPreset(fixed))).toBe('1280*720')
    expect(resolutionChoicesForPreset(fixed)).not.toContain('1680*720')
    const original = {
      ...preset,
      resolution_config: {
        ...preset.resolution_config,
        aspect_ratios: ['origin', '1280*720'],
        resolution_control: { mode: 'keep_input' },
      },
    }
    expect(defaultResolutionValue(original, resolutionChoicesForPreset(original))).toBe('origin')
  })
})
