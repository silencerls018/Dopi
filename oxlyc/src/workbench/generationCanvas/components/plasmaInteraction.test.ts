import { expect, it } from 'vitest'
import { catPerch, leap, leapDuration, nodeContact, petContact } from './plasmaInteraction'

const sample = { edge: 'a-b', source: 'a', target: 'b', x: 135, y: 80 }
const a = { id: 'a', left: 0, top: 10, right: 100, bottom: 125 }
const c = { id: 'c', left: 110, top: 150, right: 330, bottom: 310 }

it('branches to an unrelated surface before the connected socket', () => {
  expect(nodeContact([sample], [a, c], 1)).toMatchObject({ id: 'c', to: { x: 135, y: 150 } })
  expect(nodeContact([sample], [a], -1)).toMatchObject({ id: 'a', to: { x: 100, y: 56 } })
  expect(nodeContact([{ ...sample, x: 600 }], [a, c], 1)).toBeUndefined()
  expect(nodeContact([{ ...sample, x: 25 }], [a], 1)).toBeUndefined()
})

const actor = { x: 395, y: 70 }
const room = { width: 720, height: 480, obstacles: [] }
const b = { id: 'b', left: 172, top: 140, right: 392, bottom: 280 }
const side = { ...sample, y: 211 }

it('rests on a connected card above its rim and routes charge around its corner', () => {
  const seat = catPerch([side], [b], actor, room)
  expect(seat).toMatchObject({ id: 'b', y: b.top, contact: { kind: 'cat', from: side } })
  expect(seat!.x).toBeGreaterThanOrEqual(b.left + 26)
  expect(seat!.x).toBeLessThanOrEqual(b.right - 26)
  expect(seat!.contact!.via!.x).toBeLessThan(b.left)
  expect(seat!.contact!.via!.y).toBeLessThan(b.top)
  expect(seat!.contact!.to.y).toBeLessThan(b.top)
  expect(catPerch([side], [b], { x: 500, y: 340 }, room, seat)).toEqual(seat)
  const moved = { ...b, left: 185, top: 181, right: 425 }
  const next = catPerch([side], [moved], actor, room, seat)
  expect(next?.fraction).toBeCloseTo(seat!.fraction)
  expect(next?.y).toBe(moved.top)
})

it('keeps clear of titles, toolbars, stickers, tiny or clipped cards and never falls back to a wire', () => {
  const title = { left: b.left, right: b.left + 110, top: b.top - 32, bottom: b.top - 6 }
  const full = { ...title, right: b.right }
  const seat = catPerch([side], [b], actor, { ...room, obstacles: [title] })
  expect(seat!.x).toBeGreaterThan(title.right + 26)
  expect(catPerch([side], [b], actor, { ...room, obstacles: [full] }, seat)).toBeUndefined()
  expect(catPerch([side], [b, { ...full, id: 'label', accent: true }], actor, room)).toBeUndefined()
  expect(catPerch([side], [a, { ...b, accent: true }], actor, room)).toBeUndefined()
  expect(catPerch([side], [{ ...b, right: b.left + 42 }], actor, room)).toBeUndefined()
  expect(catPerch([side], [], actor, room, seat)).toBeUndefined()
  expect(catPerch([], [b], actor, room, seat)).toBeUndefined()
})

it('allows a nearby unconnected card only when the connected rim is unavailable', () => {
  const other = { ...c, top: 320 }
  expect(catPerch([side], [other, b], actor, room)?.id).toBe('b')
  expect(catPerch([side], [other], actor, room)).toMatchObject({ id: 'c', y: 320, contact: { from: side } })
  expect(catPerch([{ ...side, x: 700 }], [other], actor, room)).toBeUndefined()
  expect(catPerch([{ ...side, x: 700 }], [b], actor, room)?.contact).toBeUndefined()
})

it('sparks only when Ranran is within range', () => {
  const other = { ...sample, x: 200 }
  expect(petContact([sample], actor, 190)).toBeUndefined()
  expect(petContact([sample, other], actor, 190)?.from).toEqual(other)
})

it('keeps both leap directions pinned to the actual hand and the node', () => {
  const hand = { x: 980, y: 500 }
  const seat = catPerch([side], [b], actor, room)!
  for (const [from, to] of [[seat, hand], [hand, seat]]) {
    expect(leap(from, to, -1)).toMatchObject({ x: from.x, y: from.y })
    expect(leap(from, to, 2)).toMatchObject({ x: to.x, y: to.y })
    expect(leap(from, to, .5).y).toBeLessThan((from.y + to.y) / 2)
    expect(leapDuration(from, to)).toBeLessThanOrEqual(880)
    for (let i = 0; i <= 20; i++) expect(leap(from, to, i / 20).y).toBeGreaterThanOrEqual(25)
  }
})
