import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CLIP_FRAMING,
  clampFramingScale,
  resolveClipFraming,
} from './clipFraming'

describe('resolveClipFraming', () => {
  it('returns the default framing (contain / 1 / 0 / 0) when clip has none', () => {
    expect(resolveClipFraming({})).toEqual(DEFAULT_CLIP_FRAMING)
    expect(resolveClipFraming(undefined)).toEqual(DEFAULT_CLIP_FRAMING)
  })

  it('merges partial framing onto the defaults and sanitizes non-finite values', () => {
    expect(resolveClipFraming({ framing: { fit: 'cover' } })).toEqual({
      fit: 'cover',
      scale: 1,
      offsetX: 0,
      offsetY: 0,
    })
    expect(resolveClipFraming({ framing: { scale: Number.NaN, offsetX: 0.2 } })).toEqual({
      fit: 'contain',
      scale: 1,
      offsetX: 0.2,
      offsetY: 0,
    })
  })

  it('clamps an out-of-range scale into the preview range', () => {
    expect(resolveClipFraming({ framing: { scale: 99 } }).scale).toBe(4)
    expect(resolveClipFraming({ framing: { scale: 0.01 } }).scale).toBe(0.25)
  })
})

describe('clampFramingScale', () => {
  it('clamps to the [0.25, 4] preview range and falls back to 1 for garbage', () => {
    expect(clampFramingScale(2)).toBe(2)
    expect(clampFramingScale(10)).toBe(4)
    expect(clampFramingScale(0)).toBe(0.25)
    expect(clampFramingScale(Number.NaN)).toBe(1)
  })
})
