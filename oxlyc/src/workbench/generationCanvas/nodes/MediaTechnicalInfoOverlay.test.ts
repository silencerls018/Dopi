import { describe, expect, it } from 'vitest'
import { formatMediaDuration } from './mediaInfoFormat'

describe('formatMediaDuration', () => {
  it('uses a consistent clock format with centiseconds', () => {
    expect(formatMediaDuration(24.06)).toBe('00:24.06')
    expect(formatMediaDuration(61.25)).toBe('01:01.25')
    expect(formatMediaDuration(3661.5)).toBe('1:01:01.50')
  })

  it('normalizes rounding and unavailable values', () => {
    expect(formatMediaDuration(59.999)).toBe('01:00.00')
    expect(formatMediaDuration(undefined)).toBe('—')
  })
})
