import type { KeepsakeKind } from './PetKeepsakeArt'
import { letters, type PetText } from './petLetters'
import type { PetPose } from './PetSprite'
import type { PetStory } from './petStories'
import { changeDisplay, keepsakeId, memoryOf, ornament, readKeepsakes, readyStory, updateNote, type Keepsakes } from './petKeepsakes'
import { bondLevel, gardenChat, greetings, localDay, meet, newGift, parseBond, type Bond, type Moment } from './petGrowth'

export const letterAfter: Partial<Record<PetStory, Moment>> = {
  gift: 'bunny', water: 'garden', sky: 'sky', wake: 'dream', berry: 'berry',
}

export type Choice = 0 | 1
export type Drawing = { kind: KeepsakeKind; variant: Choice; heart: boolean }
type Book = { pages: Drawing[]; bond: Bond; journal: Keepsakes }
export type PetLetter = Book & {
  topic: KeepsakeKind
  prompt: PetText
  temporary: boolean
  chat?: ReturnType<typeof gardenChat>
  answered?: boolean
  index?: number
  drawing?: boolean
  thanked?: boolean
}
export type PostAction = Choice | 'album' | 'older' | 'newer' | 'question' | 'stamp' | 'display' | 'recall'
type Reaction = { letter: PetLetter; pose: PetPose; effect?: 'stars' | 'hearts' }
const key = 'oxlyc.canvas-pet.garden.v2'
const legacy = 'oxlyc.canvas-pet.album.v1'
const same = (a: Drawing, b: Drawing) => a.kind === b.kind && a.variant === b.variant

function cleanPages(entries: unknown): Drawing[] {
  const pages: Drawing[] = []
  if (!Array.isArray(entries)) return []
  for (const item of entries) {
    if (!item || typeof item.kind !== 'string' || !Object.hasOwn(letters, item.kind) ||
        (item.variant !== 0 && item.variant !== 1) || pages.some(page => same(page, item))) continue
    pages.push({ kind: item.kind, variant: item.variant, heart: item.heart === true })
  }
  return pages
}
export function parseAlbum(raw: string | null): Drawing[] {
  if (!raw || raw.length > 4096) return []
  try {
    const value = JSON.parse(raw)
    return cleanPages(value?.pages ?? value)
  } catch { return [] }
}

// Commit a gift and the day it was given together. Leave the original album
// untouched so upgrading never removes a previously earned picture or stamp.
let unsaved: Book | undefined
function read(): Book {
  if (unsaved) return unsaved
  try {
    const raw = window.localStorage.getItem(key)
    const pages = parseAlbum(raw)
    if (raw && pages.length) {
      const stored = JSON.parse(raw)
      return { pages, bond: parseBond(stored.bond), journal: readKeepsakes(pages, stored.journal) }
    }
    return { pages: parseAlbum(window.localStorage.getItem(legacy)), bond: parseBond(), journal: { notes: {} } }
  } catch { return { pages: [], bond: parseBond(), journal: { notes: {} } } }
}

function save(book: Book) {
  try {
    window.localStorage.setItem(key, JSON.stringify(book))
    unsaved = undefined
  } catch { unsaved = book }
}

