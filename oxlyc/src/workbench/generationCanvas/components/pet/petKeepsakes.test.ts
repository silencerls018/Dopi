import { afterEach, expect, it, vi } from 'vitest'
import { petPost, type Drawing, type PetLetter } from './petPost'
import { changeDisplay, keepsakeId, memoryOf, ornament, readKeepsakes, readyStory, updateNote } from './petKeepsakes'
import { letters } from './petLetters'
import { afterstory } from './petAfterstories'
import { roomForProp } from './petGarden'
import { peekGame } from './petPeekGame'

const day = '2026-12-15'
const flower = { kind: 'lantern', variant: 1, heart: false } as const
const star = { ...flower, variant: 0 } as const
const all = (Object.keys(letters) as Drawing['kind'][]).flatMap(kind =>
  ([0, 1] as const).map(variant => ({ kind, variant, heart: true })))
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('each of the 18 drawings has a distinct bilingual follow-up with two remembered actions', () => {
  for (const lang of [0, 1] as const) {
    const topics = new Set<string>()
    for (const page of all) {
      const event = afterstory(page)
      topics.add(event.question[lang])
      expect(event.poses[0]).not.toBe(event.poses[1])
      expect(event.replies[0][lang]).not.toBe(event.replies[1][lang])
      for (const choice of [0, 1] as const) {
        const journal = changeDisplay(all, readKeepsakes(all), page, day)
        expect(readyStory(page, journal, day)).toBeUndefined()
        expect(readyStory(page, journal, '2026-12-18')).toBe(page)
        const played = updateNote(journal, page)
        expect(readyStory(page, played, day)).toBe(page)
        const answered = updateNote(played, page, choice)
        expect(memoryOf(page, answered)).toEqual({ pose: event.poses[choice], line: event.replies[choice], choice: event.choices[choice] })
        expect(readyStory(page, answered, '2026-12-18')).toBeUndefined()
        expect(updateNote(answered, page, 1)).toBe(answered)
      }
    }
    expect(topics.size).toBe(18)
  }
})

it('persists only recognized choices for owned pictures and respects putting a prop away', () => {
  const pages = [flower, star]
  const journal = readKeepsakes(pages, JSON.parse('{"pinned":"absent","notes":{"lantern-1":{"since":"2026-12-15","choice":0,"title":"private"},"lantern-0":{"since":"2026-12-15","choice":7},"dream-0":{"since":"2026-12-15"},"__proto__":{}}}'))
  expect(journal).toEqual({ notes: { 'lantern-1': { since: day, choice: 0 }, 'lantern-0': { since: day } } })
  expect(ornament(pages, journal)).toBe(flower)
  expect(memoryOf(star, journal)).toBeUndefined()
  const pinned = changeDisplay(pages, journal, star, day)
  expect(ornament(pages, pinned)).toBe(star)
  const hidden = changeDisplay(pages, pinned, star, day)
  expect(ornament(pages, readKeepsakes(pages, hidden))).toBeUndefined()
  expect(memoryOf(flower, hidden)?.pose).toBe('nose')
})

it('does not invent events on upgrade or accidentally unlock another drawing from a story', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 15, 12))
  const key = 'oxlyc.canvas-pet.garden.v2'
  const bond = { days: 8, lastGift: day, lastMet: day, moments: [], sign: 'bump' }
  let raw = JSON.stringify({ pages: all, bond })
  vi.stubGlobal('window', { localStorage: {
    getItem: (name: string) => name === key ? raw : null, setItem: (_key: string, value: string) => { raw = value },
  } })
  let state: PetLetter
  const start = () => petPost(({ letter }) => { state = letter }, vi.fn(), () => true, vi.fn())
  const post = start()
  post.open(flower)
  expect(post.ornament).toBeUndefined()
  expect(state!.chat?.about).toBeUndefined()
  post.act('display')
  expect(post.ornament).toEqual({ ...flower, heart: true })
  post.close()
  post.playWithGift()
  post.open()
  expect(state!.chat?.about?.kind).toBe('lantern')
  post.act(0)
  expect(state!.prompt[0]).toContain('灯盖好')
  post.close()
  const reloaded = start()
  expect(reloaded.playWithGift()?.answer?.pose).toBe('nose')
  expect(reloaded.caption(flower)[0]).toContain('灯盖好')
  reloaded.open()
  expect(state!.chat?.about).toBeUndefined()
  expect(state!.pages).toEqual(all)
  expect(state!.bond).toEqual(bond)
  const notes = Object.fromEntries(all.map(p => [keepsakeId(p), { since: day, choice: p.variant, played: true }]))
  raw = JSON.stringify({ pages: all, bond, journal: { notes } })
  expect(raw.length).toBeLessThan(4096)
  start().open()
  expect(state!.journal.notes).toEqual(notes)
})

it('uses free space for the garden and reacts differently if the pointer retreats', () => {
  const home = { x: 400, y: 385 }
  expect(roomForProp({ home, raw: [] })).toBe(true)
  expect(roomForProp({ home, raw: [{ left: 250, right: 300, top: 325, bottom: 420 }] })).toBe(false)
  expect(roomForProp({ home: { x: 90, y: 510 }, raw: [] })).toBe(false)
  const game = peekGame()
  const near = { x: 380, y: 336 }
  expect(game(home, undefined, false)).toBeUndefined()
  expect(game(home, near, false)?.pose).toBe('hide')
  expect(game(home, undefined, false)?.pose).toBe('peek')
  expect(game(home, undefined, true)?.pose).toBe('giggle')
  expect(peekGame()(home, near, true)?.pose).toBe('tease')
})
