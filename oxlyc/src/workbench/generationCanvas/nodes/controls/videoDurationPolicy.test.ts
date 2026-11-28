import { describe, expect, it } from 'vitest'
import { clampVideoDuration, enforceVideoDurationControl } from './videoDurationPolicy'

const control = (max: number, min = 1) => ({ key: 'duration', label: 'duration', type: 'number' as const, options: [], min, max, defaultValue: min })

describe('video duration hard tiers', () => {
  it('enforces the 15 second tier', () => expect(enforceVideoDurationControl(control(15))).toMatchObject({ min: 5, max: 15, defaultValue: 5 }))
  it('enforces the 30 second tier', () => expect(enforceVideoDurationControl(control(30))).toMatchObject({ min: 6, max: 30, defaultValue: 6 }))
  it('clamps stored and agent values', () => {
    expect(clampVideoDuration(control(15), 4)).toBe(5)
    expect(clampVideoDuration(control(30), 99)).toBe(30)
  })
})
