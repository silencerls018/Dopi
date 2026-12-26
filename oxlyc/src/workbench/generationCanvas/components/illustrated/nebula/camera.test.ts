import { describe, expect, it } from 'vitest'
import { nebulaCameraDepth } from './camera'

describe('Vesper Cloud viewport camera', () => {
  it('moves continuously on either side of 100%, including below the ordinary illustration scale', () => {
    const zoom = [0.2, 0.25, 0.5, 0.79, 0.8, 0.99, 1, 1.01, 1.24, 2, 2.7, 3]
    for (let t = 0; t <= 120; t += 2) {
      const z = zoom.map(ratio => nebulaCameraDepth(t, ratio))
      expect(Math.max(...z)).toBeLessThan(2.81)
      expect(Math.min(...z)).toBeGreaterThan(1.55)
      for (let i = 1; i < z.length; i++) expect(z[i]).toBeLessThan(z[i - 1])
    }
  })
  it('returns to the same depth independently of wheel history or a double-click', () => {
    const sample = [1, 1.24, 2, 0.2, 1.24, 1].map(r => nebulaCameraDepth(4, r))
    expect(sample[1]).toEqual(sample[4])
    expect(sample[0]).toEqual(sample[5])
    expect(sample[3] - sample[2]).toBeGreaterThan(0.55)
  })
  it('uses a safe neutral camera for invalid input and bounds valid ratios', () => {
    for (const z of [0, -1, NaN, Infinity]) expect(nebulaCameraDepth(0, z)).toBe(nebulaCameraDepth(0, 1))
    expect(nebulaCameraDepth(0, 100)).toBe(nebulaCameraDepth(0, 3))
    expect(nebulaCameraDepth(0, 0.01)).toBe(nebulaCameraDepth(0, 0.2))
  })
})
