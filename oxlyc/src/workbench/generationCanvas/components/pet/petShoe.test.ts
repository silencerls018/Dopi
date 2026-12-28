import { describe, expect, it } from 'vitest'
import { shoeAt, shoePosition } from './petShoe'

describe('lifting by a shoe', () => {
  it('leaves the hem, sides and face for ordinary drags', () => {
    expect([.44, .56].map(x => shoeAt(x, .92))).toEqual([-1, 1])
    expect([[.5, .81], [.45, .4], [.2, .98], [.8, .89], [.55, 1.1]].map(([x, y]) => shoeAt(x, y))).toEqual([0, 0, 0, 0, 0])
  })

  it('keeps either shoe under the cursor throughout the turn at every scale', () => {
    const cursor = { x: 830, y: 410 }
    for (const size of [98, 167, 294]) for (const side of [-1, 1]) for (const angle of [-193, -105, 0, 66, 180]) {
      const feet = shoePosition({ width: 1670, height: 970, size }, cursor, side, angle)
      const a = angle * Math.PI / 180
      expect(feet.x + size * (.065 * side * Math.cos(a) - .435 * Math.sin(a))).toBeCloseTo(cursor.x)
      expect(feet.y + size * (-.5 + .065 * side * Math.sin(a) + .435 * Math.cos(a))).toBeCloseTo(cursor.y)
    }
  })

  it('prioritizes keeping the hit box accessible at the viewport edges', () => {
    const field = { width: 512, height: 370, size: 294 }
    expect(shoePosition(field, { x: -20, y: -17 }, -1, 180)).toEqual({ x: 147, y: 294 })
    expect(shoePosition(field, { x: 530, y: 410 }, 1, 180)).toEqual({ x: 365, y: 366 })
  })
})
