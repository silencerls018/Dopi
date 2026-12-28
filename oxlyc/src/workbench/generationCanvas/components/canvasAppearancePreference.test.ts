import { describe, expect, it, vi } from 'vitest'
import {
  CANVAS_BACKGROUND_COLORS,
  CANVAS_BACKGROUND_COLOR_VALUES,
  DEFAULT_CANVAS_APPEARANCE,
  normalizeCanvasAppearance,
  randomizeCanvasStarfield,
  STARFIELD_STYLES,
  isStarfieldActive,
  setCanvasEndTimeBackground,
  vesperCloudBrightness,
  vesperFlight,
} from './canvasAppearancePreference'

describe('canvasAppearancePreference', () => {
  it.each(['nebula', 'vesper', 'vesperCloud'])('restores %s as a distinct background after an upgrade', starfieldStyle => {
    const saved = { style: 'grid', color: 'coolGray', starfield: true, starfieldStyle }
    expect(normalizeCanvasAppearance(saved)).toEqual(saved)
  })
  it('enables deep space flight only after opting in and keeps brightness independent', () => {
    const key = 'oxlyc.canvas-light.v1.vesperCloud.flight'
    const data = new Map([['oxlyc.canvas-light.v1.vesperCloud.brightness', '74']])
    vi.stubGlobal('window', { localStorage: {
      getItem: (name: string) => data.get(name) ?? null,
      setItem: (name: string, value: string) => data.set(name, value),
    } })
    try {
      expect(vesperFlight.read()).toBe(false)
      expect(data.has(key)).toBe(false)
      data.set(key, 'invalid')
      expect(vesperFlight.read()).toBe(false)
      vesperFlight.set(true)
      expect(data.get(key)).toBe('true')
      expect(vesperFlight.read()).toBe(true)
      expect(vesperCloudBrightness.read()).toBe(74)
      vesperFlight.set(false)
      expect(data.get(key)).toBe('false')
      expect(vesperFlight.read()).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('stores Vesper Nebula brightness separately and keeps the old canvas preference intact', () => {
    const appearanceKey = 'oxlyc.canvas-appearance.v1'
    const brightnessKey = 'oxlyc.canvas-light.v1.vesperCloud.brightness'
    const oldPreference = '{"starfield":true,"starfieldStyle":"nebula"}'
    const data = new Map([[appearanceKey, oldPreference]])
    vi.stubGlobal('window', { localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    } })
    try {
      expect(vesperCloudBrightness.read()).toBe(60)
      expect(data.size).toBe(1)
      vesperCloudBrightness.set(77)
      expect(vesperCloudBrightness.read()).toBe(77)
      expect(data.get(brightnessKey)).toBe('77')
      expect(data.get(appearanceKey)).toBe(oldPreference)
      for (const [raw, expected] of [['', 60], ['bad', 60], ['-4', 0], ['105', 100], ['78.6', 79]] as const) {
        data.set(brightnessKey, raw)
        expect(vesperCloudBrightness.read()).toBe(expected)
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('can randomly enable every effect from an ordinary background without changing its settings', () => {
    const appearance = normalizeCanvasAppearance({ style: 'grid', color: 'mistBlue', starfieldStyle: 'nebula' })
    for (const [index, mode] of STARFIELD_STYLES.entries()) {
      const chosen = randomizeCanvasStarfield(appearance, false, () => (index + 0.5) / STARFIELD_STYLES.length)
      expect(chosen).toEqual({ style: 'grid', color: 'mistBlue', starfield: true, starfieldStyle: mode })
    }
  })
  it('does not choose or enable an effect in performance mode', () => {
    for (const starfield of [true, false]) {
      const appearance = normalizeCanvasAppearance({ starfield, starfieldStyle: 'nebula' })
      expect(randomizeCanvasStarfield(appearance, true, () => { throw new Error('Must not sample while disabled') })).toBe(appearance)
    }
  })
  it('keeps the trial opt-in and preserves normal background choices when toggled', () => {
    const appearance = normalizeCanvasAppearance({ style: 'grid', color: 'mistBlue' })
    expect(appearance.starfield).toBe(false)
    const enabled = setCanvasEndTimeBackground(appearance, true, false)
    expect(enabled).toEqual({ style: 'grid', color: 'mistBlue', starfield: true, starfieldStyle: 'endTime' })
    expect(normalizeCanvasAppearance(enabled)).toEqual(enabled)
    const disabled = setCanvasEndTimeBackground(enabled, false, false)
    expect(disabled).toEqual({ ...enabled, starfield: false })
    expect(isStarfieldActive(disabled, false)).toBe(false)
    expect(setCanvasEndTimeBackground(disabled, true, false)).toEqual(enabled)
  })
  it('excludes the current effect while allowing every other effect, including both 3D scenes', () => {
    for (const current of STARFIELD_STYLES) {
      const appearance = normalizeCanvasAppearance({ starfield: true, starfieldStyle: current })
      const samples = Array.from({ length: STARFIELD_STYLES.length - 1 }, (_, index) =>
        randomizeCanvasStarfield(appearance, false, () => (index + 0.5) / (STARFIELD_STYLES.length - 1)).starfieldStyle)
      expect(samples).not.toContain(current)
      expect(new Set(samples)).toEqual(new Set(STARFIELD_STYLES.filter(style => style !== current)))
    }
  })
  it('suspends the trial in performance mode without erasing its persisted choice', () => {
    const trial = normalizeCanvasAppearance({ starfield: true, starfieldStyle: 'endTime' })
    expect(isStarfieldActive(trial, true)).toBe(false)
    expect(setCanvasEndTimeBackground(trial, false, true)).toBe(trial)
    expect(setCanvasEndTimeBackground(DEFAULT_CANVAS_APPEARANCE, true, true)).toBe(DEFAULT_CANVAS_APPEARANCE)
    expect(isStarfieldActive(trial, false)).toBe(true)
    expect(normalizeCanvasAppearance({ starfieldStyle: 'endTime' }).starfield).toBe(false)
  })
  it('restores the chosen starfield after leaving performance mode', () => {
    const appearance = normalizeCanvasAppearance({ starfield: true, starfieldStyle: 'nebula' })
    expect(isStarfieldActive(appearance, false)).toBe(true)
    expect(isStarfieldActive(appearance, true)).toBe(false)
    expect(appearance.starfieldStyle).toBe('nebula')
    expect(isStarfieldActive(appearance, false)).toBe(true)
    expect(isStarfieldActive({ ...appearance, starfield: false }, false)).toBe(false)
  })
  it('validates all effect modes and migrates older preferences', () => {
    for (const starfieldStyle of STARFIELD_STYLES) {
      expect(normalizeCanvasAppearance({ starfieldStyle }).starfieldStyle).toBe(starfieldStyle)
    }
    expect(normalizeCanvasAppearance({ starfield: true }).starfieldStyle).toBe('stars')
    expect(normalizeCanvasAppearance({ starfieldStyle: 'bad' }).starfieldStyle).toBe('stars')
  })
  it('keeps every semantic color bound to a theme-specific canvas token', () => {
    expect(new Set(Object.values(CANVAS_BACKGROUND_COLOR_VALUES)).size).toBe(CANVAS_BACKGROUND_COLORS.length)
    for (const color of CANVAS_BACKGROUND_COLORS) {
      const saved = { ...DEFAULT_CANVAS_APPEARANCE, color, style: 'solid' }
      expect(normalizeCanvasAppearance(saved)).toEqual(saved)
      expect(CANVAS_BACKGROUND_COLOR_VALUES[color]).toMatch(/^var\(--generation-canvas-color-[a-z-]+\)$/)
    }
    expect(CANVAS_BACKGROUND_COLOR_VALUES.default).toBe('var(--generation-canvas-color-default)')
    expect(CANVAS_BACKGROUND_COLOR_VALUES.paperWhite).toBe('var(--generation-canvas-color-paper-white)')
    expect(CANVAS_BACKGROUND_COLOR_VALUES.lightPurple).toBe('var(--generation-canvas-color-light-purple)')
  })

  it('accepts supported style and color values', () => {
    expect(normalizeCanvasAppearance({ style: 'grid', color: 'coolGray' })).toEqual({
      style: 'grid',
      color: 'coolGray',
      starfield: false,
      starfieldStyle: 'stars',
    })
  })

  it('falls back field-by-field for corrupt persisted preferences', () => {
    expect(normalizeCanvasAppearance({ style: 'photo', color: 'neon' })).toEqual(DEFAULT_CANVAS_APPEARANCE)
    expect(normalizeCanvasAppearance({ style: 'solid', color: 42 })).toEqual({
      style: 'solid',
      color: 'default',
      starfield: false,
      starfieldStyle: 'stars',
    })
  })

  it('persists the generation canvas starfield independently', () => {
    expect(normalizeCanvasAppearance({ style: 'dots', color: 'default', starfield: true })).toEqual({
      style: 'dots',
      color: 'default',
      starfield: true,
      starfieldStyle: 'stars',
    })
  })
})
