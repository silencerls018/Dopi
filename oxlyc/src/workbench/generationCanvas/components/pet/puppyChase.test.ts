import { describe, expect, it } from 'vitest'
import { puppyChase } from './puppyChase'
import { puppyHome } from './puppyPaths'
import { petWalkTarget, type PetPoint, type PetRect } from './petPaths'
import { distance, measureGarden, type Garden } from './petStage'

function board(width: number, height: number, raw: PetRect[] = []) {
  return measureGarden({
    clientWidth: width, clientHeight: height,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height }),
    querySelectorAll: () => raw.map(r => ({
      matches: () => false, closest: () => null,
      getBoundingClientRect: () => ({ ...r, width: r.right - r.left, height: r.bottom - r.top }),
    })),
  } as unknown as HTMLElement)
}

function follow(map: Pick<Garden, 'bounds' | 'blocks'>, start: PetPoint, path: PetPoint[]) {
  expect(path.length).toBeGreaterThan(0)
  for (const to of path) {
    expect(petWalkTarget(map.bounds, map.blocks, start, to)).toEqual(to)
    start = to
  }
  return start
}

function verify(field: Garden, roll: number, girl = field.home!, dog = puppyHome(field)!) {
  const home = puppyHome(field)!
  const trip = puppyChase(field, girl, dog, home, () => roll)!
  expect(trip.rounds).toHaveLength(3)
  const ground = {
    bounds: { left: 41, right: field.width - 41, top: 68, bottom: field.height },
    blocks: field.raw.map(r => ({ left: r.left - 41, right: r.right + 41, top: r.top, bottom: r.bottom + 68 })),
  }
  for (const [i, step] of trip.rounds.entries()) {
    const puppy = follow(ground, dog, step.dog)
    const ranran = follow(field, girl, step.girl)
    for (const length of [distance(dog, puppy), distance(girl, ranran)]) {
      expect(length).toBeGreaterThanOrEqual(field.width > 1000 && !field.raw.length ? 180 : 52)
      expect(length).toBeLessThanOrEqual(380)
    }
    expect(ranran.y).toBe(puppy.y)
    expect(distance(ranran, puppy)).toBeCloseTo(i === 2 ? 54 : 62)
    expect(petWalkTarget(field.bounds, field.blocks, ranran, puppy)).toEqual(puppy)
    dog = puppy
    girl = ranran
  }
  expect((dog.x - girl.x) * (home.x - dog.x)).toBeGreaterThan(0)
  const span = Math.abs(home.x - dog.x)
  expect(span).toBeLessThanOrEqual(295)
  if (!field.raw.length && field.width > 1000) expect(span).toBeGreaterThanOrEqual(145)
  const { flight } = trip
  expect(flight[0]).toEqual(dog)
  expect(flight.at(-1)).toEqual(home)
  const lift = (dog.y + home.y) / 2 - flight[(flight.length - 1) / 2].y
  expect(lift).toBeGreaterThanOrEqual(50)
  expect(lift).toBeLessThanOrEqual(105)
  for (const [i, p] of flight.entries()) {
    const t = i / (flight.length - 1)
    expect(p.x).toBeCloseTo(dog.x * (1 - t) + home.x * t)
    expect(p.y).toBeCloseTo(dog.y * (1 - t) + home.y * t - 4 * lift * t * (1 - t))
    expect(p.y).toBeGreaterThanOrEqual(60)
    expect(p.y).toBeLessThanOrEqual(field.height - 10)
    for (const r of field.raw) {
      expect(p.x + 30 <= r.left || p.x - 30 >= r.right || p.y - 60 >= r.bottom || p.y + 10 <= r.top).toBe(true)
    }
  }
  return trip
}

describe('three-round garden chase', () => {
  it.each([0, .15, .5, .99])('lines up the final kick after three distinct sprints (%s)', roll => {
    verify(board(1360, 840), roll)
  })

  it.each([[320, 240], [235, 600], [440, 340]])('uses shorter escapes in a %i × %i garden', (w, h) => {
    verify(board(w, h), .5)
  })

  const girl = { x: 170, y: 363 }, dog = { x: 258, y: 352 }
  const wall = { left: 415, right: 520, top: 0, bottom: 530 }
  it('rounds the corner on the third dash before launching past a card', () => {
    const field = board(960, 720, [wall])
    const last = verify(field, 0, girl, dog).rounds[2]
    expect(last.dog.length + last.girl.length).toBeGreaterThan(2)
  })

  it('takes a lower or offset arc if a toolbar interrupts the usual flight', () => {
    const empty = board(1360, 840)
    const arc = verify(empty, .5).flight
    const middle = arc[(arc.length - 1) / 2]
    const toolbar = { left: middle.x - 8, right: middle.x + 8, top: middle.y - 36, bottom: middle.y - 24 }
    const map = board(1360, 840, [toolbar])
    expect(puppyHome(map)).toEqual(puppyHome(empty))
    expect(verify(map, .5).flight).not.toEqual(arc)
  })

  it('declines the entire game when the return is sealed or no room is left', () => {
    const sealed = board(960, 720, [{ ...wall, bottom: 720 }])
    expect(puppyChase(sealed, girl, dog, puppyHome(sealed)!, () => .3)).toBeUndefined()
    expect(puppyChase(board(128, 145), { x: 64, y: 115 }, { x: 72, y: 83 }, dog)).toBeUndefined()
    const crowded = board(960, 720, Array.from({ length: 320 }, () => ({ ...wall, bottom: 720 })))
    expect(puppyChase(crowded, girl, dog, puppyHome(crowded)!, () => .9)).toBeUndefined()
  })
})
