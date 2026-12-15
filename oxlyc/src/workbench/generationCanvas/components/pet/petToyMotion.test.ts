import { describe, expect, it } from 'vitest'
import { playthings } from './petPlaythings'
import { toyFlight } from './petToyMotion'

const start = { x: 80, y: 210 }
const end = { x: 390, y: 260 }

describe('playroom trajectories', () => {
  it.each(playthings)('keeps %s inside the checked corridor, including short and uphill throws', item => {
    for (const [a, b] of [[start, end], [end, start], [{ x: 200, y: 50 }, { x: 200, y: 50 }],
      [{ x: 700, y: 50 }, { x: 70, y: 785 }], [{ x: 60, y: 800 }, { x: 84, y: 52 }]]) {
      for (const ms of [780, 1150, 1600]) {
        const frames = toyFlight(item, a, b, ms)
        expect(frames.length).toBeGreaterThanOrEqual(36)
        expect(frames.length).toBeLessThanOrEqual(60)
        expect(frames[0]).toMatchObject({ ...a, offset: 0, squash: 1 })
        expect(frames.at(-1)).toMatchObject({ ...b, offset: 1, squash: 1 })
        expect(frames.every(({ x, y, offset, angle, squash }, i) =>
          Number.isFinite(angle) && squash > .5 && squash <= 1.15 &&
          x >= Math.min(a.x, b.x) && x <= Math.max(a.x, b.x) &&
          y >= Math.max(26, Math.min(a.y, b.y) - 115) && y <= Math.max(a.y, b.y) &&
          (!i || (offset > frames[i - 1].offset && (x - frames[i - 1].x) * (b.x - a.x) >= 0)),
        )).toBe(true)
        expect(frames.some(f => f.y === b.y && f.squash < 1)).toBe(true)
      }
    }
  })

  it('samples the ball touching down and rebounding to successively lower heights', () => {
    const frames = toyFlight('ball', start, end, 1200)
    const hits = frames.filter((f, i) => f.y === end.y && (i === 0 || frames[i - 1].y < end.y))
    expect(hits).toHaveLength(4)
    const heights = hits.map((hit, i) => {
      expect(hit.squash).toBeLessThan(1)
      return end.y - Math.min(...frames.filter(f => f.offset >= (hits[i - 1]?.offset ?? 0) && f.offset < hit.offset).map(f => f.y))
    })
    expect(heights[3]).toBeGreaterThan(0)
    for (let i = 1; i < heights.length; i++) expect(heights[i] / heights[i - 1]).toBeCloseTo(.64 ** 2)
    expect(frames.at(-1)!.angle).toBeGreaterThan(720)
  })

  it('lands softly, glides, or coasts according to the prop without reversing a mirrored rotation', () => {
    const flight = (item: typeof playthings[number]) => toyFlight(item, start, end, 1060)
    const contact = (item: typeof playthings[number]) => flight(item).find(f => f.y === end.y)!
    expect(contact('bunny').squash).toBeLessThan(contact('block').squash)
    expect(contact('plane').offset).toBeGreaterThan(contact('train').offset)
    expect(flight('train').at(-1)!.angle).toBeCloseTo(0)
    expect(flight('top').at(-1)!.angle).toBeLessThan(-40)
    const yarn = toyFlight('yarn', end, start, 1060)
    expect(yarn.every((f, i) => !i || f.angle >= yarn[i - 1].angle)).toBe(true)
    expect(yarn.at(-1)!.angle).toBeCloseTo(flight('yarn').at(-1)!.angle)
  })
})
