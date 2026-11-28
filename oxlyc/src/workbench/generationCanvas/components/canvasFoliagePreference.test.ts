import { describe, it, expect } from 'vitest'
import { DEFAULT_FOLIAGE_OPTIONS, normalizeFoliageOptions } from './canvasFoliagePreference'
import { normalizeCanvasAppearance, isStarfieldActive, randomizeCanvasStarfield } from './canvasAppearancePreference'

describe('botanical preview preferences', () => {
  it('is opt-in, survives reload and performance suspension, and preserves ordinary appearance', () => {
    expect(normalizeCanvasAppearance(null).starfield).toBe(false)
    const value = normalizeCanvasAppearance({ starfield: true, starfieldStyle: 'foliage', style: 'grid', color: 'mistGreen' })
    expect(normalizeCanvasAppearance(JSON.parse(JSON.stringify(value)))).toEqual(value)
    expect(isStarfieldActive(value, true)).toBe(false)
    expect(isStarfieldActive(value, false)).toBe(true)
    expect(randomizeCanvasStarfield(value, false, () => 0)).toEqual({ ...value, starfieldStyle: 'stars' })
    expect(normalizeCanvasAppearance({ ...value, starfield: false })).toEqual({ ...value, starfield: false })
  })
  it('bounds persisted camera and motion controls without accepting invalid numeric values', () => {
    expect(normalizeFoliageOptions(null)).toEqual(DEFAULT_FOLIAGE_OPTIONS)
    expect(normalizeFoliageOptions({ strength: 2, viewX: -99, viewY: 99 })).toEqual({ strength: 1, viewX: -1, viewY: 1 })
    expect(normalizeFoliageOptions({ strength: NaN, viewX: Infinity, viewY: '0.3' })).toEqual(DEFAULT_FOLIAGE_OPTIONS)
    expect(normalizeFoliageOptions({ strength: 0, viewX: -0.8, viewY: 0.3 })).toEqual({ strength: 0, viewX: -0.8, viewY: 0.3 })
  })
})
