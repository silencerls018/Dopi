import type { PetPoint as Point, PetRect } from './pet/petPaths'
import { distance } from './pet/petStage'

export type Conductor = PetRect & { id: string }
export type WirePoint = Point & { edge: string; source?: string; target?: string; follow?: () => Point }
export type Contact = { from: WirePoint; to: Point } & ({ kind: 'node'; id: string } | { kind: 'pet' | 'cat'; id?: never })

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

export function petContact(points: WirePoint[], actor: Point, radius: number, kind: 'pet' | 'cat' = 'pet'): Contact | undefined {
  let closest: Contact | undefined
  const reach = kind === 'pet' ? 29 : 17
  for (const from of points) {
    const to = { x: actor.x + (from.x < actor.x ? -reach : reach), y: actor.y - (kind === 'pet' ? 26 : 4) }
    const gap = distance(from, to)
    if (gap < 15 || gap >= radius) continue
    closest = { kind, from, to }
    radius = gap
  }
  return closest
}
