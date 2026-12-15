import { describe, expect, it } from 'vitest'
import { gnawBeats, snacks, tugLines } from './petGnaw'

describe('gnawing a card', () => {
  it.each(snacks)('%s alternates open and closed mouths in four readable chapters', snack => {
    const beats = gnawBeats(snack)
    const duration = beats.reduce((ms, beat) => ms + beat.ms, 0)
    expect(duration).toBeGreaterThanOrEqual(15000)
    expect(duration).toBeLessThan(20000)
    expect(beats[0].phase).toBe('climb')
    expect(beats.at(-1)?.phase).toBe('release')
    const chomps = beats.filter(beat => beat.phase === 'chomp')
    expect(chomps.length).toBeGreaterThanOrEqual(14)
    expect(beats.filter(beat => beat.phase === 'open')).toHaveLength(chomps.length)
    for (const [i, beat] of beats.entries()) {
      if (beat.phase !== 'chomp') continue
      expect(beats[i - 1]).toMatchObject({ phase: 'open', rise: beat.rise, line: beat.line })
    }
    expect(beats.filter(beat => beat.phase === 'open' && beat.face === 'stars').length).toBeGreaterThanOrEqual(4)
    for (const language of [0, 1]) {
      const lines = new Set(beats.flatMap(beat => beat.line ? [beat.line[language]] : []))
      expect(lines.size).toBe(5)
      expect(lines.has(tugLines[snack][language])).toBe(false)
    }
  })

  it('uses separate first lines for a new picture and a video, then tells the taste story', () => {
    for (const kind of ['image', 'video'] as const) {
      const beats = gnawBeats('sneak', kind)
      expect(beats.find(beat => beat.line)?.line?.[0]).toMatch(kind === 'image' ? /图/ : /帧/)
      expect(beats.some(beat => beat.face === 'worried' && beat.line?.[0].includes('苦'))).toBe(true)
    }
  })
})
