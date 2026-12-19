import { describe, expect, it } from 'vitest'
import { petWalkTarget, type PetPoint, type PetRect } from './petPaths'
import { distance, measureGarden, type Garden } from './petStage'
import { puppyHome, puppyLanding, puppyNodeVisit, puppyRoam, puppyRoute } from './puppyPaths'

function field(width = 1040, height = 690) {
  return measureGarden({
    clientWidth: width, clientHeight: height,
    getBoundingClientRect: () => ({ width, height }),
    querySelectorAll: () => [],
  } as unknown as HTMLElement)
}
const empty = field()
const from = { x: 85, y: 324 }
const to = { x: 901, y: 324 }
const card = { left: 413, right: 638, top: 170, bottom: 430 }

function checkRoute(map: Garden, start: PetPoint, path: PetPoint[]) {
  const bounds = { left: 41, right: map.width - 41, top: 68, bottom: map.height }
  const blocks = map.raw.map(r => ({
    left: r.left - 41, right: r.right + 41, top: r.top, bottom: r.bottom + 68,
  }))
  let previous = start
  for (const next of path) {
    expect(petWalkTarget(bounds, blocks, previous, next)).toEqual(next)
    previous = next
  }
}

function visitField(data: Record<string, string> = {}, other: PetRect[] = [], hover = false) {
  const element = {
    dataset: { nodeId: 'untouched', ...data }, matches: () => hover,
    getBoundingClientRect: () => { throw new Error('Route planning must not read layout') },
  } as unknown as HTMLElement
  const node = Object.freeze({ ...card, element })
  return { ...empty, raw: [...other, node], nodes: [node] }
}

describe('puppy garden', () => {
  it('keeps the chain beside the flowers and makes room for keepsakes', () => {
    const { x, y } = empty.home!
    expect(puppyHome(empty)).toEqual({ x: x - 152, y: y + 12 })
    expect(puppyHome(empty)!.x + 55 + 16).toBeLessThan(x - 79)
    expect(puppyHome(empty, true)).toEqual({ x: x - 177, y: y + 12 })
    const wall = { left: 0, right: 365, top: 0, bottom: 690 }
    const home = { x: 463, y: 475 }
    expect(puppyHome({ ...empty, raw: [wall], home })).toEqual({ x: home.x + 152, y: home.y + 12 })
  })

  it('uses a vertical space when both sides are too narrow, without covering a bottom bar', () => {
    const compact = field(204, 440)
    const toolbar = { left: 0, right: 204, top: 382, bottom: 440 }
    const map = { ...compact, raw: [toolbar] }
    const spot = puppyHome(map)!
    expect(spot.y).toBeLessThanOrEqual(map.home!.y - 100)
    expect(spot.x).toBeGreaterThanOrEqual(41)
    expect(spot.x + 60).toBeLessThanOrEqual(map.width)
    expect(puppyLanding(map, { x: 90, y: 437 })!.y).toBeLessThan(toolbar.top)
  })

  it('can share a narrow aisle or use a more distant opening when the bed is boxed in', () => {
    const narrow = field(160, 470)
    expect(narrow.home).toBeNull()
    const feet = { x: 80, y: 369 }
    const beside = puppyHome(narrow, false, feet)!
    expect(beside.y).toBeLessThan(feet.y - 98)
    expect(puppyLanding(narrow, beside)).toEqual(beside)
    const home = { x: 920, y: 560 }
    const walls = [
      { left: 0, right: 1040, top: 250, bottom: 450 },
      { left: 400, right: 824, top: 430, bottom: 690 },
      { left: 824, right: 1040, top: 610, bottom: 690 },
    ]
    const boxed = { ...empty, home, raw: walls }
    const spot = puppyHome(boxed)!
    expect(spot.y).toBeLessThan(250)
    expect(puppyLanding(boxed, spot)).toEqual(spot)
  })

  it('does not occupy the editor on a full, hidden or unavailable stage', () => {
    const covered = { ...empty, raw: [{ left: 0, top: 0, right: empty.width, bottom: empty.height }] }
    for (const map of [covered, field(70, 65), field(0, 0)]) {
      expect(puppyHome(map)).toBeUndefined()
      expect(puppyLanding(map, to)).toBeUndefined()
      expect(puppyRoam(map, from)).toBeUndefined()
    }
    expect(puppyHome({ ...empty, home: null })).toBeUndefined()
  })

  it('keeps full strides outside the board contents and can retrace the route for fetch', () => {
    const map = { ...empty, raw: [card, { left: 738, right: 757, top: 352, bottom: 720 }] }
    for (const [start, goal] of [[from, to], [to, from]]) {
      const route = puppyRoute(map, start, goal)!
      expect(route.at(-1)).toEqual(goal)
      expect(route.length).toBeGreaterThan(1)
      checkRoute(map, start, route)
    }
    const covered = { x: 532, y: 290 }
    expect(puppyRoute(map, from, covered)).toBeUndefined()
    expect(puppyRoute(map, covered, from)).toBeUndefined()
    expect(puppyRoute(map, from, { x: 10, y: 120 })).toBeUndefined()
  })

  it('mixes long runs and short steps, even when starting by the screen edge', () => {
    expect(distance(from, puppyRoam(empty, from, () => 0)!.at(-1)!)).toBeGreaterThan(600)
    expect(distance(from, puppyRoam(empty, from, () => .9)!.at(-1)!)).toBeLessThan(200)
    const map = { ...empty, raw: [card] }
    let feet = puppyHome(map)!
    for (let i = 0; i < 30; i++) {
      const path = puppyRoam(map, feet, () => (i * .618) % 1)!
      checkRoute(map, feet, path)
      expect(distance(feet, path.at(-1)!)).toBeGreaterThan(20)
      feet = path.at(-1)!
    }
  })

  it('never tunnels through a wall on a crowded board', () => {
    const thin = { left: 470, right: 470.25, top: -1, bottom: 700 }
    const map = { ...empty, raw: Array.from({ length: 1200 }, () => thin) }
    expect(puppyRoute(map, from, to)).toBeUndefined()
    const path = puppyRoam(map, from, () => 0)!
    checkRoute(map, from, path)
    expect(path.at(-1)!.x).toBeLessThan(thin.left)
  })
})

