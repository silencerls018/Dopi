import { expect, it } from 'vitest'
import { analyzeTide } from '../../resources/music-workbench/local-player/ui/lightTide.mjs'
import { scanEdgeSilence } from './audioSilence'
import { cacheAudioWaveform } from './audioWaveformCache'
import { playbackPeaks } from './audioTidePlayback'
import { audioTidePalette } from './audioTidePalette'
import { TIDE_PALETTES } from '../../resources/music-workbench/local-player/ui/strip.mjs'

it('draws from all curated palettes using stable clip identity, independent of visible order', () => {
  const keys = Array.from({ length: 256 }, (_, index) => '音乐-' + index)
  const original = keys.map(audioTidePalette)
  expect(new Set(original)).toEqual(new Set(TIDE_PALETTES))
  expect(keys.reverse().map(audioTidePalette).reverse()).toEqual(original)
})

function recording(...channels: Float32Array[]) {
  return {
    length: channels[0].length,
    duration: channels[0].length / 8000,
    sampleRate: 8000,
    numberOfChannels: channels.length,
    getChannelData: (i: number) => channels[i],
  } as AudioBuffer
}

it('keeps transients in both channels and never trims a sound in the first or last sample', () => {
  const left = new Float32Array(64000)
  const right = new Float32Array(64000)
  left[0] = -.75
  right[right.length - 1] = .5
  const clip = recording(left, right)
  const overview = cacheAudioWaveform('blob:edges', playbackPeaks(clip), clip.duration)
  expect(overview.peaks[0][0]).toBe(.75)
  expect(overview.peaks[0].at(-1)).toBe(.5)
  expect(scanEdgeSilence(overview)).toEqual({ status: 'unchanged' })
})

it('retains stereo energy even with opposite polarity and leaves silent gaps intact', () => {
  const left = new Float32Array(64000)
  for (let i = 10000; i < 52000; i++) {
    if (i < 24000 || i >= 40000) left[i] = .4 * Math.sin(i * Math.PI / 8)
  }
  const clip = recording(left, left.map(v => -v))
  const profile = analyzeTide(clip)
  expect(profile.mid[80]).toBeGreaterThan(.8)
  expect(profile.mid[80]).toBeCloseTo(analyzeTide(recording(left)).mid[80])
  expect(profile.presence[160]).toBe(0)
  const overview = cacheAudioWaveform('blob:pause', playbackPeaks(clip), clip.duration, 0, profile)
  expect(scanEdgeSilence(overview)).toEqual({ status: 'available', start: 1.15, end: 6.68 })
})

it('bounds retained analysis and gives silent audio no sound energy', () => {
  const profile = analyzeTide(recording(new Float32Array(8000 * 200)))
  expect(Object.values(profile).reduce((bytes, band) => bytes + band.byteLength, 0)).toBeLessThanOrEqual(80 * 1024)
  for (const band of [profile.lo, profile.mid, profile.high, profile.presence]) {
    expect(band.every(value => value === 0)).toBe(true)
  }
  expect(profile.energy.every(Number.isFinite)).toBe(true)
})
