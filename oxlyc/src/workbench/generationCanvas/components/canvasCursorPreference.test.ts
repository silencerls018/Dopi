import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CANVAS_CURSOR_PRESETS,
  FEATURED_CANVAS_CURSOR_PRESETS,
  hideCanvasCursorPreset,
  readCanvasCursorPreference,
  readCustomCanvasCursor,
  readHiddenCanvasCursorIds,
  removeCustomCanvasCursor,
  restoreHiddenCanvasCursorPresets,
  resolveCanvasCursorCss,
  resolveCanvasCursorSet,
  setCanvasCursorPreference,
  setCustomCanvasCursor,
} from './canvasCursorPreference'

const storage = new Map<string, string>()

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  })
})

describe('canvas cursor preference', () => {
  it('ships the requested cursor families with valid CSS fallbacks', () => {
    expect(FEATURED_CANVAS_CURSOR_PRESETS.map((preset) => preset.id)).toEqual([
      'system',
      'bibataModernIce',
      'bibataModernClassic',
      'capitaineDark',
      'capitaineLight',
    ])
    expect(CANVAS_CURSOR_PRESETS).toHaveLength(85)
    expect(CANVAS_CURSOR_PRESETS.filter((preset) => preset.source === 'Catppuccin')).toHaveLength(64)
    expect(CANVAS_CURSOR_PRESETS.filter((preset) => preset.source === 'Apple Catppuccin')).toHaveLength(10)
    expect(CANVAS_CURSOR_PRESETS.filter((preset) => preset.source === 'Kenney')).toHaveLength(4)
    expect(CANVAS_CURSOR_PRESETS.filter((preset) => preset.source === 'Phinger')).toHaveLength(1)
    expect(CANVAS_CURSOR_PRESETS.filter((preset) => preset.source === 'Blue Archive')).toHaveLength(1)
    for (const preset of CANVAS_CURSOR_PRESETS) {
      expect(preset.preview).toMatch(/^data:image\/(?:svg\+xml|png|x-icon)/)
      expect(resolveCanvasCursorCss(preset.id)).toMatch(/default$/)
      expect(Object.keys(resolveCanvasCursorSet(preset.id))).toHaveLength(15)
      expect(Object.values(resolveCanvasCursorSet(preset.id)).every((cursor) => typeof cursor === 'string' && cursor.length > 0)).toBe(true)
    }
  })

  it('persists removed presets and safely resets an active removed cursor', () => {
    setCanvasCursorPreference('catppuccin-mocha-pink')
    hideCanvasCursorPreset('catppuccin-mocha-pink')
    expect(readHiddenCanvasCursorIds()).toEqual(['catppuccin-mocha-pink'])
    expect(readCanvasCursorPreference()).toBe('system')

    restoreHiddenCanvasCursorPresets()
    expect(readHiddenCanvasCursorIds()).toEqual([])
  })

  it('persists a preset and falls back from unknown values', () => {
    setCanvasCursorPreference('bibataModernIce')
    expect(readCanvasCursorPreference()).toBe('bibataModernIce')
    storage.set('oxlyc.canvas-cursor-preset.v1', 'unknown')
    expect(readCanvasCursorPreference()).toBe('system')
  })

  it('activates and removes a normalized custom cursor', () => {
    const custom = 'data:image/png;base64,AAAA'
    setCustomCanvasCursor(custom)
    expect(readCanvasCursorPreference()).toBe('custom')
    expect(readCustomCanvasCursor()).toBe(custom)
    expect(resolveCanvasCursorCss('custom')).toContain(custom)
    removeCustomCanvasCursor()
    expect(readCanvasCursorPreference()).toBe('system')
    expect(readCustomCanvasCursor()).toBeNull()
  })
})