describe('puppy visits', () => {
  it('approaches either side within muzzle reach, outside the middle port', () => {
    const map = visitField({ status: 'success' })
    for (const p of [from, to]) {
      const trip = puppyNodeVisit(map, p)!
      expect(trip.left).toBe(p === to)
      expect(trip.node).toBe(map.nodes[0])
      const feet = trip.path.at(-1)!
      expect(feet.x).toEqual(trip.left ? card.right + 44 : card.left - 44)
      expect(Math.abs(feet.y - 32 - (card.top + card.bottom) / 2)).toBeGreaterThanOrEqual(50)
      checkRoute(map, p, trip.path)
    }
  })

  it('tries a clear spot above a toolbar, and skips a card if both sides are blocked', () => {
    const toolbar = { left: 325, right: 434, top: 352, bottom: 480 }
    const field = visitField({}, [toolbar])
    const visit = puppyNodeVisit(field, from)!
    expect(visit.path.at(-1)!.y).toBeLessThan(toolbar.top)
    checkRoute(field, from, visit.path)
    const blocked = visitField({}, [{ left: 300, right: 697, top: 98, bottom: 625 }])
    expect(puppyNodeVisit(blocked, from)).toBeUndefined()
  })

  it('ignores edited and busy cards', () => {
    for (const status of ['running', 'queued', 'recoverable', 'error']) {
      expect(puppyNodeVisit(visitField({ status }), from)).toBeUndefined()
    }
    expect(puppyNodeVisit(visitField({ selected: 'true' }), from)).toBeUndefined()
    expect(puppyNodeVisit(visitField({}, [], true), from)).toBeUndefined()
  })
})
