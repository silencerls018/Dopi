import type { AudioWaveformPeaks } from './audioWaveformCache'

export type SilenceScan =
  | { status: 'available'; start: number; end: number }
  | { status: 'silent' | 'unchanged' | 'unavailable' }

// Below one 16-bit PCM step. A breath, fade or room tone should usually stop the scan.
const SILENCE_PEAK = 0.00001
const MIN_SILENCE_SECONDS = 0.35

/** Only inspect the outer bins of the unscaled envelope. Never cut into a bin containing sound. */
export function scanEdgeSilence(value: AudioWaveformPeaks): SilenceScan {
  const { peaks: [peaks], duration, timingPadding = 0 } = value
  if (!peaks?.length || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(timingPadding)) {
    return { status: 'unavailable' }
  }
  let first = 0, last = peaks.length
  while (first < last && peaks[first] <= SILENCE_PEAK) first++
  if (first === last) return { status: 'silent' }
  while (last > first && peaks[last - 1] <= SILENCE_PEAK) last--

  const step = duration / peaks.length
  const leading = first * step - timingPadding
  const trailing = (peaks.length - last) * step - timingPadding
  const start = leading >= MIN_SILENCE_SECONDS ? Math.floor((leading - 0.1) * 1000) / 1000 : 0
  const end = trailing >= MIN_SILENCE_SECONDS ? Math.ceil((duration - trailing + 0.18) * 1000) / 1000 : duration
  return start || end < duration ? { status: 'available', start, end } : { status: 'unchanged' }
}
