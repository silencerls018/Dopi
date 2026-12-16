import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CONNECTION_HIGHLIGHT_COLORS,
  connectionHighlightEnabled,
  connectionHighlightColorValue,
  connectionHighlightDurationSeconds,
  readConnectionHighlightColor,
  readConnectionHighlightSpeed,
  setConnectionHighlightColor,
  setConnectionHighlightSpeed,
  readFlowColor, readFlowStyle, setFlowColor, setFlowStyle,
} from './connectionHighlightPreference'

describe('connection highlight preference', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size },
  } as Storage

  beforeEach(() => {
    values.clear()
    Object.defineProperty(globalThis, 'window', { value: { localStorage: storage }, configurable: true })
  })
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })

  it('keeps the default and all existing choices alongside iris', () => {
    expect(CONNECTION_HIGHLIGHT_COLORS.map(option => option.id).sort()).toEqual([
      'auroraTeal', 'champagne', 'default', 'iris', 'moonstone', 'roseQuartz', 'sageMist', 'smokyAmethyst',
    ])
    expect(CONNECTION_HIGHLIGHT_COLORS[0].id).toBe('default')
    expect(new Set(CONNECTION_HIGHLIGHT_COLORS.map((option) => option.value)).size).toBe(CONNECTION_HIGHLIGHT_COLORS.length)
  })

  it('persists a valid selection and rejects unknown stored values', () => {
    setConnectionHighlightColor('smokyAmethyst')
    expect(readConnectionHighlightColor()).toBe('smokyAmethyst')
    storage.setItem('oxlyc.connection-highlight-color.v1', 'neon-red')
    expect(readConnectionHighlightColor()).toBe('default')
  })

  it('disables the animated highlight in the default state', () => {
    expect(readConnectionHighlightColor()).toBe('default')
    expect(connectionHighlightEnabled('default')).toBe(false)
    expect(connectionHighlightEnabled('moonstone')).toBe(true)
  })

  it('starts with white trails independently of old outline and speed choices', () => {
    setConnectionHighlightColor('champagne')
    setConnectionHighlightSpeed(7)
    expect(readFlowStyle()).toBe('stream')
    expect(readFlowColor()).toBe('white')
    setFlowColor('match')
    setFlowStyle('pulse')
    expect(readFlowStyle()).toBe('pulse')
    setFlowStyle('off')
    expect(readFlowStyle()).toBe('off')
    expect(readFlowColor()).toBe('match')
    expect(readConnectionHighlightColor()).toBe('champagne')
    expect(readConnectionHighlightSpeed()).toBe(7)
  })

  it('recovers from invalid animation preferences without changing the graph', () => {
    storage.setItem('oxlyc.connection-flow-style.v1', 'invalid')
    storage.setItem('oxlyc.connection-flow-color.v1', 'invalid')
    expect(readFlowStyle()).toBe('stream')
    expect(readFlowColor()).toBe('white')
  })

  it('resolves every preset to a CSS color', () => {
    for (const option of CONNECTION_HIGHLIGHT_COLORS) {
      expect(connectionHighlightColorValue(option.id)).toBe(option.value)
    }
  })

  it('persists a bounded speed and maps slow-to-fast onto long-to-short durations', () => {
    expect(readConnectionHighlightSpeed()).toBe(4)
    setConnectionHighlightSpeed(8)
    expect(readConnectionHighlightSpeed()).toBe(8)
    expect(connectionHighlightDurationSeconds(1)).toBeGreaterThan(connectionHighlightDurationSeconds(10))
    setConnectionHighlightSpeed(99)
    expect(readConnectionHighlightSpeed()).toBe(10)
  })
})
