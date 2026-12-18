import { afterEach, describe, expect, it, vi } from 'vitest'
import { canvasTheme, canvasThemeMotion } from './canvasThemePreference'

const themeKey = 'oxlyc.canvas-theme.v1'
const motionKey = 'oxlyc.canvas-theme-motion.v1'
const backgroundKey = 'oxlyc.canvas-appearance.v1'
function setup() {
  const values = new Map([[backgroundKey, '{"style":"grid","starfield":true,"starfieldStyle":"vesper"}']])
  vi.stubGlobal('window', { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } })
  return values
}
afterEach(() => vi.unstubAllGlobals())

describe('canvas theme preference', () => {
  it('preserves classic on first launch, upgrade and invalid preferences', () => {
    const values = setup()
    expect(canvasTheme.read()).toBe('classic')
    values.set(themeKey, 'obsolete')
    values.set(motionKey, 'invalid')
    expect(canvasTheme.read()).toBe('classic')
    expect(canvasThemeMotion.read()).toBe(true)
  })

  it('round trips appearance and motion independently of backgrounds', () => {
    const values = setup(), previous = values.get(backgroundKey)
    canvasTheme.set('flow')
    canvasThemeMotion.set(false)
    canvasTheme.set('classic')
    expect(values.get(themeKey)).toBe('classic')
    canvasTheme.set('flow')
    expect(values.get(themeKey)).toBe('flow')
    expect(canvasThemeMotion.read()).toBe(false)
    expect(values.get(backgroundKey)).toBe(previous)
  })

  it('keeps controls usable if settings storage is unavailable', () => {
    vi.stubGlobal('window', { get localStorage() { throw new Error('Storage unavailable') } })
    expect(canvasTheme.read()).toBe('classic')
    canvasTheme.set('flow')
    expect(canvasTheme.read()).toBe('flow')
    setup()
    canvasTheme.set('classic')
  })
})
