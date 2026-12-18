import { expect, it } from 'vitest'
import { scanEdgeSilence } from './audioSilence'
import { cacheAudioWaveform, cachedAudioWaveform } from './audioWaveformCache'
import { stripPeaks } from './audioStripWaveform'

it('preserves low-level audio at either end, including signals in the other stereo channel', () => {
  const clip = cacheAudioWaveform('quiet', [[0, 0, .85, 0, .02], [-.00003, 0, 0, 0, 0]], 5)
  expect(scanEdgeSilence(clip)).toEqual({ status: 'unchanged' })
})

it('only removes long outer silences, rounds outwards and keeps both sides of a pause', () => {
  const clip = cacheAudioWaveform('two-phrases', [[0, 0, 1, 0, 0, 0, 0], [0, 0, 0, 0, -.5, 0, 0]], 4)
  expect(scanEdgeSilence(clip)).toEqual({ status: 'available', start: 1.042, end: 3.038 })
  const brief = cacheAudioWaveform('brief', [[0, .5, 0, 0]], 1)
  expect(scanEdgeSilence(brief)).toEqual({ status: 'available', start: 0, end: .68 })
})

it('applies timing uncertainty to cached waveforms and skips incomplete channel data', () => {
  cacheAudioWaveform('padded', [[0, 1, 0]], 3, .125)
  expect(scanEdgeSilence(cachedAudioWaveform('padded')!)).toEqual({ status: 'available', start: .775, end: 2.305 })
  expect(scanEdgeSilence(cacheAudioWaveform('surround', [[0, 1, 0]], 3, Infinity))).toEqual({ status: 'unavailable' })
  expect(scanEdgeSilence(cacheAudioWaveform('silent', [[0, 0]], 9))).toEqual({ status: 'silent' })
  expect(scanEdgeSilence(cacheAudioWaveform('empty', [[]], 0))).toEqual({ status: 'unavailable' })
})

it('shows quiet parts without inventing peaks in silence or dropping the last transient', () => {
  const source = Float32Array.from([0, 0, 0, .02, 0, 0, 0, 0, -1])
  const small = stripPeaks(source, 4)
  expect(small[0]).toBe(0)
  expect(small[1]).toBeGreaterThan(.06)
  expect(small[2]).toBe(0)
  expect(small[3]).toBe(1)
  expect(stripPeaks(source, 18)[17]).toBe(1)
  expect(source[3]).toBeCloseTo(.02)
})
