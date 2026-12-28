import { describe, expect, it, vi } from 'vitest'
import { ExtractionCache } from './extractionCache'

function deferred() {
  let resolve!: (result: string) => void
  const job = new Promise<string>(done => { resolve = done })
  return { job, resolve }
}

describe('desktop video extraction cache', () => {
  it('coalesces 100 callers and keeps different projects and frame selections separate', async () => {
    const exists = vi.fn(() => true)
    const cache = new ExtractionCache<string>(exists)
    const extract = vi.fn(async () => 'ok')
    const burst = () => Promise.all(Array.from({ length: 100 }, () => cache.get('a', '1', false, extract)))
    expect(await burst()).toEqual(Array(100).fill('ok'))
    expect(await burst()).toEqual(Array(100).fill('ok'))
    expect(extract).toHaveBeenCalledOnce()
    expect(exists).toHaveBeenCalledOnce()
    await cache.get('b', '1', false, extract)
    await cache.get('a', '2', false, extract)
    expect(extract).toHaveBeenCalledTimes(3)
  })

  it('keeps newer reruns when the superseded operation finishes last', async () => {
    const cache = new ExtractionCache<string>(() => true)
    const old = deferred()
    const first = cache.get('a', 'video', false, () => old.job)
    expect(await cache.get('a', 'video', true, async () => 'new')).toBe('new')
    old.resolve('old')
    expect(await first).toBe('old')
    expect(await cache.get('a', 'video', false, async () => 'extra')).toBe('new')
  })

  it('does not let a superseded completion remove a pending rerun', async () => {
    const cache = new ExtractionCache<string>(() => true)
    const current = deferred()
    const first = cache.get('a', 'video', false, async () => 'old')
    const rerun = cache.get('a', 'video', true, () => current.job)
    await first
    expect(cache.get('a', 'video', false, async () => 'extra')).toBe(rerun)
    current.resolve('new')
    expect(await rerun).toBe('new')
  })

  it('retries failures, notices missing outputs and evicts the least recently used entry', async () => {
    const cache = new ExtractionCache<string>(value => value !== 'missing', 2)
    await expect(cache.get('a', '1', false, async () => { throw Error('disk full') })).rejects.toThrow('disk full')
    const get = (key: string, value: string) => cache.get('a', key, false, async () => value)
    expect(await get('1', 'missing')).toBe('missing')
    expect(await get('1', 'recreated')).toBe('recreated')
    await get('2', 'second')
    expect(await get('1', 'extra')).toBe('recreated')
    await get('3', 'third')
    expect(await get('2', 'fresh')).toBe('fresh')
  })
})
