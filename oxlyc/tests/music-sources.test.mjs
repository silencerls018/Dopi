/* global AbortController, AbortSignal, setTimeout */
import { describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createSourceSearch, interleaveSources } = require('../resources/music-workbench/music-sources')
const { parseChosicTracks, parseAudionautixTracks } = require('../resources/music-workbench/free-music-browsers')
const { findMusic, trackKey } = require('../resources/music-workbench/music-finder')
const { siteSearchAttempts, withSiteQueries } = require('../resources/music-workbench/music-site-query')

describe('music source aggregation', () => {
  it('bounds parallel work, keeps successful sources, and skips missing credentials without sending another key', async () => {
    let active = 0, peak = 0
    const updates = []
    const credentials = vi.fn(() => ({ apiKey: '' }))
    const provider = vi.fn(async input => {
      active++; peak = Math.max(peak, active)
      await new Promise(resolve => setTimeout(resolve, 2)); active--
      if (input.provider === 'mixkit') throw new Error('503 fixture')
      expect(input.apiKey).toBe('')
      return [{ id: '1', audioUrl: `https://fixture.test/${input.provider}.mp3` }]
    })
    const source = createSourceSearch({ searchProvider: provider, credentials, onStatus: value => updates.push(value) })
    const first = await source.search({ provider: 'all', query: 'piano', apiKey: 'must-not-be-forwarded', signal: AbortSignal.timeout(1000) })
    expect(first.map(track => track.provider)).toEqual(['pixabay', 'incompetech', 'chosic', 'audionautix'])
    expect(peak).toBe(3)
    expect(source.states()).toContainEqual(expect.objectContaining({ provider: 'freesound', status: 'unconfigured' }))
    expect(source.states()).toContainEqual(expect.objectContaining({ provider: 'mixkit', status: 'failed', message: '503 fixture' }))
    await source.search({ provider: 'all', query: 'gentle piano' })
    expect(provider.mock.calls.filter(([input]) => input.provider === 'mixkit')).toHaveLength(1)
    expect(provider.mock.calls.some(([input]) => input.provider === 'freesound')).toBe(false)
    expect(source.states().find(state => state.provider === 'chosic').found).toBe(1)
    expect(updates.length).toBeGreaterThan(6)
  })

  it('returns one explicitly selected source and propagates cancellation instead of treating it as a website failure', async () => {
    const provider = vi.fn(async ({ provider }) => [{ id: 'one', provider }])
    const source = createSourceSearch({ searchProvider: provider, credentials: () => ({ apiKey: 'freesound-only' }) })
    expect(await source.search({ provider: 'freesound', query: 'piano' })).toHaveLength(1)
    expect(provider).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ provider: 'freesound', apiKey: 'freesound-only' }))
    const abort = new AbortController(); abort.abort(new Error('stop'))
    await expect(source.search({ provider: 'all', query: 'piano', signal: abort.signal })).rejects.toThrow('stop')
    expect(provider).toHaveBeenCalledTimes(1)
  })

  it('distinguishes all-source failure from a successful empty query and fairly caps larger catalogs', async () => {
    const failed = createSourceSearch({ searchProvider: async () => { throw new Error('blocked') }, credentials: () => ({ apiKey: '' }) })
    await expect(failed.search({ provider: 'all', query: 'piano' })).rejects.toThrow('Chosic：blocked')
    const empty = createSourceSearch({ searchProvider: async () => [], credentials: () => ({ apiKey: '' }) })
    expect(await empty.search({ provider: 'all', query: 'piano' })).toEqual([])
    expect(empty.states().find(source => source.provider === 'pixabay').status).toBe('empty')
    const tracks = [...Array.from({ length: 30 }, (_, id) => ({ provider: 'pixabay', id })), { provider: 'chosic', id: 'a' }, { provider: 'mixkit', id: 'b' }]
    expect(interleaveSources(tracks, 3).map(track => track.provider)).toEqual(['pixabay', 'chosic', 'mixkit'])
  })

  it('keeps website identities and the full filtered catalog when smart mode recommends a subset', async () => {
    const tracks = ['pixabay', 'chosic', 'audionautix'].map(provider => ({ provider, id: provider, title: 'Piano', duration: 60, audioUrl: `https://fixture.test/${provider}.mp3` }))
    const reply = value => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(value) } }] }) })
    let calls = 0
    const result = await findMusic({
      input: { query: 'piano', provider: 'all', minDuration: 10, maxDuration: 120 },
      credentials: { endpoint: 'https://model.invalid', apiKey: 'test', model: 'test', protocol: 'openai-compatible' },
      searchProvider: async () => tracks, signal: AbortSignal.timeout(5000),
      fetcher: async () => calls++ === 0 ? reply({ intent: 'piano', queries: ['piano music'], exclude: [] })
        : reply({ candidates: [{ id: trackKey(tracks[1]), score: 85, suitable: true, reason: 'piano', cautions: [] }] }),
    })
    expect(calls).toBe(2)
    expect(result.tracks.map(track => track.provider)).toEqual(['chosic'])
    expect(result.catalogTracks.map(track => track.provider)).toEqual(['chosic', 'pixabay', 'audionautix'])
    expect(result.catalogTracks[1].warnings).toContain('未被本轮模型选为推荐候选，可自行试听判断')
  })
})

