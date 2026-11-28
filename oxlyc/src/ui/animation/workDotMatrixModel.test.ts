import { describe, expect, it } from 'vitest'
import { DEFAULT_WORK_DOTS, normalizeWorkDots, WORK_DOT_STYLES, workDotFrames, workDotSequences } from './workDotMatrixModel'

describe('work animation preferences and frames', () => {
  it('recovers malformed saved preferences and clamps playback speed', () => {
    expect(normalizeWorkDots(null)).toEqual(DEFAULT_WORK_DOTS)
    expect(normalizeWorkDots({ style: 'unknown', speed: Infinity, customPattern: '<svg>', enabled: 'yes' })).toEqual(DEFAULT_WORK_DOTS)
    expect(normalizeWorkDots({ speed: 99 }).speed).toBe(2)
    expect(normalizeWorkDots({ speed: -5 }).speed).toBe(0.5)
  })
  it('gives every preset a distinct changing 5 by 5 pattern', () => {
    const patterns = WORK_DOT_STYLES.map((style) => {
      const frames = workDotFrames(style)
      expect(frames).toHaveLength(16)
      expect(frames.every((frame) => frame.length === 25)).toBe(true)
      expect(new Set(frames.map((frame) => frame.join(''))).size).toBeGreaterThan(1)
      expect(workDotSequences(frames)).toHaveLength(25)
      return JSON.stringify(frames)
    })
    expect(new Set(patterns).size).toBe(9)
  })
  it('never lights dots outside a custom drawing', () => {
    for (const style of WORK_DOT_STYLES) {
      expect(workDotFrames(style, '0'.repeat(25)).flat().some(Boolean)).toBe(false)
      const mask = DEFAULT_WORK_DOTS.customPattern
      expect(workDotFrames(style, mask).every((frame) => frame.every((lit, index) => !lit || mask[index] === '1'))).toBe(true)
    }
  })
})
