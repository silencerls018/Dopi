import { afterstory } from './petAfterstories'
import type { Choice, Drawing } from './petPost'

type Note = { since: string; played?: true; choice?: Choice }
export type Keepsakes = {
  // Follow the newest gift unless the user picked a favourite or put it away.
  pinned?: string | null
  notes: Record<string, Note>
}
export const keepsakeId = (page: Drawing) => page.kind + '-' + page.variant

// Only known picture ids, local dates and choices belong to the garden.
// Legacy pictures have no inferred history. Putting one on display starts it.
export function readKeepsakes(pages: Drawing[], stored?: Partial<Keepsakes> | null): Keepsakes {
  const result: Keepsakes = { notes: {} }
  if (stored?.pinned === null) result.pinned = null
  for (const page of pages) {
    const id = keepsakeId(page)
    const n = stored?.notes?.[id]
    if (!n || typeof n.since !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(n.since)) continue
    result.notes[id] = { since: n.since }
    if (n.played === true) result.notes[id].played = true
    if (n.choice === 0 || n.choice === 1) result.notes[id].choice = n.choice
    if (stored?.pinned === id) result.pinned = id
  }
  return result
}

export function ornament(pages: Drawing[], { pinned, notes }: Keepsakes) {
  if (pinned === null) return
  return pages.find(page => pinned ? pinned === keepsakeId(page) : !!notes[keepsakeId(page)])
}

export function changeDisplay(pages: Drawing[], journal: Keepsakes, page: Drawing, day: string): Keepsakes {
  const id = keepsakeId(page)
  const previous = ornament(pages, journal)
  if (previous && keepsakeId(previous) === id) return { ...journal, pinned: null }
  return { pinned: id, notes: { ...journal.notes, [id]: journal.notes[id] ?? { since: day } } }
}

export function readyStory(page: Drawing | undefined, journal: Keepsakes, today: string) {
  if (!page) return
  const note = journal.notes[keepsakeId(page)]
  if (note && note.choice === undefined && (note.played || today > note.since)) return page
}

export function memoryOf(page: Drawing, journal: Keepsakes) {
  const choice = journal.notes[keepsakeId(page)]?.choice
  if (choice === undefined) return
  const story = afterstory(page)
  return { line: story.replies[choice], pose: story.poses[choice], choice: story.choices[choice] }
}

export function updateNote(journal: Keepsakes, page: Drawing, choice?: Choice): Keepsakes {
  const id = keepsakeId(page)
  const note = journal.notes[id]
  if (!note || note.choice !== undefined || (choice === undefined && note.played)) return journal
  const next: Note = choice === undefined ? { ...note, played: true } : { ...note, choice }
  return { ...journal, notes: { ...journal.notes, [id]: next } }
}
