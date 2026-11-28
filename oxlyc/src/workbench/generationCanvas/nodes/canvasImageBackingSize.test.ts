import { describe, expect, it } from 'vitest'
import { canvasImageBackingSize } from './canvasImageBackingSize'

describe('canvas image backing pixels', () => {
  it('keeps the previous small bitmap at its native resolution while zooming in', () => {
    expect(canvasImageBackingSize(320, 180, 4, 2, 128, 72)).toEqual({ width: 128, height: 72 })
    expect(canvasImageBackingSize(320, 180, 4, 2, 2048, 1152)).toEqual({ width: 2048, height: 1152 })
  })
  it('reduces backing pixels on zoom-out even when borrowing a larger cached bitmap', () => {
    expect(canvasImageBackingSize(320, 180, 0.25, 1.5, 2048, 1152)).toEqual({ width: 120, height: 68 })
  })
  it('keeps extreme dimensions within the bitmap and canvas budgets', () => {
    const size = canvasImageBackingSize(10000, 20000, 4, 3, 8000, 16000)
    expect(size).toEqual({ width: 2048, height: 4096 })
  })
})
