import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { moments, parseBond } from './petGrowth'
import { letters } from './petLetters'
import { parseAlbum, petPost, type Drawing, type PetLetter } from './petPost'

const key = 'oxlyc.canvas-pet.garden.v2'
const legacy = 'oxlyc.canvas-pet.album.v1'
const day = (offset: number) => vi.setSystemTime(new Date(2026, 11, 15 + offset, 12))
beforeEach(() => { vi.useFakeTimers(); day(0) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

function fixture(old?: Drawing[]) {
  const values = new Map<string, string>()
  if (old) values.set(legacy, JSON.stringify(old))
  const setItem = vi.fn((name: string, value: string) => { values.set(name, value) })
  vi.stubGlobal('window', { localStorage: { getItem: (name: string) => values.get(name) ?? null, setItem } })
  return { setItem, values, read: () => parseAlbum(values.get(key) ?? null) }
}

function play(still = true) {
  const queue: (() => void)[] = []
  let current: PetLetter
  const mark = vi.fn(), level = vi.fn()
  const post = petPost(({ letter }) => { current = letter }, fn => queue.push(fn), () => still, mark, level)
  return { post, queue, mark, level, state: () => current }
}

it('retains only recognized artwork, boolean stamps and distinct real activities', () => {
  expect(parseAlbum('not json')).toEqual([])
  expect(parseAlbum('{}')).toEqual([])
  expect(parseAlbum(JSON.stringify([null, {}, { kind: 'constructor', variant: 1 },
    { kind: 'bunny', variant: '0' }, { kind: 'bunny', variant: 2 },
    { kind: 'garden', variant: 1, heart: 1, title: 'private' },
    { kind: 'garden', variant: 1, heart: true }]))).toEqual([{ kind: 'garden', variant: 1, heart: false }])
  expect(parseBond(JSON.parse('{"days":-2,"moments":["sky","sky","bot"],"lastGift":"not a date"}')))
    .toEqual({ days: 0, lastMet: '', lastGift: '', moments: ['sky'] })
})

it('gives one welcome gift. Chats, reopening, reloads and repeated actions never farm pictures', () => {
  const store = fixture()
  const { post, state } = play()
  post.notice('studio')
  post.open()
  expect(state().prompt).toBe(letters.garden.question)
  expect(store.setItem).not.toHaveBeenCalled()
  post.act(1)
  post.act('stamp')
  post.act('stamp')
  post.act('stamp')
  expect(post.recall('garden')).toBe(letters.garden.answers[1].recall)
  for (let i = 0; i < 16; i++) {
    post.act('question')
    expect(state().chat).toBeDefined()
    post.act(0)
    expect(state().prompt).toBe(state().chat?.replies[0])
    post.act(1)
    post.notice('berry')
    post.close()
    post.open()
    expect(state().bond.moments).toEqual(['berry'])
  }
  const next = play()
  next.post.notice('studio')
  next.post.open()
  expect(next.state().chat).toBeDefined()
  expect(next.state().bond.days).toBe(1)
  expect(store.read()).toEqual([{ kind: 'garden', variant: 1, heart: true }])
  day(6)
  next.post.checkMail()
  expect(next.mark).toHaveBeenLastCalledWith(true)
  next.post.open()
  expect(next.state().bond.days).toBe(2)
  expect(next.state().topic).toBe('lantern')
  next.post.act(0)
  expect(next.state().bond.moments).toEqual([])
  expect(store.read()).toHaveLength(2)
})

it('carries different moments across absences, prioritizes a new shared work and remembers hearts', () => {
  fixture()
  const { state, post } = play()
  post.open()
  post.act(0)
  post.act('stamp')
  day(1)
  post.open()
  expect(state().chat).toBeDefined()
  post.close()
  day(5)
  post.notice('studio')
  post.open()
  post.act(1)
  post.act('stamp')
  expect(post.favourite()?.kind).toBe('lantern')
  expect(post.favourite()?.kind).toBe('garden')
  post.act('older')
  post.act('stamp')
  expect(post.favourite()?.kind).toBe('lantern')
  post.act('newer')
  post.act('stamp')
  expect(post.favourite()).toBeUndefined()
  post.close()
  day(6)
  post.notice('studio')
  post.open()
  expect(state().topic).toBe('seaside')
  post.act(0)
  day(7)
  post.notice('sky')
  post.notice('studio')
  post.open()
  expect(state().prompt).toBe(letters.studio.together)
})

it('protects all 12 original pictures and their stamps, with an attainable path to every new page', () => {
  const old = moments.flatMap(kind => ([0, 1] as const).map(variant => ({ kind, variant, heart: variant === 1 })))
  const store = fixture(old)
  store.values.set(key, 'broken')
  const { state, post, level } = play()
  post.open()
  expect(state().chat).toBeDefined()
  expect(state().pages).toEqual(old)
  post.act('album')
  expect(state().pages[0]).toEqual(old[0])
  for (const [i, kind] of [undefined, 'lantern', 'lantern', 'seaside', 'seaside', undefined, 'picnic', 'picnic'].entries()) {
    day(i * 2)
    post.close()
    post.notice('sky')
    post.notice('bunny')
    post.open()
    expect(state().bond.days).toBe(i + 1)
    expect(level).toHaveBeenLastCalledWith(i < 1 ? 0 : i < 3 ? 1 : i < 6 ? 2 : 3)
    if (!kind) { expect(state().chat).toBeDefined(); continue }
    expect(state().topic).toBe(kind)
    expect(state().chat).toBeUndefined()
    const count = store.read().length
    if (state().pages.some(p => p.kind === kind)) {
      post.act(0)
      expect(store.read()).toHaveLength(count)
      post.act('question')
      expect(state().topic).toBe(kind)
      post.act(1)
    } else post.act(0)
    expect(store.read()).toHaveLength(count + 1)
    expect(store.read().slice(-12)).toEqual(old)
    post.act('question')
    expect(state().chat).toBeDefined()
  }
  expect(store.values.get(legacy)).toBe(JSON.stringify(old))
  expect(state().chat?.complete).toBe(true)
  expect(store.read()).toHaveLength(18)
})

it('does not allow a second window to collect another gift or undo a heart', () => {
  const store = fixture()
  const one = play().post, two = play()
  one.open()
  two.post.open()
  one.act(1)
  one.act('stamp')
  two.post.act(0)
  expect(two.state().chat).toBeDefined()
  expect(store.read()).toEqual([{ kind: 'garden', variant: 1, heart: true }])
  one.notice('sky')
  day(-1)
  two.post.open()
  expect(two.state().chat).toBeDefined()
  expect(two.state().bond.days).toBe(1)
})

it('saves the gift on answer but never lets delayed drawing beats reopen a closed letter', () => {
  const store = fixture()
  const { post, queue, state } = play(false)
  post.open()
  post.act(1)
  post.act(0)
  expect(state().drawing).toBe(true)
  expect(store.read()[0].variant).toBe(1)
  queue.shift()?.()
  post.close()
  post.open()
  queue.shift()?.()
  expect(state().index).toBeUndefined()
  expect(state().chat).toBeDefined()
  post.act('album')
  expect(state().pages[0].variant).toBe(1)
})

it('keeps letters playable and discloses session-only storage when writes fail', () => {
  const store = fixture()
  store.setItem.mockImplementationOnce(() => { throw new Error('quota') })
  const { state, post } = play()
  post.open()
  post.act(0)
  expect(state().temporary).toBe(true)
  expect(store.read()).toEqual([])
  post.close()
  post.open()
  post.act('album')
  expect(state().pages).toHaveLength(1)
  post.act('stamp')
  expect(state().temporary).toBe(false)
  expect(store.read()[0].heart).toBe(true)
})
