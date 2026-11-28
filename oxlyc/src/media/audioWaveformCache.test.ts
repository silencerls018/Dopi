import { expect, it } from 'vitest'
import { cacheAudioWaveform, cachedAudioWaveform, AUDIO_WAVEFORM_CACHE_LIMIT } from './audioWaveformCache'
it('bounds retained waveform data and evicts least-recently-used entries', () => {
  const source = [Array(4096).fill(.25), Array(4096).fill(-.5), Array(4096).fill(1)]
  const value = cacheAudioWaveform('first', source, 30)
  expect(value.peaks.map(channel => channel.byteLength)).toEqual([4096])
  expect(value.peaks[0][0]).toBe(.5)
  for (let index = 1; index < AUDIO_WAVEFORM_CACHE_LIMIT; index++) cacheAudioWaveform(`clip-${index}`, [[.1]], 1)
  expect(cachedAudioWaveform('first')).toBe(value)
  cacheAudioWaveform('next', [[.2]], 1)
  expect(cachedAudioWaveform('clip-1')).toBeUndefined()
  expect(cachedAudioWaveform('first')).toBe(value)
  cacheAudioWaveform('blob:temporary', [[1]], 1)
  expect(cachedAudioWaveform('blob:temporary')).toBeUndefined()
})
it('uses both stereo channels to form a symmetric volume envelope', () => {
  expect([...cacheAudioWaveform('stereo', [[.25, -.75, 0], [-.5, .25, .125]], 3).peaks[0]])
    .toEqual([.5, .75, .125])
})
