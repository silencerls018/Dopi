import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readCreationBackgroundMode, setCreationBackgroundMode } from './creationBackgroundPreference'

describe('creation background preference', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } as Storage

  beforeEach(() => {
    values.clear()
    Object.defineProperty(globalThis, 'window', { value: { localStorage: storage }, configurable: true })
  })

  afterEach(() => Reflect.deleteProperty(globalThis, 'window'))

  it('uses the dynamic starfield by default and persists the switch', () => {
    expect(readCreationBackgroundMode()).toBe('starfield')
    setCreationBackgroundMode('plain')
    expect(readCreationBackgroundMode()).toBe('plain')
  })
})
