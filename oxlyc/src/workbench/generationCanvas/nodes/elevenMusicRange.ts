export type MusicRange = [number, number]
export type RangeHandle = 'start' | 'end' | 'move'
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))

// Use the request's integer milliseconds. A drag moves just the chosen edge, or
// slides the entire selection when the user grabs the bar underneath the wave.
export function moveMusicRange(
  range: MusicRange,
  edge: RangeHandle,
  delta: number,
  duration: number,
  min: number,
  max: number,
): MusicRange {
  const total = Math.floor(duration * 1000)
  const minMs = Math.min(total, Math.round(min * 1000))
  const maxMs = Math.min(total, Math.round(max * 1000))
  const change = Math.round(delta * 1000)
  const start = clamp(Math.round(range[0] * 1000), 0, total - minMs)
  const end = clamp(Math.round(range[1] * 1000), minMs, total)
  if (edge === 'start') return [clamp(start + change, Math.max(0, end - maxMs), end - minMs) / 1000, end / 1000]
  if (edge === 'end') return [start / 1000, clamp(end + change, start + minMs, Math.min(total, start + maxMs)) / 1000]
  const length = clamp(end - start, minMs, maxMs)
  const next = clamp(start + change, 0, total - length)
  return [next / 1000, (next + length) / 1000]
}
