import { describe, expect, it } from 'vitest'
import { beatDuration, diversions, idleStory, playTogether, stillBeat, stories, tapStory, type PetStory, type PlayMemory } from './petStories'
import { petWords } from './petWords'

describe('pet vignettes', () => {
  it('keeps a large pat target and recognises either hand and the shoes', () => {
    expect([.2, .5, .8].map(x => tapStory(x, .35))).toEqual(['pat', 'pat', 'pat'])
    expect([.2, .5, .8].map(x => tapStory(x, .6))).toEqual(['highFive', 'pat', 'highFive'])
    expect(tapStory(.5, .9)).toBe('toeTap')
  })

  it('keeps butterfly contact and the short diversions on their original clock inside long sessions', () => {
    for (const name of ['butterfly', 'butterflyPortrait'] as const) {
      const flight = stories[name].filter(b => b.accent === 'butterfly')
      expect(flight.reduce((ms, b) => ms + beatDuration(name, b, true), 0)).toBe(3500)
    }
    for (const name of Object.keys(diversions) as (keyof typeof diversions)[]) {
      const scene = diversions[name]
      expect(scene.length).toBeGreaterThanOrEqual(5)
      expect(scene.reduce((ms, b) => ms + beatDuration(name, b, true), 0)).toBeLessThan(9000)
    }
  })

  it('keeps snacks and pat rewards independent, resets after a gift, and forgets old pats', () => {
    const memory: PlayMemory = {}
    expect(playTogether('pat', memory, 50000)).toBe('pat')
    expect(playTogether('berry', memory, 51000)).toBe('berry')
    expect(playTogether('pat', memory, 52000)).toBe('pat')
    expect(playTogether('pat', memory, 53000)).toBe('gift')
    expect(memory.pats).toBe(0)
    expect(playTogether('pat', memory, 55000)).toBe('pat')
    expect(playTogether('pat', memory, 56000)).toBe('pat')
    expect(playTogether('pat', memory, 101000)).toBe('pat')
    expect(memory.pats).toBe(1)
  })

  it('shares the third snack and regains appetite after a break', () => {
    const memory = {}
    expect([1, 2, 3, 4, 52].map(t => playTogether('berry', memory, 1000 * t)))
      .toEqual(['berry', 'berry', 'full', 'full', 'berry'])
  })

  it('remembers berries during ordinary walks but not after long absences', () => {
    const memory = {}
    expect([0, 95000, 210000, 270000, 870000, 920000].map(t => playTogether('berry', memory, t)))
      .toEqual(['berry', 'berry', 'full', 'berry', 'berry', 'berry'])
  })

  it('uses time and location and skips the last spontaneous choice', () => {
    const choices = (home: boolean, hour: number, previous?: PetStory) =>
      Array.from({ length: 100 }, (_, i) => idleStory(home, hour, previous, i / 100))
    expect(choices(true, 7)).toContain('wake')
    expect(choices(true, 23)).toContain('night')
    expect(choices(true, 13)).toContain('doze')
    expect(choices(true, 15)).toContain('water')
    expect(choices(false, 8)).not.toContain('water')
    expect(choices(true, 10, 'butterfly')).not.toContain('butterfly')
    expect(choices(true, 12)).not.toContain('night')
  })

  it('keeps one flight through the landing, anticipation and sneeze', () => {
    let elapsed = 0
    const flight = stories.butterfly.filter(b => b.accent === 'butterfly')
    for (const b of flight) {
      if (b.pose === 'nose') expect(elapsed <= 1450 && elapsed + b.ms > 1450).toBe(true)
      if (b.pose === 'sneeze') expect(elapsed).toBe(2655)
      elapsed += b.ms
    }
    expect(elapsed).toBe(3500)
  })

  it('offers a still pose and localized dialogue for every scene', () => {
    for (const name of Object.keys(stories) as PetStory[]) {
      const still = stillBeat(name)
      expect(stories[name].some(b => b.pose === still.pose)).toBe(true)
      expect(still.accent).toBeUndefined()
      expect(still.effect).toBeUndefined()
      for (const { line, ms } of stories[name]) {
        expect(ms).toBeGreaterThan(0)
        if (line) for (const language of ['zh-CN', 'en']) expect(petWords(language)[line].length).toBeGreaterThan(0)
      }
    }
  })
})
