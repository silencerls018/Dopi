import { describe, expect, it } from 'vitest'
import { isUpstreamConnectionError } from './directTextFallback'

describe('isUpstreamConnectionError', () => {
  it.each([
    'Connection error.',
    'connect ECONNREFUSED 127.0.0.1:8787',
    'TypeError: fetch failed',
    'WinError 10054',
  ])('recognizes Hermes availability failures so oxlyc can use its direct model path: %s', (message) => {
    expect(isUpstreamConnectionError(new Error(message))).toBe(true)
  })

  it('does not hide non-network Hermes failures', () => {
    expect(isUpstreamConnectionError(new Error('Hermes returned invalid JSON'))).toBe(false)
  })
})
