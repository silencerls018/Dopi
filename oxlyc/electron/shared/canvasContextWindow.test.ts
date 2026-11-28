import { describe, expect, it } from 'vitest'
import { assertCanvasContextWindow, canvasContextWindow } from './canvasContextWindow'

describe('native context capabilities', () => {
  it('preserves advertised extended tiers independently of the default input limit', () => {
    expect(canvasContextWindow([1_000_000, 300_000, 600_000, 300_000, '512K', -1, 1.5], 300_000, 300_000)).toEqual({
      contextWindow: { options: [300_000, 600_000, 1_000_000], defaultTokens: 300_000, maxTokens: 300_000 },
    })
    expect(canvasContextWindow(undefined, 512_000, 512_000)).toEqual({ contextWindow: { options: [], maxTokens: 512_000 } })
    expect(canvasContextWindow(undefined)).toEqual({})
  })
  it('rejects explicit unsupported tiers instead of silently applying the native default', () => {
    expect(() => assertCanvasContextWindow({}, undefined)).not.toThrow()
    expect(() => assertCanvasContextWindow(canvasContextWindow([300_000, 1_000_000]), 1_000_000)).not.toThrow()
    expect(() => assertCanvasContextWindow(canvasContextWindow([], undefined, 1_000_000), 1_000_000)).toThrow('本轮未发送')
  })
})
