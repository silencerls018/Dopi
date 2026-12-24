import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  CONNECTION_HIGHLIGHT_COLORS,
  CONNECTION_STYLES, readConnectionStyle, setConnectionStyle, readFilmInteraction,
  readConnectionRevealDelay, setConnectionRevealDelay,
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

  it('defaults to ribbon independently of saved animation, speed and palette choices', () => {
    setFlowStyle('off')
    setConnectionHighlightSpeed(6)
    setConnectionHighlightColor('champagne')
    expect(readConnectionStyle()).toBe('ribbon')
    for (const style of CONNECTION_STYLES) {
      setConnectionStyle(style)
      expect(readConnectionStyle()).toBe(style)
      expect(storage.getItem('oxlyc.connection-style.v1')).toBe(style)
    }
    storage.setItem('oxlyc.connection-style.v1', 'unknown-style')
    expect(readConnectionStyle()).toBe('ribbon')
    expect(readFlowStyle()).toBe('off')
    expect(readConnectionHighlightSpeed()).toBe(6)
    expect(readConnectionHighlightColor()).toBe('champagne')
  })

  it('retains legacy lightning and its interaction setting, then saves new choices as styles', () => {
    storage.setItem('oxlyc.connection-style.v1', 'kitten')
    storage.setItem('oxlyc.connection-edition.v1', 'film')
    storage.setItem('oxlyc.connection-film-interaction.v1', 'false')
    setFlowStyle('off')
    setConnectionRevealDelay(1000)
    setConnectionHighlightSpeed(9)
    setConnectionHighlightColor('iris')
    expect(readConnectionStyle()).toBe('plasmaFilm')
    expect(readFilmInteraction()).toBe(false)
    expect(storage.getItem('oxlyc.connection-style.v1')).toBe('kitten')
    setConnectionStyle('rose')
    expect(readConnectionStyle()).toBe('rose')
    expect(readFlowStyle()).toBe('off')
    expect(readConnectionRevealDelay()).toBe(1000)
    expect(readConnectionHighlightSpeed()).toBe(9)
    expect(readConnectionHighlightColor()).toBe('iris')
  })

  it('retains other installed preferences when legacy settings are invalid', () => {
    storage.setItem('oxlyc.connection-style.v1', 'plasma')
    storage.setItem('oxlyc.connection-edition.v1', 'unknown')
    expect(readConnectionStyle()).toBe('plasma')
  })

  it('validates the delay independently of a stored theme and flow mode', () => {
    const key = 'oxlyc.connection-reveal-delay.v1'
    setConnectionStyle('rose')
    expect(readConnectionRevealDelay()).toBe(250)
    setConnectionRevealDelay(0)
    expect(readConnectionRevealDelay()).toBe(0)
    setConnectionRevealDelay(1000)
    expect(storage.getItem(key)).toBe('1000')
    for (const invalid of ['', '-1', '100000', 'NaN']) {
      storage.setItem(key, invalid)
      expect(readConnectionRevealDelay()).toBe(250)
    }
    expect(readConnectionStyle()).toBe('rose')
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

  it.each(['veil', 'fireflies', 'ripple', 'chime', 'prism', 'koi'] as const)('saves %s independently of color and speed', style => {
    setFlowColor('match')
    setConnectionHighlightSpeed(6)
    setFlowStyle(style)
    expect(storage.getItem('oxlyc.connection-flow-style.v1')).toBe(style)
    expect(readFlowStyle()).toBe(style)
    expect(readFlowColor()).toBe('match')
    expect(readConnectionHighlightSpeed()).toBe(6)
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
