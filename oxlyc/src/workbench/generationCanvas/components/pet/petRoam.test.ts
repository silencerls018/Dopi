import { afterEach, describe, expect, it, vi } from 'vitest'
import { exploreRim, roamTarget } from './petRoam'
import { petWalkTarget } from './petPaths'
import { distance, measureGarden } from './petStage'

const field = measureGarden({
  clientWidth: 1360, clientHeight: 840,
  getBoundingClientRect: () => ({ width: 1360, height: 840 }),
  querySelectorAll: () => [],
} as unknown as HTMLElement)
const home = field.home!

describe('autonomous pet strolls', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('explores an unvisited edge beyond a row of nodes and avoids covered edges', () => {
    const { bounds } = field
    const wall = { left: 600, right: 800, top: 220, bottom: 780 }
    const route = exploreRim({ ...field, blocks: [wall] }, home, new Map(), 100000)!
    expect(route.at(-1)?.x).toBe(bounds.left)
    let from = home
    for (const to of route) {
      expect(petWalkTarget(bounds, [wall], from, to)).toEqual(to)
      from = to
    }
    const nav = { left: 0, right: 1360, top: 0, bottom: 50 }
    const next = exploreRim({ ...field, raw: [nav] }, home, new Map([['left', 99000]]), 100000)
    expect(next?.at(-1)?.y).toBe(bounds.bottom)
  })

  it('leaves the garden on a longer first walk, then returns when within reach', () => {
    const out = roamTarget(field, home, 1, .5)!
    expect(out).toEqual({ x: home.x - 270, y: home.y - 18 })
    expect(roamTarget(field, out, 8, .5)).toEqual(home)
  })

  it('limits distant goals and approaches the near side of the pointer', () => {
    const from = { x: 300, y: 400 }
    expect(distance(from, roamTarget(field, from, 8, .3)!)).toBeCloseTo(440)
    const pointer = { x: 650, y: 380 }
    expect(roamTarget(field, from, 3, .08, pointer)).toEqual({ x: 554, y: 424 })
  })

  it('walks up to the canvas edge, then prefers turning back into open space', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const from = { x: field.bounds.right - 200, y: 400 }
    const edge = roamTarget(field, from, 2, .5)!
    expect(edge).toEqual({ x: field.bounds.right, y: from.y })
    expect(roamTarget(field, edge, 3, .5)!.x).toBeLessThan(edge.x - 180)
  })

  it('turns into a clear lane when a thin control cuts across the preferred walk', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const wall = { left: home.x - 55, right: home.x - 54, top: 0, bottom: field.height }
    const next = roamTarget({ ...field, blocks: [wall] }, home, 1, .5)!
    expect(next.x).toBeGreaterThanOrEqual(wall.right)
    expect(distance(home, next)).toBeGreaterThan(180)
    expect(next.y).toBeGreaterThanOrEqual(field.bounds.top)
  })

  it('can stop within a compact canvas without bouncing straight to the opposite edge', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const bounds = { left: 55, right: 265, top: 110, bottom: 222 }
    const to = roamTarget({ ...field, bounds, home: null }, { x: bounds.left, y: 160 }, 2, .5)!
    expect(to.x).toBeGreaterThan(bounds.left + 40)
    expect(to.x).toBeLessThan(bounds.right - 40)
  })

  it('does not shuffle in place or walk from a stale position', () => {
    const confined = { ...field, bounds: { left: 95, top: 95, right: 105, bottom: 105 } }
    expect(roamTarget(confined, { x: 100, y: 100 }, 2, .5)).toBeUndefined()
    expect(roamTarget(confined, home, 1, .5)).toBeUndefined()
  })
})
