import { describe, expect, it } from 'vitest'
import { petWalkTarget } from './petPaths'
import { playthings } from './petPlaythings'
import { distance, measureGarden } from './petStage'
import { planScatter, stumbleSpot, toyTrip } from './petToyLayout'

function empty(width = 1360, height = 840) {
  return measureGarden({
    clientWidth: width, clientHeight: height,
    getBoundingClientRect: () => ({ width, height }),
    querySelectorAll: () => [],
  } as unknown as HTMLElement)
}

describe('playroom placement', () => {
  const field = empty()
  const start = { x: 580, y: 410 }
  const goal = { x: 910, y: 370 }
  it('rejects a high throw over a toolbar even when the walk underneath is clear', () => {
    const trip = toyTrip(field, start, goal, 'ball')!
    const apex = trip.samples.reduce((a, b) => a.y < b.y ? a : b)
    const bar = { left: apex.x - 2, right: apex.x + 2, top: apex.y - 2, bottom: apex.y + 2 }
    expect(toyTrip({ ...field, raw: [bar] }, start, goal, 'ball')).toBeUndefined()
  })
  it('rejects an unreachable toy even if it can fly over a card', () => {
    const block = { left: 685, right: 700, top: 350, bottom: 465 }
    expect(toyTrip({ ...field, blocks: [block] }, start, goal, 'duck')).toBeUndefined()
  })
  it('keeps mail and flowers clear and avoids an unsafe board', () => {
    expect(toyTrip(field, start, field.home!, 'block')).toBeUndefined()
    expect(planScatter(empty(190, 340), start, playthings)).toEqual([])
    expect(planScatter({ ...field, raw: [field.bounds] }, start, playthings)).toEqual([])
  })
  it('leaves the toy visible when she trips and skips the stumble if the detour is obstructed', () => {
    const trip = toyTrip(field, start, goal, 'bunny')!
    const spot = stumbleSpot(field, start, trip)!
    expect(distance(spot, trip.end)).toBeGreaterThan(60)
    const obstacle = { left: spot.x - 2, right: spot.x + 2, top: spot.y - 2, bottom: spot.y + 2 }
    expect(stumbleSpot({ ...field, blocks: [obstacle] }, start, trip)).toBeUndefined()
  })
  it('spreads the toys even for a constant random value', () => {
    const trips = planScatter(field, start, playthings, () => .5)
    expect(trips.map(t => t.item)).toEqual(playthings)
    expect(trips.filter(t => t.kick).map(t => t.item)).toEqual(['ball', 'yarn'])
    expect(trips.some(t => t.left)).toBe(true)
    expect(trips.some(t => !t.left)).toBe(true)
    for (const trip of trips) {
      expect(trips.filter(t => distance(t.end, trip.end) < 76)).toEqual([trip])
    }
  })
  it('clears the viewport on every flight and allows the trip back to the chest', () => {
    for (const garden of [empty(390, 300), empty(850, 420), field]) {
      const { bounds, blocks, home, width, height } = garden
      for (const feet of [home!, { x: bounds.left, y: bounds.top }, { x: bounds.right, y: bounds.bottom }]) {
        for (const value of [0, .2, .6, .9999]) {
          const trips = planScatter(garden, feet, playthings, () => value)
          expect(trips.length, JSON.stringify({ width, feet, value })).toBeGreaterThan(0)
          for (const { fetch, samples } of trips) {
            expect(petWalkTarget(bounds, blocks, fetch, feet)).toEqual(feet)
            expect(samples.every(({ x, y }) => x >= 25 && x <= width - 25 && y >= 25 && y <= height - 25)).toBe(true)
          }
        }
      }
    }
  })
})