export function petPost(show: (value: Reaction) => void, delay: (fn: () => void, ms: number) => void,
  still: () => boolean, mark: (ready: boolean) => void, grow: (level: number) => void = () => {},
  arrange: (page?: Drawing, choice?: Choice) => void = () => {}) {
  let book = read()
  let current: PetLetter | undefined
  let lastPose: PetPose = 'idle'
  let studioVisit = ''
  let nextFavourite = 0
  function decorate(source: Book) {
    const page = ornament(source.pages, source.journal)
    arrange(page, page && source.journal.notes[keepsakeId(page)]?.choice)
  }
  const display = (letter: PetLetter, pose: PetPose, effect?: Reaction['effect']) => {
    current = letter
    lastPose = pose
    if (!letter.drawing) decorate(letter)
    show({ letter, pose, effect })
  }
  function update(action?: Moment) {
    book = read()
    if (!book.pages.length) return
    const today = localDay()
    if (action === 'studio') studioVisit = today
    const bond = meet(book.bond, today, action)
    if (bond !== book.bond) {
      book = { ...book, bond }
      save(book)
    }
    grow(bondLevel(bond.days))
    mark(!!newGift(book.pages, bond, today))
  }
  function nextLetter(requested?: Drawing): PetLetter {
    const { pages, bond, journal } = book
    const today = localDay()
    const memory = readyStory(requested ?? ornament(pages, journal), journal, today)
    const kind = requested && memory ? undefined : newGift(pages, bond, today)
    if (!kind) {
      const chat = gardenChat(bond, pages, memory)
      return { ...book, topic: pages[0].kind, chat, prompt: chat.question, temporary: !!unsaved }
    }
    const previous = pages.find(p => p.kind === kind)
    const story = letters[kind]
    const prompt = previous ? story.answers[previous.variant].again
      : kind === 'studio' && bond.moments.includes('studio') && studioVisit === today ? story.together : story.question
    return { ...book, topic: kind, prompt, temporary: !!unsaved }
  }
  function open(bookmark?: Drawing, requested?: Drawing) {
    update()
    const letter = nextLetter(requested)
    const index = bookmark ? book.pages.findIndex(p => same(p, bookmark)) : -1
    if (index !== -1) { display({ ...letter, index }, 'examine'); return }
    display(letter, letter.chat ? 'wink' : letters[letter.topic].pose)
    if (!letter.chat) mark(false)
  }
  function answer(letter: PetLetter, variant: Choice) {
    if (letter.chat) {
      if (letter.answered) return
      const sign = variant ? 'wink' : 'bump'
      const { about, chooseSign } = letter.chat
      if (about) {
        book = read()
        const journal = updateNote(book.journal, about, variant)
        if (journal !== book.journal) { book = { ...book, journal }; save(book) }
        const remembered = memoryOf(about, journal)
        if (!remembered) { open(); return }
        display({ ...letter, ...book, prompt: remembered.line, answered: true, temporary: !!unsaved }, remembered.pose, 'hearts')
        return
      }
      if (chooseSign) {
        book = read()
        if (!book.bond.sign && book.pages.length) {
          book = { ...book, bond: { ...book.bond, sign } }
          save(book)
        }
      }
      display({ ...letter, ...book, prompt: letter.chat.replies[variant], answered: true, temporary: !!unsaved },
        letter.chat.chooseSign ? greetings[sign].pose : variant ? 'giggle' : 'nuzzle', 'hearts')
      return
    }
    // Another window might have answered the same letter since it opened.
    update()
    const today = localDay()
    if (newGift(book.pages, book.bond, today) !== letter.topic) { open(); return }
    const picture = { kind: letter.topic, variant, heart: false }
    const existing = book.pages.findIndex(p => same(p, picture))
    if (existing !== -1) { display({ ...letter, ...book, index: existing }, 'examine'); return }
    const journal = { ...book.journal, notes: { ...book.journal.notes, [keepsakeId(picture)]: { since: today } } }
    book = { pages: [picture, ...book.pages], bond: { ...meet(book.bond, today), lastGift: today, moments: [] }, journal }
    save(book)
    grow(bondLevel(book.bond.days))
    mark(false)
    const gift = { ...letter, ...book, temporary: !!unsaved, index: 0 }
    const present = () => display(gift, 'proud', 'stars')
    if (still()) { present(); return }
    const drawing = { ...gift, drawing: true }
    display(drawing, 'imagine')
    delay(() => {
      if (current !== drawing) return
      display(drawing, 'draw')
      delay(() => { if (current === drawing) present() }, 860)
    }, 300)
  }
  function act(action: PostAction) {
    const letter = current
    if (!letter || letter.drawing) return
    const { pages, index } = letter
    if (action === 'question') { open(); return }
    if (action === 'recall' && index !== undefined) { open(undefined, pages[index]); return }
    if (index === undefined) {
      if (action === 'album' && pages.length) {
        const about = letter.chat?.about
        display({ ...letter, index: about ? Math.max(0, pages.findIndex(p => same(p, about))) : 0 }, 'examine')
      }
      if (action === 0 || action === 1) answer(letter, action)
      return
    }
    if (action === 'older' || action === 'newer') {
      const i = index + (action === 'older' ? 1 : -1)
      if (pages[i]) display({ ...letter, index: i, thanked: false }, 'examine')
    } else if (action === 'display') {
      const page = pages[index]
      book = read()
      const i = book.pages.findIndex(p => same(p, page))
      if (i === -1) { open(); return }
      book = { ...book, journal: changeDisplay(book.pages, book.journal, page, localDay()) }
      save(book)
      display({ ...letter, ...book, index: i, temporary: !!unsaved }, 'proud', 'stars')
    } else if (action === 'stamp') {
      const page = { ...pages[index], heart: !pages[index].heart }
      book = read()
      const updated = book.pages.map(p => same(p, page) ? page : p)
      const i = updated.findIndex(p => same(p, page))
      if (i === -1) { open(); return }
      book = { ...book, pages: updated, bond: meet(book.bond, localDay(), page.heart ? 'berry' : undefined) }
      save(book)
      checkMail()
      display({ ...letter, ...book, index: i, thanked: page.heart, temporary: !!unsaved },
        page.heart ? 'beam' : 'cuddle', page.heart ? 'hearts' : undefined)
    }
  }
  function checkMail() {
    book = read()
    if (!current?.drawing) decorate(book)
    const today = localDay()
    const bond = meet(book.bond, today)
    grow(bondLevel(book.bond.days))
    mark(book.pages.length > 0 && !!newGift(book.pages, bond, today))
  }
  function watchCalendar(signal: AbortSignal) {
    let timer = 0
    const schedule = () => {
      window.clearTimeout(timer)
      if (document.hidden) return
      const midnight = new Date()
      midnight.setHours(24, 0, 0, 25)
      timer = window.setTimeout(refresh, Math.max(100, midnight.getTime() - Date.now()))
    }
    function refresh() {
      checkMail()
      schedule()
    }
    window.addEventListener('focus', refresh, { signal })
    document.addEventListener('visibilitychange', refresh, { signal })
    window.addEventListener('storage', event => {
      if (!event.key || event.key === key || event.key === legacy) checkMail()
    }, { signal })
    signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
    schedule()
  }
  checkMail()
  return {
    open, act, checkMail, watchCalendar, notice: update,
    reposition() { if (current) show({ letter: current, pose: lastPose }) },
    close() {
      if (current?.drawing) decorate(book)
      current = undefined
    },
    get ornament() { return ornament(book.pages, book.journal) },
    playWithGift() {
      book = read()
      const page = ornament(book.pages, book.journal)
      if (!page || current) return
      const journal = updateNote(book.journal, page)
      const first = journal !== book.journal
      if (first) { book = { ...book, journal }; save(book) }
      return { page, answer: memoryOf(page, journal) }
    },
    get active() { return !!current },
    get greeting() { return book.bond.sign ? greetings[book.bond.sign] : undefined },
    get flower() { return book.pages.find(p => p.kind === 'garden')?.variant },
    favourite() {
      const hearts = book.pages.filter(p => p.heart)
      if (hearts.length) return hearts[nextFavourite++ % hearts.length]
    },
    caption(drawing: Drawing) { return memoryOf(drawing, book.journal)?.line ?? letters[drawing.kind].answers[drawing.variant].recall },
    recall(kind: KeepsakeKind) {
      const drawing = book.pages.find(page => page.kind === kind)
      return drawing && letters[kind].answers[drawing.variant].recall
    },
  }
}
