export const WORK_DOT_STYLES = ['wave', 'ripple', 'orbit', 'heart', 'nova', 'rain', 'equalizer', 'spiral', 'sparkle', 'breathe', 'checker'] as const
export type WorkDotStyle = typeof WORK_DOT_STYLES[number]
export type WorkDotPreference = {
  enabled: boolean
  mode: 'default' | 'pattern'
  style: WorkDotStyle | 'custom'
  speed: number
  shape: 'round' | 'square'
  customPattern: string
  customMotion: WorkDotStyle
}
export const DEFAULT_WORK_DOTS: WorkDotPreference = {
  enabled: true, mode: 'default', style: 'wave', speed: 1, shape: 'round',
  customPattern: '0111011111111110111000100', customMotion: 'ripple',
}
export function normalizeWorkDots(value: unknown): WorkDotPreference {
  const input = (value && typeof value === 'object' ? value : {}) as Partial<WorkDotPreference>
  const style = input.style === 'custom' || WORK_DOT_STYLES.includes(input.style as WorkDotStyle) ? input.style! : DEFAULT_WORK_DOTS.style
  // Older installs persisted wave even when only speed or shape was changed.
  // A different saved pattern is an explicit selection we can carry forward.
  const selected = input.mode === 'pattern' || (input.mode === undefined && style !== DEFAULT_WORK_DOTS.style)
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : true,
    mode: selected ? 'pattern' : 'default',
    style,
    speed: typeof input.speed === 'number' && Number.isFinite(input.speed) ? Math.min(2, Math.max(0.5, input.speed)) : 1,
    shape: input.shape === 'square' ? 'square' : 'round',
    customPattern: typeof input.customPattern === 'string' && /^[01]{25}$/.test(input.customPattern) ? input.customPattern : DEFAULT_WORK_DOTS.customPattern,
    customMotion: WORK_DOT_STYLES.includes(input.customMotion as WorkDotStyle) ? input.customMotion! : 'ripple',
  }
}

export function hasWorkPattern({ mode, style, customPattern }: WorkDotPreference): boolean {
  return mode === 'pattern' && (style !== 'custom' || customPattern.includes('1'))
}

const perimeter = [0, 1, 2, 3, 4, 9, 14, 19, 24, 23, 22, 21, 20, 15, 10, 5]
const spiral = [...perimeter, 6, 7, 8, 13, 18, 17, 16, 11, 12]
const heart = '0101011111111110111000100'
const smallHeart = '0000001010011100010000000'

// Pick a representative frame for each thumbnail. The actual animations keep
// their original timing, even when a still would otherwise be just a single dot.
export const WORK_DOT_POSTER_FRAMES: Partial<Record<WorkDotStyle, number>> = {
  wave: 6, ripple: 2, orbit: 2, spiral: 10, breathe: 4,
}

/** Sixteen discrete frames. No progress value or runtime timer is involved. */
export function workDotFrames(style: WorkDotStyle, mask = '1'.repeat(25)): boolean[][] {
  return Array.from({ length: 16 }, (_, frame) => Array.from({ length: 25 }, (_, index) => {
    if (mask[index] !== '1') return false
    const x = index % 5, y = Math.floor(index / 5)
    const distance = Math.max(Math.abs(x - 2), Math.abs(y - 2))
    switch (style) {
      case 'wave': return (x + y + frame) % 8 < 3
      case 'ripple': return distance === Math.floor(frame / 2) % 3
      case 'orbit': return perimeter.includes(index) && (perimeter.indexOf(index) - frame + 16) % 16 < 4
      case 'breathe': return distance <= [0, 1, 2, 2, 2, 1, 0, -1][Math.floor(frame / 2)]
      case 'checker': return (x + y + Math.floor(frame / 4)) % 2 === 0
      case 'rain': return (y - Math.floor(frame / 2) - x * 2 + 15) % 5 < 2
      case 'equalizer': return 4 - y < 1 + Math.round((Math.sin(frame * Math.PI / 8 + x * 1.7) + 1) * 1.8)
      case 'spiral': return (spiral.indexOf(index) - Math.floor(frame * 25 / 16) + 25) % 25 < 6
      case 'sparkle': return (index * 7 + frame * 3) % 16 < 4
      case 'heart': return (frame === 4 || frame === 5 || frame === 8 ? smallHeart : heart)[index] === '1'
      case 'nova': {
        const axis = x === 2 || y === 2
        if (frame < 4 || frame >= 14) return axis || distance <= 1
        if (frame < 7 || frame >= 11) return axis
        return Math.abs(x - 2) + Math.abs(y - 2) <= 1
      }
    }
  }))
}

export function workDotSequences(frames: boolean[][]): string[] {
  return Array.from({ length: 25 }, (_, index) => frames.map((frame) => frame[index] ? '1' : '0').join(''))
}
export function workDotKeyframes(sequences: string[]): string {
  return [...new Set(sequences)].map((sequence) =>
    `@keyframes crew-dot-${sequence}{${[...sequence].map((bit, index) => `${index * 100 / sequence.length}%{opacity:${bit === '1' ? 1 : 0.12}}`).join('')}100%{opacity:${sequence[0] === '1' ? 1 : 0.12}}}`,
  ).join('')
}
