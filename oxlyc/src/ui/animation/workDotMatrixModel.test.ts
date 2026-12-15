import { describe, expect, it } from 'vitest'
import { DEFAULT_WORK_DOTS, hasWorkPattern, normalizeWorkDots, WORK_DOT_POSTER_FRAMES, WORK_DOT_STYLES, workDotFrames, workDotSequences } from './workDotMatrixModel'

describe('work animation preferences and frames', () => {
  it('recovers malformed saved preferences and clamps playback speed', () => {
    expect(normalizeWorkDots(null)).toEqual(DEFAULT_WORK_DOTS)
    expect(normalizeWorkDots({ style: 'unknown', speed: Infinity, customPattern: '<svg>', enabled: 'yes' })).toEqual(DEFAULT_WORK_DOTS)
    expect(normalizeWorkDots({ speed: 99 }).speed).toBe(2)
    expect(normalizeWorkDots({ speed: -5 }).speed).toBe(0.5)
  })
  it('preserves stock icons for old default settings and carries forward intentional selections', () => {
    expect(hasWorkPattern(normalizeWorkDots({ style: 'wave', speed: 2 }))).toBe(false)
    expect(hasWorkPattern(normalizeWorkDots({ style: 'wave', mode: 'pattern' }))).toBe(true)
    expect(hasWorkPattern(normalizeWorkDots({ style: 'heart', enabled: false }))).toBe(true)
    expect(hasWorkPattern(normalizeWorkDots({ style: 'custom', customPattern: '1'.repeat(25) }))).toBe(true)
    expect(hasWorkPattern(normalizeWorkDots({ style: 'heart', mode: 'default' }))).toBe(false)
  })
  it('preserves a cleared drawing without leaving active work invisible', () => {
    const empty = '0'.repeat(25)
    const options = normalizeWorkDots({ style: 'custom', customPattern: empty })
    expect(options.customPattern).toBe(empty)
    expect(hasWorkPattern(options)).toBe(false)
    expect(hasWorkPattern({ ...options, customPattern: '1' + empty.slice(1) })).toBe(true)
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
    expect(new Set(patterns).size).toBe(WORK_DOT_STYLES.length)
  })
  it('shows distinct, legible thumbnails even when animations are off', () => {
    const stills = WORK_DOT_STYLES.map(style => workDotFrames(style)[WORK_DOT_POSTER_FRAMES[style] ?? 0])
    expect(stills.every(frame => frame.filter(Boolean).length >= 4)).toBe(true)
    expect(new Set(stills.map(frame => frame.join(''))).size).toBe(stills.length)
  })
  it('never lights dots outside a custom drawing', () => {
    for (const style of WORK_DOT_STYLES) {
      expect(workDotFrames(style, '0'.repeat(25)).flat().some(Boolean)).toBe(false)
      const mask = DEFAULT_WORK_DOTS.customPattern
      expect(workDotFrames(style, mask).every((frame) => frame.every((lit, index) => !lit || mask[index] === '1'))).toBe(true)
    }
  })
})
