import { describe, expect, it, vi } from 'vitest'
import { createAsyncResourceCache } from './asyncResourceCache'

describe('shared asset cache', () => {
  it('deduplicates simultaneous readers and reuses data after remount', async () => {
    const cache = createAsyncResourceCache<string[]>([])
    const load = vi.fn(async () => ['image'])
    await Promise.all([cache.load('p', load), cache.load('p', load)])
    await cache.load('p', load)
    expect(load).toHaveBeenCalledTimes(1)
    expect(cache.read('p').data).toEqual(['image'])
  })
  it('refreshes every subscriber, isolates projects, and retains usable data on failure', async () => {
    const cache = createAsyncResourceCache<string[]>([])
    const changed = vi.fn()
    cache.subscribe('a', changed)
    await cache.load('a', async () => ['old'])
    await cache.load('b', async () => ['other'])
    await cache.load('a', async () => { throw new Error('offline') }, true)
    expect(cache.read('a')).toMatchObject({ data: ['old'], loading: false, error: 'Error: offline' })
    await cache.load('a', async () => ['new'], true)
    expect(cache.read('a').data).toEqual(['new'])
    expect(cache.read('b').data).toEqual(['other'])
    expect(changed).toHaveBeenCalledTimes(6)
  })
  it('coalesces refresh notifications from many nodes during a scan, then reads the newly uploaded asset', async () => {
    const cache = createAsyncResourceCache<string[]>([])
    let finish!: (data: string[]) => void
    const initial = cache.load('p', () => new Promise(resolve => { finish = resolve }))
    await Promise.resolve()
    const reload = vi.fn(async () => ['old', 'uploaded'])
    const refreshes = Array.from({ length: 30 }, () => cache.load('p', reload, true))
    finish(['old'])
    await Promise.all([initial, ...refreshes])
    expect(reload).toHaveBeenCalledTimes(1)
    expect(cache.read('p').data).toEqual(['old', 'uploaded'])
  })
})
