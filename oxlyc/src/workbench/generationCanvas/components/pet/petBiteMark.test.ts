import { describe, expect, it } from 'vitest'
import { biteMark } from './petBiteMark'
import { snacks } from './petGnaw'

describe('tooth marks', () => {
  it.each(snacks)('keeps %s cuts connected to the edge and inside the approved area', snack => {
    for (const radius of [.8, 2, 10, 80]) {
      let previous = 0
      for (const hit of [1, 2, 3, 4, 21]) {
        const path = biteMark(snack, hit, radius)
        expect(path[0][0]).toBe(0)
        expect(path.at(-1)![0]).toBe(0)
        expect(path[0][1]).toBeLessThan(path.at(-1)![1])
        expect(path.slice(1, -1).every(([x]) => x > 0)).toBe(true)
        expect(path.every(([x, y]) => x < 2.5 * radius && Math.abs(y) < 2.5 * radius)).toBe(true)
        const depth = Math.max(...path.map(([x]) => x))
        if (hit <= 4) expect(depth).toBeGreaterThan(previous)
        else expect(depth).toBe(previous)
        previous = depth
      }
    }
  })
  it('distinguishes shallow nibbles, broken corners, big bites and hearts', () => {
    const paths = snacks.map(snack => biteMark(snack, 4, 10))
    expect(new Set(paths.map(path => JSON.stringify(path))).size).toBe(4)
    const [shallow, broken, deep] = paths.map(points => Math.max(...points.map(([x]) => x)))
    expect(shallow).toBeLessThan(broken)
    expect(broken).toBeLessThan(deep)
  })
})
