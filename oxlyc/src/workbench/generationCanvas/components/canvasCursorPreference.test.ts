import { beforeEach, describe, expect, it, vi } from 'vitest'
import { enSettings, zhSettings } from '../../../i18n/locales/settings'
import {
  CANVAS_CURSOR_COLLECTIONS,
  CANVAS_CURSOR_PRESETS,
  readCanvasCursorPreference,
  readCustomCanvasCursor,
  removeCustomCanvasCursor,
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
  it('features original drawings with matching preview, hotspot and native tool cursors', () => {
    const [system, ...drawings] = CANVAS_CURSOR_PRESETS
    expect(readCanvasCursorPreference()).toBe('system')
    expect(system.id).toBe('system')
    expect(system.css).toBe('default')
    expect(new Set(CANVAS_CURSOR_PRESETS.map((preset) => preset.id)).size).toBe(CANVAS_CURSOR_PRESETS.length)
    expect(Object.keys(resolveCanvasCursorSet('system'))).toHaveLength(15)
    expect(drawings).toHaveLength(59)
    expect(new Set(drawings.map((item) => item.preview)).size).toBe(drawings.length)
    for (const preset of drawings) {
      expect(preset.id).toMatch(/^dopi-/)
      expect(decodeURIComponent(preset.preview)).toContain('width="32" height="32" viewBox="0 0 32 32"')
      expect(preset.css.startsWith(`url("${preset.preview}") `)).toBe(true)
      const centered = preset.id === 'dopi-focus' || preset.id === 'dopi-cyber-lock'
      expect(preset.css).toMatch(centered ? / 16 16, default$/ : / [3-6] [34], default$/)
      expect(resolveCanvasCursorSet(preset.id)).toEqual({ ...resolveCanvasCursorSet('system'), default: preset.css })
    }
  })

  it('lists each preset once and restores every style with a localized name', () => {
    expect(CANVAS_CURSOR_COLLECTIONS.map(group => group.id)).toEqual(['classic', 'cyber', 'candy', 'retro', 'ink'])
    expect(CANVAS_CURSOR_COLLECTIONS.flatMap(group => group.presets)).toEqual(CANVAS_CURSOR_PRESETS)
    for (const group of CANVAS_CURSOR_COLLECTIONS) {
      expect(group.presets).toHaveLength(12)
      expect(group.presets.some(preset => preset.preview === group.cover)).toBe(true)
      for (const { general } of [zhSettings, enSettings]) {
        expect(general.canvasCursorStyles[group.id]).toBeTruthy()
        const names = group.presets.map(preset => general.canvasCursorPresets[preset.id])
        expect(names.every(Boolean)).toBe(true)
        expect(new Set(names).size).toBe(names.length)
      }
      for (const preset of group.presets) {
        setCanvasCursorPreference(preset.id)
        expect(readCanvasCursorPreference()).toBe(preset.id)
        expect(resolveCanvasCursorCss(preset.id)).toBe(preset.css)
      }
    }
  })

  it('uses the system pointer for retired or unknown IDs without losing a saved upload', () => {
    const upload = 'data:image/png;base64,AAAA'
    setCustomCanvasCursor(upload)
    for (const id of ['bibataModernIce', 'capitaineDark', 'catppuccin-mocha-pink', 'macos-black', 'kenney-pixel', 'blue-archive', 'phinger-dark', 'unknown']) {
      storage.set('oxlyc.canvas-cursor-preset.v1', id)
      expect(readCanvasCursorPreference()).toBe('system')
      expect(resolveCanvasCursorSet(id)).toEqual(resolveCanvasCursorSet('system'))
      expect(readCustomCanvasCursor()).toBe(upload)
    }
  })

  it('keeps original drawings available even when older versions hid them', () => {
    storage.set('oxlyc.canvas-cursor-hidden.v1', JSON.stringify(['dopi-prism']))
    setCanvasCursorPreference('dopi-prism')
    expect(readCanvasCursorPreference()).toBe('dopi-prism')
  })

  it('falls back when the selected upload is missing or malformed', () => {
    storage.set('oxlyc.canvas-cursor-preset.v1', 'custom')
    expect(readCanvasCursorPreference()).toBe('system')
    storage.set('oxlyc.canvas-cursor-custom.v1', 'not-an-image')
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

  it('keeps the selected drawing when an unused upload is removed', () => {
    setCustomCanvasCursor('data:image/png;base64,AAAA')
    setCanvasCursorPreference('dopi-prism')
    removeCustomCanvasCursor()
    expect(readCanvasCursorPreference()).toBe('dopi-prism')
    expect(readCustomCanvasCursor()).toBeNull()
  })
})
