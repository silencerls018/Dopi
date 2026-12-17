import { describe, expect, it } from 'vitest'
import { gnawBeats, snacks, tugLines } from './petGnaw'

describe('gnawing a card', () => {
  it.each(snacks)('ends both %s routines with exactly three more grips of three bites', snack => {
    for (const quick of [false, true]) {
      const beats = gnawBeats(snack, undefined, quick)
      const hits = beats.filter(b => b.phase === 'chomp')
      const regular = quick ? { sneak: 3, crunch: 4, gulp: 3, heart: 3 } : { sneak: 15, crunch: 21, gulp: 14, heart: 16 }
      expect(hits).toHaveLength(regular[snack] + 9)
      expect(beats.filter(b => b.phase === 'dash')).toHaveLength(quick ? 3 : 6)
      expect(beats.filter(b => b.flurry).map(b => b.phase)).toEqual(
        Array(3).fill(['dash', 'open', 'chomp', 'open', 'chomp', 'open', 'chomp']).flat(),
      )
      const finale = beats.slice(beats.findIndex(b => b.flurry))
      expect(finale.filter(b => b.phase === 'chomp')).toHaveLength(9)
      expect(finale.filter(b => b.flurry).every(b => b.ms >= 150)).toBe(true)
      expect(finale.at(-1)?.phase).toBe('release')
    }
  })

  it.each(snacks)('%s alternates open and closed mouths in four readable chapters', snack => {
    const beats = gnawBeats(snack)
    const duration = beats.reduce((ms, beat) => ms + beat.ms, 0)
    expect(duration).toBeGreaterThanOrEqual(19000)
    expect(duration).toBeLessThan(24000)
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
      expect(lines.size).toBe(6)
      expect(lines.has(tugLines[snack][language])).toBe(false)
    }
  })

  it.each(snacks)('takes a leisurely %s snack, saving the single aside until the end', snack => {
    const beats = gnawBeats(snack, undefined, true)
    expect(beats.filter(b => b.phase === 'chomp').length).toBeGreaterThanOrEqual(3)
    expect(beats.filter(b => b.line).map(b => b.phase)).toEqual(['taste'])
    expect(beats.at(-3)?.phase).toBe('swallow')
    expect(beats.at(-1)?.phase).toBe('release')
    const duration = beats.reduce((ms, beat) => ms + beat.ms, 0)
    expect(duration).toBeGreaterThan(14000)
    expect(duration).toBeLessThan(20000)
    for (const [i, bite] of beats.entries()) {
      expect(bite.rise).toBeGreaterThanOrEqual(0)
      expect(bite.rise).toBeLessThanOrEqual(12)
      if (bite.phase !== 'chomp') continue
      expect(beats[i - 1]).toMatchObject({ phase: 'open', rise: bite.rise })
      if (bite.flurry) continue
      expect(beats[i - 1].ms).toBeGreaterThanOrEqual(420)
      expect(bite.ms).toBeGreaterThanOrEqual(480)
      expect(beats[i + 1].rise).toBe(bite.rise)
      expect(beats[i + 1].ms).toBeGreaterThanOrEqual(760)
    }
  })

  it('acts out four different snacks without relying on captions', () => {
    const [sneak, crunch, gulp, heart] = snacks.map(snack => gnawBeats(snack, undefined, true))
    expect(sneak.filter(b => b.phase === 'watch')).toHaveLength(2)
    expect(crunch.filter(b => b.phase === 'chomp' && !b.flurry).map(b => b.rise)).toEqual([0, 4, 8, 12])
    expect(gulp.filter(b => b.phase === 'open' && !b.flurry).every(b => b.ms >= 700)).toBe(true)
    expect(heart.filter(b => b.phase === 'nuzzle')).toHaveLength(2)
  })

  it('uses separate first lines for a new picture and a video, then tells the taste story', () => {
    for (const kind of ['image', 'video'] as const) {
      const beats = gnawBeats('sneak', kind)
      expect(beats.find(beat => beat.line)?.line?.[0]).toMatch(kind === 'image' ? /图/ : /帧/)
      expect(beats.some(beat => beat.face === 'worried' && beat.line?.[0].includes('苦'))).toBe(true)
    }
  })
})
