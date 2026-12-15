import { describe, expect, it } from 'vitest'
import { clampVideoDuration, enforceVideoDurationControl } from './videoDurationPolicy'

const control = (max: number, min = 1) => ({ key: 'duration', label: 'duration', type: 'number' as const, options: [], min, max, defaultValue: min })

describe('model-defined video durations', () => {
  it.each([[3, 15], [4, 30], [1, 60]])('keeps the full %i–%i second range', (min, max) => {
    const model = control(max, min)
    expect(enforceVideoDurationControl(model)).toEqual(model)
    expect(clampVideoDuration(model, min)).toBe(min)
    expect(clampVideoDuration(model, max)).toBe(max)
  })
  it('keeps an optional duration empty and only adjusts values outside the selected model range', () => {
    const model = control(30, 4)
    expect(clampVideoDuration(model, '')).toBe('')
    expect(clampVideoDuration(model, 1)).toBe(4)
    expect(clampVideoDuration(model, 99)).toBe(30)
  })
})
