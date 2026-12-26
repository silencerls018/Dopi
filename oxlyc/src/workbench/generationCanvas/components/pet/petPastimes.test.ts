import { describe, it, expect } from 'vitest'
import { createPastimes, pastimeKinds, pastimeReply, pastimeRound } from './petPastimes'

describe('independent play', () => {
  it('uses every game before refilling, including for fixed random sources', () => {
    for (const value of [0, .35, .85, .9999]) {
      const next = createPastimes(() => value)
      let last: string | undefined
      for (let round = 0; round < 4; round++) {
        const names = pastimeKinds.map(() => next().kind)
        expect(new Set(names)).toEqual(new Set(pastimeKinds))
        expect(names[0]).not.toBe(last)
        last = names.at(-1)
      }
    }
  })

  it('answers a tap with a distinct short ending for every game, without flipping the prop', () => {
    const replies = new Set<string>()
    for (const kind of pastimeKinds) {
      const { beats } = pastimeReply(kind, true)
      expect(beats.every(b => b.left && b.ms >= 200)).toBe(true)
      expect(beats.reduce((duration, b) => duration + b.ms, 0)).toBeLessThan(7000)
      expect(beats.at(-1)?.memoryLine?.every(Boolean)).toBe(true)
      expect(pastimeReply(kind, false).beats.every(b => !b.left)).toBe(true)
      replies.add(beats.map(b => b.pose).join(' '))
    }
    expect(replies.size).toBe(pastimeKinds.length)
  })

  it.each(pastimeKinds)('keeps %s for six variations with three localized outcomes', kind => {
    const scripts = new Set<string>()
    const lines = new Set<string>()
    for (let round = 0; round < 6; round++) {
      const result = pastimeRound(kind, round, () => .2)
      expect(result.kind).toBe(kind)
      const { beats } = result
      expect(beats.length).toBeGreaterThanOrEqual(5)
      expect(beats.every(({ pose, left, ms }, i) => left && ms >= 180 && pose !== beats[i - 1]?.pose)).toBe(true)
      expect(beats.slice(0, -1).every(beat => !beat.memoryLine)).toBe(true)
      const line = beats.at(-1)?.memoryLine
      expect(line?.every(s => s.length > 0)).toBe(true)
      lines.add(line![0])
      scripts.add(beats.map(b => b.pose).join(' '))
    }
    expect(scripts.size).toBe(6)
    expect(lines.size).toBe(3)
  })

  it.each(pastimeKinds)('keeps %s unhurried and bounded throughout ten minutes', kind => {
    for (const random of [() => 0, () => .99999]) {
      for (let round = 0; round < 50; round++) {
        const { beats } = pastimeRound(kind, round, random)
        const ms = beats.reduce((sum, beat) => sum + beat.ms, 0)
        expect(ms).toBeGreaterThanOrEqual(12000)
        expect(ms).toBeLessThanOrEqual(24000)
        expect(beats.filter(beat => beat.ms >= 1600).length).toBeGreaterThanOrEqual(3)
      }
    }
  })
})
