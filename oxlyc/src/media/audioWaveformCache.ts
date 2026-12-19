import type { TideProfile } from '../../resources/music-workbench/local-player/ui/lightTide.mjs'
export type AudioWaveformPeaks = { peaks: Float32Array[]; duration: number; timingPadding?: number; tide?: TideProfile }
export const AUDIO_WAVEFORM_CACHE_LIMIT = 24
export const AUDIO_WAVEFORM_POINT_LIMIT = 1024
const cache = new Map<string, AudioWaveformPeaks>()
export function cachedAudioWaveform(url: string): AudioWaveformPeaks | undefined {
  const value = cache.get(url)
  if (value) { cache.delete(url); cache.set(url, value) }
  return value
}
export function cacheAudioWaveform(url: string, peaks: number[][], duration: number, timingPadding = 0, tide?: TideProfile): AudioWaveformPeaks {
  // One volume envelope keeps the overview mirrored around its centerline, even for panned stereo.
  const channels = peaks.slice(0, 2)
  const length = Math.min(AUDIO_WAVEFORM_POINT_LIMIT, Math.max(0, ...channels.map(channel => channel.length)))
  const envelope = Float32Array.from({ length }, (_, index) => Math.max(0, ...channels.map(channel => Math.abs(channel[index] || 0))))
  const value = { peaks: [envelope], duration, timingPadding, tide }
  if (url.length > 8192 || url.startsWith('blob:')) return value
  cache.delete(url); cache.set(url, value)
  while (cache.size > AUDIO_WAVEFORM_CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  return value
}
