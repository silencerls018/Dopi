import { describe, expect, it } from 'vitest'
import { petLanding, petWalkTarget, type PetPoint, type PetRect } from './petPaths'

const bounds = { left: 0, right: 600, top: 0, bottom: 400 }
const wall = { left: 260, right: 340, top: -100, bottom: 500 }
const centre = { x: 300, y: 200 }

describe('petLanding', () => {
  it('keeps an empty spot and clamps offscreen drops to the stage', () => {
    expect(petLanding(bounds, [], centre)).toEqual(centre)
    expect(petLanding(bounds, [wall], { x: -80, y: 540 })).toEqual({ x: 0, y: 400 })
    expect(petLanding(bounds, [wall], { x: 301, y: -2 })).toEqual({ x: 340, y: 0 })
  })

  it('can land at a corner made by two different padded obstacles', () => {
    const strip = { left: -500, right: 800, top: 170, bottom: 275 }
    expect(petLanding(bounds, [wall, strip], { x: 306, y: 200 })).toEqual({ x: 340, y: 170 })
  })

  it('keeps subpixel gaps and evaluates simultaneous leading and trailing edges', () => {
    const left = { ...wall, left: -1, right: 210.5 }
    const right = { ...wall, left: 210.75, right: 601 }
    expect(petLanding(bounds, [left, right], centre)).toEqual({ x: 210.75, y: centre.y })
    expect(petLanding(bounds, [left, { ...right, left: 210.5 }], centre)).toEqual({ x: 210.5, y: centre.y })
  })

  it('does not cover the canvas if the viewport is too small or every point is occupied', () => {
    expect(petLanding({ ...bounds, right: -2 }, [], centre)).toBeNull()
    expect(petLanding(bounds, [{ ...wall, left: -1 }, { ...wall, right: 601 }], centre)).toBeNull()
    expect(petLanding(bounds, [], { x: NaN, y: 2 })).toBeNull()
  })

  it('finds the same nearest distance as exhaustive search on small integer layouts', () => {
    const view = { left: 0, top: 0, right: 11, bottom: 13 }
    let seed = 42
    const random = (max: number) => {
      seed = Math.imul(seed, 1664525) + 1013904223 >>> 0
      return Math.floor((seed / 2 ** 32) * max)
    }
    for (let trial = 0; trial < 80; trial++) {
      const blocks: PetRect[] = Array.from({ length: 12 }, () => {
        const left = random(18) - 5, top = random(20) - 5
        return { left, right: left + random(11) + 1, top, bottom: top + random(11) + 1 }
      })
      const drop = { x: random(19) - 3, y: random(21) - 3 }
      const free = (x: number, y: number) => !blocks.some(b => x > b.left && x < b.right && y > b.top && y < b.bottom)
      const distance = (x: number, y: number) => (x - drop.x) ** 2 + (y - drop.y) ** 2
      let best = Infinity
      for (let x = 0; x <= view.right; x++) {
        for (let y = 0; y <= view.bottom; y++) {
          if (free(x, y)) best = Math.min(best, distance(x, y))
        }
      }
      const point = petLanding(view, blocks, drop)
      if (point) expect(free(point.x, point.y)).toBe(true)
      expect(point ? distance(point.x, point.y) : Infinity).toBe(best)
    }
  })
})

describe('petWalkTarget', () => {
  it('reaches a clear point, including along a padded edge', () => {
    const from = { x: wall.left, y: 60 }
    const to = { x: wall.left, y: 340 }
    expect(petWalkTarget(bounds, [wall], from, to)).toEqual(to)
    expect(petWalkTarget(bounds, [], from, { x: from.x + 2, y: 60 })).toEqual({ x: 262, y: 60 })
    expect(petWalkTarget(bounds, [], from, from)).toBeNull()
  })

  it('stops at the first obstacle even when the destination is clear and the obstacle is very thin', () => {
    const thin = { ...wall, left: 151.5, right: 151.75 }
    const points = [{ x: 80, y: 20 }, { x: 550, y: 380 }]
    const forward = petWalkTarget(bounds, [wall, thin], points[0], points[1])
    const backward = petWalkTarget(bounds, [thin, wall], points[1], points[0])
    expect(forward?.x).toBeCloseTo(thin.left)
    expect(backward?.x).toBeCloseTo(wall.right)
    expect(forward?.y).toBeLessThan(120)
  })

  it('turns instead of walking through a nearby node', () => {
    const next = petWalkTarget(bounds, [wall], { x: wall.left, y: 220 }, { x: 430, y: 220 })
    expect(next?.x).toBeLessThanOrEqual(wall.left)
    expect(next?.y).not.toBe(220)
  })

  it('declines to walk from stale, blocked or confined positions', () => {
    expect(petWalkTarget(bounds, [], { x: -1, y: 250 })).toBeNull()
    expect(petWalkTarget(bounds, [wall], centre)).toBeNull()
    expect(petWalkTarget({ left: 299, right: 301, top: 199, bottom: 201 }, [], centre)).toBeNull()
  })

  it('keeps a sequence of free walks inside the same unobstructed area', () => {
    let from: PetPoint = { x: 10, y: 210 }
    for (let step = 0; step < 30; step++) {
      const next = petWalkTarget(bounds, [wall], from)
      if (!next) throw new Error('A clear side of the canvas is available')
      expect(next.x).toBeGreaterThanOrEqual(bounds.left)
      expect(next.x).toBeLessThanOrEqual(wall.left)
      expect(next.y).toBeGreaterThanOrEqual(bounds.top)
      expect(next.y).toBeLessThanOrEqual(bounds.bottom)
      expect(next).not.toEqual(from)
      from = next
    }
  })

  it('does not cycle between corners in a small empty viewport', () => {
    const view = { left: 0, top: 0, right: 210, bottom: 300 }
    const visited = new Set<string>()
    let from = { x: 130, y: 200 }
    for (let i = 0; i < 60; i++) {
      const next = petWalkTarget(view, [], from)
      if (!next) throw new Error('A walk in an empty viewport is available')
      visited.add(JSON.stringify(next))
      from = next
    }
    expect(visited.size).toBe(60)
  })
})
