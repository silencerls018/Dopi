import { describe, expect, it, vi } from 'vitest'
import { nearFriend, rompStories } from './petRomp'
import { rompMovement } from './petRompPartner'
import type { RompStage } from './petRompPath'

const center = { x: 315, y: 246 }
const dog = { animal: 'dog' as const, feet: { x: 309, y: 280 }, half: 41, height: 68, element: {} as HTMLElement }
const cat = { animal: 'cat' as const, feet: { x: 397, y: 272 }, half: 33, height: 52, element: {} as HTMLElement }

describe('choosing a companion at pointer release', () => {
  it('respects a deliberate hit, even when the other companion is closer to her body', () => {
    expect(nearFriend({ x: 383, y: 248 }, center, [dog, cat], true, 294)).toBe(cat)
    expect(nearFriend(center, center, [cat, dog], false, 98)).toBe(dog)
  })

  it('does not turn a normal node inspection or a distant drop into a game', () => {
    expect(nearFriend(center, center, [cat], true, 98)).toBeUndefined()
    expect(nearFriend(center, center, [cat], false, 98)).toBe(cat)
    const far = { x: 110, y: 160 }
    expect(nearFriend(far, far, [dog, cat], false, 294)).toBeUndefined()
  })

  it('can reach an animal with her shoulder at three times scale', () => {
    const hand = { x: 159, y: 209 }, body = { x: 193, y: 246 }
    expect(nearFriend(hand, body, [dog], false, 98)).toBeUndefined()
    expect(nearFriend(hand, body, [dog], false, 294)).toBe(dog)
  })
})

describe('companion games', () => {
  const open: RompStage = { feet: center, head: true, side: 1, chase: { x: 475, y: center.y } }
  const narrow = { ...open, head: false, chase: undefined }
  it('saves the first climb until there is space for it', () => {
    const choose = rompStories('cat')
    const quiet = Array.from({ length: 7 }, () => choose(narrow))
    expect(quiet.sort()).toEqual(['copycat', 'kiss', 'mess', 'nap', 'peekaboo', 'pollen', 'wrestle'])
    expect(choose(open)).toBe('hat')
    expect(choose(open)).toBe('tag')
  })

  it('shows a complete repertoire per friend without consecutive repeats', () => {
    for (const choose of [rompStories('cat'), rompStories('dog')]) {
      const games = Array.from({ length: 36 }, () => choose(open))
      expect(games[0]).toBe('hat')
      for (let i = 0; i < games.length; i += 9) expect(new Set(games.slice(i, i + 9)).size).toBe(9)
      expect(games.some((game, i) => game === games[i - 1])).toBe(false)
    }
  })

  it.each(['cat', 'dog'] as const)('reserves climbs and chases for a drag, even after repeated %s encounters', animal => {
    const choose = rompStories(animal)
    const games = Array.from({ length: 9 }, () => choose(open, true))
    const greetings = animal === 'cat' ? ['copycat', 'peekaboo', 'pollen'] : ['audition', 'snapshot', 'twins']
    for (let i = 0; i < games.length; i += 3) expect(games.slice(i, i + 3).sort()).toEqual(greetings)
    expect(games.some((game, i) => game === games[i - 1])).toBe(false)
    expect(choose(open)).toBe('hat')
  })

  it('puts the animal down before handing control back, including a cancelled jump', () => {
    const cancel = vi.fn()
    const el = { dataset: {}, animate: () => ({ cancel }) } as unknown as HTMLElement
    const partner = { place: vi.fn(), act: vi.fn(), done: vi.fn() }
    const scene = rompMovement(el, partner, center, 'cat', false)
    scene.move({ x: 300, y: 55 }, 430, 18)
    scene.release(cat.feet)
    expect(cancel).toHaveBeenCalledOnce()
    expect(partner.place).toHaveBeenLastCalledWith(cat.feet)
    expect(partner.done).toHaveBeenCalledOnce()
    expect(partner.place.mock.invocationCallOrder.at(-1)!).toBeLessThan(partner.done.mock.invocationCallOrder[0])
    expect(el.dataset.rompPartner).toBeUndefined()
  })
})
