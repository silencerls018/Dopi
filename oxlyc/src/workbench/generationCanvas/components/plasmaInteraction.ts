import type { PetPoint as Point, PetRect } from './pet/petPaths'
import { distance } from './pet/petStage'

export type Conductor = PetRect & { id: string; accent?: boolean }
export type WirePoint = Point & { edge: string; source?: string; target?: string; follow?: () => Point }
export type Contact = { from: WirePoint; via?: Point; to: Point; kind: 'node' | 'cat' | 'pet'; id?: string }
export type Perch = Point & { id: string; fraction: number; contact?: Contact }
type Room = { width: number; height: number; obstacles: PetRect[] }

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
const nearest = (p: Point, box: PetRect) => ({
  x: clamp(p.x, box.left, box.right),
  y: clamp(p.y, box.top, box.bottom),
})

// Prefer induction on a nearby unrelated surface. With only two cards, let
// a short fork crawl onto a point beside a socket instead of retracing it.
export function nodeContact(points: WirePoint[], cards: Conductor[], side: number): Contact | undefined {
  let score = Infinity
  let result: Contact | undefined
  for (const p of points) {
    for (const card of cards) {
      const terminal = card.id === p.source || card.id === p.target
      const reach = p.edge === 'pet-wire' && terminal ? 390 : 142
      if (p.x < card.left - reach || p.x > card.right + reach || p.y < card.top - reach || p.y > card.bottom + reach) continue
      const q = nearest(p, card)
      const gap = distance(p, q)
      if (gap < 12 || gap > reach) continue
      const cost = Math.abs(gap - 50) + (terminal ? 200 : 0)
      if (cost >= score) continue
      if (terminal) {
        if (p.x !== q.x) q.y = clamp(q.y + side * 24, card.top + 5, card.bottom - 5)
        else q.x = clamp(q.x + side * 24, card.left + 5, card.right - 5)
      }
      score = cost
      result = { from: p, to: q, kind: 'node', id: card.id }
    }
  }
  return result
}

// An arc beside the card can travel around a corner to reach the nearest
// paw. Reject samples under the card or too far away to make a short fork.
function pawStrike(points: WirePoint[], card: Conductor, x: number) {
  let contact: Contact | undefined
  let length = 320
  for (const from of points) {
    if (from.y > card.bottom || distance(from, nearest(from, card)) > 132) continue
    const to = { x: x + (from.x < x ? -16 : 16), y: card.top - 6 }
    let via: Point | undefined
    if (from.y > to.y) {
      if (from.x > card.left - 3 && from.x < card.right + 3) continue
      via = { x: from.x < card.left ? card.left - 7 : card.right + 7, y: to.y }
    }
    const reach = via ? distance(from, via) + distance(via, to) : distance(from, to)
    if (reach < 12 || reach >= length) continue
    contact = { kind: 'cat', from, via, to, id: card.id }
    length = reach
  }
  return contact
}

// The seat belongs to a real card, never a sampled point on the filament.
// Its fractional position survives a change of zoom or node dimensions.
export function catPerch(points: WirePoint[], cards: Conductor[], actor: Point, room: Room, previous?: Perch) {
  let chosen: Perch | undefined
  let score = Infinity
  const blocks = [...cards, ...room.obstacles]
  for (const card of cards) {
    const y = card.top, span = card.right - card.left
    const left = Math.max(0, card.left) + 30, right = Math.min(room.width, card.right) - 30
    if (card.accent || left > right || y < 49 || y > room.height - 10) continue
    const connected = points.some(p => card.id === p.source || card.id === p.target)
    const prior = previous?.id === card.id ? card.left + span * previous.fraction : undefined
    const seats = [right, left, (left + right) / 2, right * .75 + left * .25, left * .75 + right * .25]
    if (prior !== undefined) seats.unshift(prior)
    for (const x of seats) {
      if (x < left || x > right || blocks.some(b => b !== card && x > b.left - 30 && x < b.right + 30 &&
        y > b.top - 5 && y < b.bottom + 47)) continue
      const d = distance(actor, { x, y })
      if (d < 78) continue
      const contact = pawStrike(points, card, x)
      if (!connected && !contact) continue
      const cost = (connected ? 0 : 800) + (contact ? distance(contact.from, contact.to) : 500) +
        Math.abs(d - 208) * .6 - (x === prior ? 750 : 0)
      if (cost >= score) continue
      chosen = { x, y, id: card.id, fraction: (x - card.left) / span, contact }
      score = cost
    }
  }
  return chosen
}

export function petContact(points: WirePoint[], actor: Point, radius: number): Contact | undefined {
  let closest: Contact | undefined
  for (const from of points) {
    const to = { x: actor.x + (from.x < actor.x ? -29 : 29), y: actor.y - 26 }
    const gap = distance(from, to)
    if (gap < 15 || gap >= radius) continue
    closest = { kind: 'pet', from, to }
    radius = gap
  }
  return closest
}

export function leapDuration(from: Point, to: Point) {
  return Math.min(880, 408 + .56 * distance(from, to))
}

// Constant horizontal velocity and acceleration due to gravity. Give short
// hops a springy arc, and cap the apex to keep the kitten in the viewport.
export function leap(from: Point, to: Point, t: number) {
  const u = clamp(t, 0, 1)
  const rise = Math.max(0, Math.min(54 + distance(from, to) * .21, 202, Math.min(from.y, to.y) - 25))
  const dx = to.x - from.x, dy = to.y - from.y
  const pitch = Math.atan2(dy + 4 * rise * (2 * u - 1), Math.max(96, Math.abs(dx)))
  return {
    x: from.x + dx * u,
    y: from.y + dy * u - 4 * rise * u * (1 - u),
    turn: pitch * Math.sign(dx) * .73,
  }
}