describe('new free music sources', () => {
  const brief = 'minimal ambient drone solo instrument wordless vocal long tone'
  it('converts a long brief into bounded site-specific queries while retaining exact title searches', () => {
    expect(siteSearchAttempts('chosic', brief).map(item => item.query)).toEqual([brief, 'ambient', 'drone'])
    expect(siteSearchAttempts('audionautix', brief).map(item => item.query)).toEqual([brief, { genre: 'meditative' }, 'drone'])
    expect(siteSearchAttempts('audionautix', 'piano').map(item => item.query)).toEqual(['piano'])
    expect(siteSearchAttempts('audionautix', 'epic').map(item => item.query)).toEqual(['epic', { mood: 'epic' }])
    expect(siteSearchAttempts('chosic', '"Sweet Dreams"')).toHaveLength(1)
    expect(siteSearchAttempts('audionautix', 'ambient without hard rock').slice(1).map(item => item.query)).not.toContainEqual({ genre: 'hard rock' })
  })

  it('only broadens an empty search, records the actual query, and preserves hard limits', async () => {
    const browser = { search: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ title: 'Ambient', duration: 300 }]) }
    const onAttempt = vi.fn()
    const tracks = await withSiteQueries(browser, 'chosic').search({ query: brief, minDuration: 45, maxDuration: 120, instrumental: true, onAttempt })
    expect(browser.search.mock.calls.map(([input]) => input.query)).toEqual([brief, 'ambient'])
    expect(browser.search.mock.calls.every(([input]) => input.minDuration === 45 && input.maxDuration === 120 && input.instrumental)).toBe(true)
    expect(tracks[0]).toMatchObject({ matchedQuery: 'ambient', searchNote: expect.stringContaining('待试听确认') })
    expect(onAttempt).toHaveBeenLastCalledWith({ provider: 'chosic', query: 'ambient', found: 1, simplified: true })
  })

  it('does not retry access failures or cancellation, and never substitutes featured music after empty queries', async () => {
    const search = vi.fn().mockRejectedValueOnce(new Error('403')).mockResolvedValue([])
    const source = withSiteQueries({ search }, 'audionautix')
    await expect(source.search({ query: brief })).rejects.toThrow('403')
    expect(search).toHaveBeenCalledOnce()
    search.mockClear()
    expect(await source.search({ query: brief })).toEqual([])
    expect(search).toHaveBeenCalledTimes(3)
    const controller = new AbortController()
    search.mockClear().mockImplementationOnce(async () => { controller.abort(new Error('stop')); return [] })
    await expect(source.search({ query: brief, signal: controller.signal })).rejects.toThrow('stop')
    expect(search).toHaveBeenCalledOnce()
  })

  it('preserves Chosic source and attribution information and rejects foreign audio links', () => {
    const item = { id: '1', title: '<b>Piano</b>', artist: 'Artist', duration: '03:15', audioUrl: 'https://www.chosic.com/wp-content/uploads/piano.mp3', sourceUrl: 'https://www.chosic.com/download-audio/1/', attribution: true }
    const tracks = parseChosicTracks({ tracks: [item, { ...item, audioUrl: 'https://evil.test/private.mp3' }] })
    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({ provider: 'chosic', duration: 195, title: '<b>Piano</b>', sourceUrl: item.sourceUrl })
    expect(tracks[0].license).toContain('需要署名')
    expect(tracks[0].hasVocals).toBeUndefined()
  })

  it('keeps unknown Audionautix duration unknown and preserves the actual attribution license', () => {
    const tracks = parseAudionautixTracks({ tracks: [{ title: 'Piano', audioUrl: '/Music/Piano.mp3', tags: 'Slow, Dark, Vocal', sourceUrl: '/free-music/soundtrack' }] })
    expect(tracks[0]).toMatchObject({ provider: 'audionautix', artist: 'Jason Shaw', duration: 0, audioUrl: 'https://audionautix.com/Music/Piano.mp3', hasVocals: true })
    expect(tracks[0].license).toContain('CC BY 4.0')
  })
})
