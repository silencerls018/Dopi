import { describe, expect, it } from 'vitest'
import { moveMusicRange } from './elevenMusicRange'

describe('music selection on the waveform', () => {
  it('uses exact milliseconds, keeps the other edge and respects the reference limit', () => {
    expect(moveMusicRange([15, 37], 'start', -12, 37.72, 0.05, 30)).toEqual([7, 37])
    expect(moveMusicRange([15, 37], 'end', 1, 37.7206, 0.05, 30)).toEqual([15, 37.72])
    expect(moveMusicRange([15, 37], 'end', -40, 37.72, 0.05, 30)).toEqual([15, 15.05])
    expect(moveMusicRange([15, 37], 'start', 0.0176, 37.72, 0.05, 30)).toEqual([15.018, 37])
  })
  it('slides a full length selection without stretching or truncating it', () => {
    expect(moveMusicRange([0, 30], 'move', 20, 37.72, 0.05, 30)).toEqual([7.72, 37.72])
    expect(moveMusicRange([7.72, 37.72], 'move', -9, 37.72, 0.05, 30)).toEqual([0, 30])
  })
  it('respects the three second replacement minimum without inventing audio', () => {
    expect(moveMusicRange([4, 12], 'start', 100, 60, 3, 60)).toEqual([9, 12])
    expect(moveMusicRange([0, 2], 'end', 3, 2, 3, 2)).toEqual([0, 2])
  })
})
