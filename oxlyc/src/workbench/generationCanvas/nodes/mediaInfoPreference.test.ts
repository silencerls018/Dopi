import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readMediaInfoVisible, setMediaInfoVisible } from './mediaInfoPreference'

const storage = new Map<string, string>()

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  })
})

describe('media info preference', () => {
  it('defaults to hidden and persists both toggle states', () => {
    expect(readMediaInfoVisible()).toBe(false)
    setMediaInfoVisible(true)
    expect(readMediaInfoVisible()).toBe(true)
    setMediaInfoVisible(false)
    expect(readMediaInfoVisible()).toBe(false)
  })

  it('fails closed when storage is unavailable', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => { throw new Error('blocked') },
        setItem: () => { throw new Error('blocked') },
      },
    })
    expect(readMediaInfoVisible()).toBe(false)
    expect(() => setMediaInfoVisible(true)).not.toThrow()
  })
})
