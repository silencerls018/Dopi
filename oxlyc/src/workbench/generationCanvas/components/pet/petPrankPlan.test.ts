import { describe, expect, it } from 'vitest'
import { damagePlan, prankBeats, prankClock, prankStories, type Prank } from './petPrankPlan'

describe('quiet canvas mischief', () => {
  it('uses uninterrupted idle time across all four milestones and resets on input', () => {
    let t = 0
    const clock = prankClock(() => t)
    for (const [start, name] of [[90000, 'small'], [180000, 'chain'], [300000, 'chaos'],
      [600000, 'late'], [900000, 'late']] as const) {
      t = start - 1
      expect(clock.due()).toBeUndefined()
      t++
      expect(clock.due()).toBe(name)
      clock.played()
      expect(clock.due()).toBeUndefined()
    }
    clock.reset()
    t += 89999
    expect(clock.due()).toBeUndefined()
    t += 240000
    expect(clock.due()).toBe('chaos')
    clock.played()
    t += 4500
    expect(clock.due()).toBeUndefined()
  })

  it('uses a single impact, different scripts and a full set of surprises before repeating', () => {
    for (const roll of [0, .2, .49, .72, .999]) {
      const next = prankStories(() => roll)
      const stories = Array.from({ length: 6 }, () => next('chaos'))
      expect(new Set(stories).size).toBe(6)
      expect(next('chaos')).not.toBe(stories[stories.length - 1])
      for (const name of [...stories, 'nap'] as Prank[]) {
        const beats = prankBeats(name, true)
        expect(beats.filter(b => b.impact)).toHaveLength(1)
        expect(beats.some(b => b.words?.every(Boolean))).toBe(true)
        const type = damagePlan('chaos', name, () => roll)
        const effects = Array.from({ length: 14 }, (_, i) => type(i))
        expect(effects.slice(0, 2)).toContain('glass')
        expect(new Set(effects)).toEqual(new Set(['glass', 'tear', 'tilt', 'fall', 'hang', 'squash', 'melt', 'stack', 'flip', 'bite', 'hide']))
      }
    }
  })

  it('does not start a second identical scene at a change in intensity', () => {
    for (const roll of [0, .33, .6, .96]) {
      const next = prankStories(() => roll)
      const list = [next('small'), next('chain'), next('chaos'), next('late'), next('late')]
      expect(list.every((s, i) => i === 0 || s !== list[i - 1])).toBe(true)
    }
  })
})
