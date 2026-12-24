import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { elevenLabsPermissionHint } from '../electron/catalog/elevenLabsErrors'

const main = fileURLToPath(new URL('../resources/music-workbench/main.js', import.meta.url))
const nativeRequire = createRequire(main)
const analysis = {
  title: 'Test analysis', beat_map: [{ start_second: 0, end_second: 10 }],
  concept_options: Array.from({ length: 3 }, (_, index) => ({ name: `option ${index}`, fit_reason: 'test', search_queries: ['piano'], generation_prompt: 'Piano music' })),
}
function harness(protocol = 'openai-compatible') {
  const handlers = new Map()
  const planRecords = new Map()
  const plans = { save: vi.fn(record => planRecords.set(record.id, structuredClone(record))), activate: vi.fn(),
    read: vi.fn(id => { if (!planRecords.has(id)) throw Object.assign(new Error('missing plan'), { code: 'ENOENT' }); return structuredClone(planRecords.get(id)) }),
    list: vi.fn(() => ({ entries: [], activeId: '' })), remove: vi.fn(id => planRecords.delete(id)) }
  const fetch = vi.fn()
  const history = { save: vi.fn(() => true), activate: vi.fn(() => true), list: vi.fn(() => ({ entries: [], activeId: '', unreadable: 0 })), read: vi.fn(), remove: vi.fn(),
    queryNote: nativeRequire('./search-history').createSearchHistory('unused', { plans }).queryNote }
  const favorites = { get: vi.fn(), add: vi.fn(() => ({ id: 'generated-test' })), complete: vi.fn(), list: vi.fn(() => ({ items: [], collections: [] })) }
  const pixabay = { search: vi.fn(), fetchAudio: vi.fn() }
  const freeMusicBrowsers = { chosic: { search: vi.fn(), fetchAudio: vi.fn() }, audionautix: { search: vi.fn(), fetchAudio: vi.fn() } }
  const credentials = vi.fn((kind) => ({
    analysis: { apiKey: 'analysis-key', model: 'analysis-model', endpoint: 'https://analysis.example/v1/test', protocol },
    music: { apiKey: 'eleven-key', model: 'music_v2', endpoint: 'https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128' },
    freesound: { apiKey: 'freesound-key' },
  })[kind])
  const captureTarget = vi.fn(async () => ({ projectId: 'p', canvasId: 'c', canvasName: '测试画布', categoryId: 'shots' }))
  const storageContext = vi.fn(async () => null)
  const importMusic = vi.fn(async () => ({ imported: true, queued: false, canvasName: '测试画布' }))
  const savedFiles = new Map()
  const requireFile = file => { if (!savedFiles.has(file)) throw new Error('missing'); return savedFiles.get(file) }
  const files = { ...fs.promises, mkdir: vi.fn(),
    writeFile: vi.fn(async (file, bytes) => { savedFiles.set(file, bytes) }),
    rename: vi.fn(async (source, target) => { savedFiles.set(target, requireFile(source)); savedFiles.delete(source) }),
    unlink: vi.fn(async file => { savedFiles.delete(file) }),
    access: vi.fn(async file => { requireFile(file) }),
    stat: vi.fn(async file => ({ isFile: () => true, size: requireFile(file).length })),
    copyFile: vi.fn(async (source, target) => { savedFiles.set(target, requireFile(source)) }) }
  const electron = {
    BrowserWindow: { fromWebContents: () => undefined, getAllWindows: () => [] },
    app: { whenReady: () => ({ then() {} }), on() {}, getPath: kind => path.join(os.tmpdir(), 'mock-music-no-writes', kind === 'music' ? '音乐' : 'userData') },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
  }
  const context = {
    require: (name) => name === 'electron' ? electron : name === 'node:fs/promises'
      ? files : name === './pixabay-browser' ? { createPixabayBrowser: () => pixabay }
        : name === './free-music-browsers' ? { createFreeMusicBrowsers: () => freeMusicBrowsers }
          : name === './search-history' ? { createSearchHistory: () => history }
            : name === './music-favorites' ? { createMusicFavorites: () => favorites }
              : name === './music-plans' ? { createMusicPlans: () => plans } : nativeRequire(name),
    __dirname: path.dirname(main), oxlycMusicIntegration: { credentials, captureTarget, storageContext, importMusic, elevenLabsPermissionHint }, fetch,
    AbortController, AbortSignal, setTimeout, clearTimeout, Buffer, URLSearchParams, Error,
  }
  vm.runInNewContext(fs.readFileSync(main, 'utf8'), context, { filename: main })
  return { fetch, history, plans, favorites, pixabay, freeMusicBrowsers, credentials, captureTarget, storageContext, importMusic, files, invoke: (name, input, sender) => handlers.get(name)({ sender }, input) }
}
describe('music workbench actual request handlers', () => {
  it.each([false, true])('exposes a playable partial list before the slow source completes; cancel=%s', async cancel => {
    const h = harness(), events = []
    const sender = { once() {}, removeListener() {}, isDestroyed: () => false, send: (channel, data) => events.push({ channel, data }) }
    h.pixabay.search.mockResolvedValue([{ id: 'fast', title: 'Fast Piano', duration: 30, audioUrl: 'https://cdn.pixabay.com/audio/fast.mp3' }])
    let release
    h.freeMusicBrowsers.chosic.search.mockImplementation(() => new Promise(resolve => { release = () => resolve([{ id: 'slow', title: 'Slow Piano', duration: 30, audioUrl: 'https://www.chosic.com/slow.mp3' }]) }))
    h.freeMusicBrowsers.audionautix.search.mockResolvedValue([])
    h.fetch.mockResolvedValue({ ok: false, status: 503 })
    const running = h.invoke('music:auto-search', { provider: 'all', query: 'piano', minDuration: 1, maxDuration: 60, previewOnly: true, browse: true, requestId: 'live' }, sender)
    await vi.waitFor(() => expect(events.some(event => event.data.results?.length)).toBe(true))
    const partial = events.find(event => event.data.results?.length).data
    expect(partial).toMatchObject({ partial: true, requestId: 'live', results: [{ index: 0, title: 'Fast Piano' }] })
    expect(await h.invoke('music:select-candidate', { sessionId: partial.sessionId, index: 0 })).toMatchObject({ ok: true, track: { title: 'Fast Piano', preview: true } })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    if (cancel) await h.invoke('music:cancel-search', undefined, sender)
    release()
    const result = await running
    expect(result).toMatchObject({ ok: true, sessionId: partial.sessionId })
    expect(result.results.map(track => track.title)).toEqual(cancel ? ['Fast Piano'] : ['Fast Piano', 'Slow Piano'])
    expect(result.results[0].index).toBe(0)
    expect(await h.invoke('music:select-candidate', { sessionId: partial.sessionId, index: 0 })).toMatchObject({ ok: true, track: { title: 'Fast Piano' } })
    expect(h.history.save).toHaveBeenCalled()
    if (cancel) expect(result.interrupted).toBe(true)
  })
  it('keeps analysis alive past five minutes and cancels the original request on demand', async () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      h.fetch.mockImplementation((_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }))
      const running = h.invoke('script:analyze', { script: 'long reasoning', targetDurationSeconds: 60 })
      await vi.waitFor(() => expect(h.fetch).toHaveBeenCalledOnce())
      await vi.advanceTimersByTimeAsync(360000)
      expect(h.fetch.mock.calls[0][1].signal.aborted).toBe(false)
      expect(await h.invoke('script:cancel')).toEqual({ ok: true })
      expect(await running).toMatchObject({ ok: false, canceled: true, diagnostic: { kind: 'cancelled' } })
      expect(h.fetch).toHaveBeenCalledOnce()
      expect(h.plans.save).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })
  it('awaits shared client credentials, sends the task model and saves only public model provenance', async () => {
    const h = harness()
    h.credentials.mockResolvedValue({ apiKey: 'local-private-token', model: 'codex-agent', nativeVendor: 'codex-agent', nativeModel: 'music-only',
      endpoint: 'http://127.0.0.1:49255/v1/chat/completions', protocol: 'openai-compatible', selection: { source: 'codex-agent', model: 'music-only' } })
    h.fetch.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(analysis) } }] }) })
    const result = await h.invoke('script:analyze', { script: 'Quiet forest scene', targetDurationSeconds: 10 })
    expect(result.ok).toBe(true)
    const request = h.fetch.mock.calls.find(([url]) => url.includes('/chat/completions'))
    expect(JSON.parse(request[1].body)).toMatchObject({ model: 'codex-agent', oxlyc_model: 'music-only' })
    expect(result.analysis.analysis_source).toEqual({ source: 'codex-agent', model: 'music-only' })
    expect(JSON.stringify(h.plans.save.mock.calls)).not.toContain('local-private-token')
  })

  it('retains completed analysis for retry when saving a new plan fails, without calling the model again', async () => {
    const h = harness()
    h.fetch.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(analysis) } }] }) })
    h.plans.save.mockImplementationOnce(() => { throw new Error('disk full') })
    const result = await h.invoke('script:analyze', { script: 'original brief', targetDurationSeconds: 60 })
    expect(result).toMatchObject({ ok: true, planSaveWarning: expect.stringContaining('重试保存') })
    expect(result.analysis.concept_options).toHaveLength(3)
    expect(await h.invoke('music:plan-save', result.analysis.workflowId)).toEqual({ ok: true })
    expect(h.fetch).toHaveBeenCalledOnce()
    expect(h.plans.save.mock.calls.at(-1)[0]).toMatchObject({ input: { script: 'original brief' }, analysis: { concept_options: expect.any(Array) } })
  })

  it('prefers saved favorites for search, history, prefetch and both switching directions without downloading', async () => {
    const h = harness(), { favoriteKey } = nativeRequire('./music-favorites')
    const tracks = [1, 2].map(id => ({ id, provider: 'pixabay', title: `Piano ${id}`, duration: 30, audioUrl: `https://cdn.pixabay.com/audio/${id}.mp3` }))
    h.pixabay.search.mockResolvedValue(tracks)
    const input = { provider: 'pixabay', query: 'piano', minDuration: 1, maxDuration: 60, previewOnly: true, browse: true }
    const first = await h.invoke('music:auto-search', input)
    expect((await h.invoke('music:select-candidate', { sessionId: first.sessionId, index: 0 })).track.preview).toBe(true)
    const saved = new Map()
    for (const track of tracks) {
      const filePath = path.join(os.tmpdir(), `收藏 音乐 ${track.id}.mp3`)
      await h.files.writeFile(filePath, Buffer.alloc(2048))
      saved.set(favoriteKey(track), { status: 'ready', track: { ...track, filePath } })
    }
    h.favorites.get.mockImplementation(id => saved.get(id))
    const local = { filePath: saved.get(favoriteKey(tracks[0])).track.filePath, preview: false, fileUrl: expect.stringMatching(/^file:/) }
    expect(await h.invoke('music:local-candidate', { sessionId: first.sessionId, index: 0 })).toMatchObject({ ok: true, track: local })
    const selected = await h.invoke('music:select-candidate', { sessionId: first.sessionId, index: 0 })
    expect(selected.track).toMatchObject(local)
    expect(selected.track.favoriteId).toBeUndefined() // Search selection must retain its search queue.
    expect(await h.invoke('music:prefetch-next', { sessionId: first.sessionId, index: 0 })).toMatchObject({ ok: true, streaming: false, index: 1 })
    expect(await h.invoke('music:next-candidate', first.sessionId)).toMatchObject({ ok: true, index: 1, track: { preview: false } })
    expect(await h.invoke('music:previous-candidate', first.sessionId)).toMatchObject({ ok: true, index: 0, track: local })
    h.history.read.mockReturnValue({ id: 'saved-history', tracks, input, downloads: [], index: 0, sources: [] })
    expect(await h.invoke('music:history-restore', 'saved-history')).toMatchObject({ ok: true, track: local })
    expect(await h.invoke('music:select-candidate', { sessionId: 'saved-history', index: 1 })).toMatchObject({ ok: true, track: { preview: false } })
    const freshSearch = await h.invoke('music:auto-search', { ...input, previewOnly: false })
    expect(freshSearch).toMatchObject({ ok: true, track: local })
    expect(h.pixabay.fetchAudio).not.toHaveBeenCalled()
    expect(h.fetch).not.toHaveBeenCalled()
  })

  it('falls back to online preview for empty or unreadable favorite files and never matches another provider by title or ID', async () => {
    const h = harness(), { favoriteKey } = nativeRequire('./music-favorites')
    const track = { id: '1', provider: 'pixabay', title: 'Piano', duration: 30, audioUrl: 'https://cdn.pixabay.com/audio/1.mp3' }
    h.pixabay.search.mockResolvedValue([track])
    const result = await h.invoke('music:auto-search', { provider: 'pixabay', query: 'piano', minDuration: 1, maxDuration: 60, previewOnly: true, browse: true })
    const filePath = path.join(os.tmpdir(), 'saved-piano.mp3')
    h.favorites.get.mockImplementation(id => id === favoriteKey(track) ? { track: { ...track, filePath } } : undefined)
    const select = () => h.invoke('music:select-candidate', { sessionId: result.sessionId, index: 0 })
    expect((await select()).track.preview).toBe(true) // Missing file.
    await h.files.writeFile(filePath, Buffer.alloc(0))
    expect((await select()).track.preview).toBe(true)
    await h.files.writeFile(filePath, Buffer.alloc(2048))
    expect((await select()).track.preview).toBe(false)
    h.files.access.mockRejectedValueOnce(new Error('permission denied'))
    expect((await select()).track.preview).toBe(true)
    h.favorites.get.mockImplementation(id => id === favoriteKey({ ...track, provider: 'chosic' }) ? { track: { ...track, filePath } } : undefined)
    expect((await select()).track.preview).toBe(true)
    expect(h.pixabay.fetchAudio).not.toHaveBeenCalled()
  })

  it('prefers a favorite over an older search download and rechecks both files on every selection', async () => {
    const h = harness(), { favoriteKey } = nativeRequire('./music-favorites')
    const track = { id: '1', provider: 'pixabay', title: 'Piano', duration: 30, audioUrl: 'https://cdn.pixabay.com/audio/1.mp3' }
    h.pixabay.search.mockResolvedValue([track])
    h.pixabay.fetchAudio.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048) })
    const first = await h.invoke('music:auto-search', { provider: 'pixabay', query: 'piano', minDuration: 1, maxDuration: 60 })
    const filePath = path.join(os.tmpdir(), 'favorite-preferred.mp3')
    await h.files.writeFile(filePath, Buffer.alloc(2048))
    h.favorites.get.mockImplementation(id => id === favoriteKey(track) ? { track: { ...track, filePath } } : undefined)
    const select = () => h.invoke('music:select-candidate', { sessionId: first.sessionId, index: 0 })
    expect((await select()).track.filePath).toBe(filePath)
    expect(h.pixabay.fetchAudio).toHaveBeenCalledTimes(1)
    await h.files.writeFile(filePath, Buffer.alloc(0))
    expect((await select()).track.filePath).toBe(first.track.filePath)
    expect(h.pixabay.fetchAudio).toHaveBeenCalledTimes(1)
    await h.files.writeFile(first.track.filePath, Buffer.alloc(0))
    expect((await select()).ok).toBe(true)
    expect(h.pixabay.fetchAudio).toHaveBeenCalledTimes(2)
  })
  it('distinguishes a source with no matches from candidates excluded by duration and vocals', async () => {
    const h = harness()
    const input = { provider: 'chosic', query: 'ambient', minDuration: 45, maxDuration: 120, instrumental: true, previewOnly: true, browse: true }
    h.freeMusicBrowsers.chosic.search.mockResolvedValueOnce([]).mockResolvedValue([
      { id: 'long', provider: 'chosic', title: 'Ambient', duration: 300 },
      { id: 'vocal', provider: 'chosic', title: 'Song', duration: 60, hasVocals: true },
    ])
    expect(await h.invoke('music:auto-search', input)).toMatchObject({ ok: false, error: expect.stringContaining('网站未找到匹配') })
    const result = await h.invoke('music:auto-search', input)
    expect(result.error).toContain('网站找到 2 首')
    expect(result.error).toContain('时长 1 首')
    expect(result.error).toContain('人声 1 首')
    expect(result.sources[0]).toMatchObject({ found: 2, eligible: 0, filtered: { duration: 1, vocals: 1 } })
    expect(h.freeMusicBrowsers.chosic.fetchAudio).not.toHaveBeenCalled()
  })

  it('returns stream URLs without downloading on search, selection, or prefetch', async () => {
    const h = harness()
    h.pixabay.search.mockResolvedValue([1, 2].map(id => ({ id, provider: 'pixabay', title: `Piano ${id}`, duration: 30, audioUrl: `https://cdn.pixabay.com/audio/${id}.mp3` })))
    const result = await h.invoke('music:auto-search', { provider: 'pixabay', query: 'piano', minDuration: 1, maxDuration: 60, previewOnly: true, browse: true })
    expect(result).toMatchObject({ ok: true, track: undefined })
    expect(await h.invoke('music:select-candidate', { sessionId: result.sessionId, index: 1 })).toMatchObject({ ok: true, track: { preview: true, fileUrl: expect.stringContaining('music-preview://track/') } })
    expect(await h.invoke('music:prefetch-next', { sessionId: result.sessionId, index: 1, nextIndex: 0 })).toMatchObject({ ok: true, streaming: true })
    expect(h.pixabay.fetchAudio).not.toHaveBeenCalled()
    expect(h.files.writeFile).not.toHaveBeenCalled()
  })
  it('keeps playable results on history write failure, then retries saving on a source-filter change', async () => {
    const h = harness()
    h.pixabay.search.mockResolvedValue([{ provider: 'pixabay', title: 'Piano', duration: 30, audioUrl: 'https://cdn.pixabay.com/audio/1.mp3' }])
    h.pixabay.fetchAudio.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048) })
    h.history.save.mockImplementationOnce(() => { throw new Error('disk full') })
    const result = await h.invoke('music:auto-search', { provider: 'pixabay', browse: true, query: 'piano', minDuration: 1, maxDuration: 60 })
    expect(result).toMatchObject({ ok: true, total: 1, historyWarning: expect.stringContaining('保存失败'), track: { title: 'Piano' } })
    expect(await h.invoke('music:history-filter', { sessionId: result.sessionId, sourceFilter: 'pixabay' })).toMatchObject({ ok: true })
    expect(h.history.save.mock.calls.at(-1)[1].sourceFilter).toBe('pixabay')
    expect(await h.invoke('music:history-delete', result.sessionId)).toEqual({ ok: true })
    expect(await h.invoke('music:select-candidate', { sessionId: result.sessionId, index: 0 })).toMatchObject({ ok: false })
  })
  it('restores a result with a missing cached file without making network requests and permits an explicit download retry', async () => {
    const h = harness()
    const track = { provider: 'pixabay', title: 'Piano', duration: 30, audioUrl: 'https://cdn.pixabay.com/audio/1.mp3' }
    h.history.read.mockReturnValue({ id: 'restored-session', provider: 'pixabay', input: { provider: 'pixabay', query: 'piano', minDuration: 1, maxDuration: 60 },
      tracks: [track], downloads: [[0, { ...track, filePath: path.join(os.tmpdir(), 'removed-piano.mp3') }]], index: 0, sourceFilter: 'pixabay', sources: [], trace: [], rejected: [] })
    vi.spyOn(h.files, 'stat').mockRejectedValue(new Error('missing file'))
    const restored = await h.invoke('music:history-restore', 'restored-session')
    expect(restored).toMatchObject({ ok: true, total: 1, track: undefined, warning: expect.stringContaining('重新下载') })
    expect(h.pixabay.search).not.toHaveBeenCalled()
    expect(h.pixabay.fetchAudio).not.toHaveBeenCalled()
    h.pixabay.fetchAudio.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048) })
    expect(await h.invoke('music:select-candidate', { sessionId: restored.sessionId, index: 0 })).toMatchObject({ ok: true, track: { title: 'Piano' } })
    expect(h.pixabay.fetchAudio).toHaveBeenCalledOnce()
    expect(h.history.save).toHaveBeenCalled()
  })
  it('returns partial all-site results with source counts and selects the clicked source for adoption', async () => {
    const h = harness()
    const track = provider => ({ id: provider, provider, title: `${provider} Piano`, duration: 30, audioUrl: `https://audio.test/${provider}.mp3`, sourceUrl: `https://${provider}.com/music/1`, license: `${provider} license` })
    h.credentials.mockReturnValue({ apiKey: '' })
    h.pixabay.search.mockResolvedValue([track('pixabay')])
    h.freeMusicBrowsers.chosic.search.mockResolvedValue([track('chosic')])
    h.freeMusicBrowsers.audionautix.search.mockResolvedValue([track('audionautix')])
    for (const browser of [h.pixabay, ...Object.values(h.freeMusicBrowsers)]) browser.fetchAudio.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048) })
    h.fetch.mockImplementation(async url => url.includes('incompetech') ? { ok: true, json: async () => [] } : { ok: false, status: 503 })
    const result = await h.invoke('music:auto-search', { provider: 'all', browse: true, query: 'piano', minDuration: 3, maxDuration: 120 })
    expect(result.ok).toBe(true)
    expect(result.results.map(item => item.provider)).toEqual(['pixabay', 'chosic', 'audionautix'])
    expect(result.sources).toContainEqual(expect.objectContaining({ provider: 'mixkit', status: 'failed' }))
    expect(result.sources).toContainEqual(expect.objectContaining({ provider: 'freesound', status: 'unconfigured' }))
    const selected = await h.invoke('music:select-candidate', { sessionId: result.sessionId, index: 1 })
    expect(selected).toMatchObject({ ok: true, index: 1, track: { provider: 'chosic' } })
    expect(await h.invoke('music:adopt-candidate', result.sessionId)).toMatchObject({ ok: true, track: { provider: 'chosic', license: 'chosic license' } })
    expect(h.freeMusicBrowsers.chosic.fetchAudio).toHaveBeenCalledOnce()
    expect(h.pixabay.search).toHaveBeenCalledOnce()
  })

  it('keeps Pixabay browser search, previews, next candidate and adoption on the same source', async () => {
    const h = harness()
    h.pixabay.search.mockResolvedValue([1, 2].map(id => ({ provider: 'pixabay', id: String(id), title: `Piano ${id}`, duration: 30,
      audioUrl: `https://cdn.pixabay.com/audio/${id}.mp3`, sourceUrl: `https://pixabay.com/music/piano-${id}/`, license: 'Pixabay Content License' })))
    h.pixabay.fetchAudio.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048) })
    const first = await h.invoke('music:auto-search', { provider: 'pixabay', query: 'piano', minDuration: 3, maxDuration: 60 })
    expect(first).toMatchObject({ ok: true, total: 2, track: { provider: 'pixabay', title: 'Piano 1' } })
    expect(h.pixabay.search).toHaveBeenCalledWith(expect.objectContaining({ query: 'piano', onProgress: expect.any(Function) }))
    expect(await h.invoke('music:next-candidate', first.sessionId)).toMatchObject({ ok: true, track: { title: 'Piano 2' } })
    expect(await h.invoke('music:adopt-candidate', first.sessionId)).toMatchObject({ ok: true, track: { sourceUrl: 'https://pixabay.com/music/piano-2/' } })
    expect(h.pixabay.fetchAudio).toHaveBeenCalledTimes(2)
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.credentials).not.toHaveBeenCalled()
  })

  it('propagates cancellation to the browser search without starting a download', async () => {
    const h = harness()
    h.pixabay.search.mockImplementation(({ signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })))
    const pending = h.invoke('music:auto-search', { provider: 'pixabay', query: 'piano', minDuration: 3, maxDuration: 60 })
    expect(await h.invoke('music:cancel-search')).toEqual({ ok: true })
    expect(await pending).toMatchObject({ ok: false, error: '已取消搜索。' })
    expect(h.pixabay.fetchAudio).not.toHaveBeenCalled()
  })

  it('requires approval of a real direction before executing its smart search', async () => {
    const h = harness()
    h.fetch.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(analysis) } }] }) })
    const analyzed = await h.invoke('script:analyze', { script: 'fixture', targetDurationSeconds: 60 })
    const workflowId = analyzed.analysis.workflowId
    const blocked = await h.invoke('music:auto-search', { smart: true, workflowId, directionId: 'direction_1', provider: 'mixkit', query: 'piano', minDuration: 3, maxDuration: 60 })
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain('批准')
    expect(h.fetch).toHaveBeenCalledTimes(1)
    expect(await h.invoke('music:approve-direction', { workflowId, directionId: 'invented' })).toMatchObject({ ok: false })
    expect(await h.invoke('music:approve-direction', { workflowId, directionId: 'direction_1' })).toMatchObject({ ok: true })
  })
  it('keeps Chinese annotations aligned with the original English search queries', () => {
    const { normalizeAnalysis, buildScriptAnalysisPrompt } = nativeRequire('./analysis')
    const { musicQueryNote } = nativeRequire('./src/query-notes')
    const raw = { ...analysis, concept_options: analysis.concept_options.map(item => ({ ...item, search_queries: ['', 'heroic orchestral'], search_query_notes: ['应忽略', '英雄气质的管弦乐'] })) }
    expect(normalizeAnalysis(raw, 60).concept_options[0]).toMatchObject({ search_queries: ['heroic orchestral'], search_query_notes: ['英雄气质的管弦乐'] })
    expect(buildScriptAnalysisPrompt({ script: '英雄登场', targetDurationSeconds: 60 })).toContain('search_query_notes')
    expect(musicQueryNote('epic taiko drums heroic orchestral')).toBe('关键词注解：史诗感 · 太鼓 · 英雄气质 · 管弦乐')
    expect(musicQueryNote('percussive cinematic hero entrance drums and strings')).toContain('英雄登场 · 鼓点 · 弦乐')
    expect(musicQueryNote('powerful tribal drums orchestral rise triumphant')).toContain('逐渐高涨 · 凯旋感')
  })

  it('prefetches exactly one next file without moving adoption, and reuses an in-flight download when advancing', async () => {
    const h = harness()
    const tracks = [1, 2, 3].map(id => ({ id, name: `Track ${id}`, duration: 10, previews: { 'preview-hq-mp3': `https://cdn.example/${id}.mp3` } }))
    let finishDownload
    h.fetch.mockImplementation(async url => {
      if (url.startsWith('https://freesound.org')) return { ok: true, json: async () => ({ results: tracks }) }
      if (url.endsWith('/2.mp3')) await new Promise(resolve => { finishDownload = resolve })
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(2048) }
    })
    const first = await h.invoke('music:auto-search', { provider: 'freesound', query: 'drums', minDuration: 3, maxDuration: 20 })
    expect(h.fetch).toHaveBeenCalledTimes(2)
    const prefetch = h.invoke('music:prefetch-next', { sessionId: first.sessionId, index: 0 })
    const advance = h.invoke('music:next-candidate', first.sessionId)
    const adopted = await h.invoke('music:adopt-candidate', first.sessionId)
    expect(adopted.track.title).toBe('Track 1')
    expect(h.fetch.mock.calls.filter(([url]) => url.endsWith('/2.mp3'))).toHaveLength(1)
    finishDownload()
    expect(await prefetch).toMatchObject({ ok: true, index: 1 })
    expect(await advance).toMatchObject({ ok: true, index: 1, track: { title: 'Track 2' } })
    expect(h.fetch.mock.calls.some(([url]) => url.endsWith('/3.mp3'))).toBe(false)
    expect((await h.invoke('music:previous-candidate', first.sessionId)).track.title).toBe('Track 1')
    await h.invoke('music:prefetch-next', { sessionId: first.sessionId, index: 0 })
    expect(h.fetch).toHaveBeenCalledTimes(3)
  })

  it('preserves the playing candidate after failed prefetch/switch and retries without poisoning the cache', async () => {
    const h = harness()
    let fail = true
    h.fetch.mockImplementation(async url => {
      if (url.startsWith('https://freesound.org')) return { ok: true, json: async () => ({ results: [1, 2].map(id => ({ id, name: `Track ${id}`, duration: 10, previews: { 'preview-hq-mp3': `https://cdn.example/${id}.mp3` } })) }) }
      if (url.endsWith('/2.mp3') && fail) throw new Error('offline')
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(2048) }
    })
    const first = await h.invoke('music:auto-search', { provider: 'freesound', query: 'drums', minDuration: 3, maxDuration: 20 })
    expect(await h.invoke('music:prefetch-next', { sessionId: first.sessionId, index: 0 })).toMatchObject({ ok: false })
    expect(await h.invoke('music:next-candidate', first.sessionId)).toMatchObject({ ok: false })
    expect((await h.invoke('music:adopt-candidate', first.sessionId)).track.title).toBe('Track 1')
    fail = false
    expect(await h.invoke('music:next-candidate', first.sessionId)).toMatchObject({ ok: true, index: 1 })
    expect(await h.invoke('music:prefetch-next', { sessionId: first.sessionId, index: 0 })).toMatchObject({ ok: false, stale: true })
    const count = h.fetch.mock.calls.length
    expect(await h.invoke('music:prefetch-next', { sessionId: first.sessionId, index: 1 })).toEqual({ ok: true, end: true })
    expect(h.fetch).toHaveBeenCalledTimes(count)
  })
  it('handles auto input in a single analysis without mandatory reference research', async () => {
    const h = harness()
    h.fetch.mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ ...analysis, input_kind: 'brief' }) } }] }) })
    const result = await h.invoke('script:analyze', { script: '克制钢琴，不要鼓', targetDurationSeconds: 60, inputMode: 'auto' })
    expect(result).toMatchObject({ ok: true, analysis: { input_kind: 'brief', research: null } })
    expect(h.fetch).toHaveBeenCalledTimes(1)
  })
  it.each(['openai-compatible', 'anthropic', 'openai-responses'])('handles a one-line brief through planning, real catalog lookup and final %s analysis', async (protocol) => {
    const h = harness(protocol)
    const modelResponse = (value) => ({ ok: true, json: async () => protocol === 'anthropic' ? { content: [{ type: 'text', text: JSON.stringify(value) }] } : protocol === 'openai-responses' ? { output_text: JSON.stringify(value) } : { choices: [{ message: { content: JSON.stringify(value) } }] } })
    h.fetch.mockResolvedValueOnce(modelResponse({ input_kind: 'brief', intent: '英雄登场', assumptions: ['建议纯音乐'], constraint_notes: [], reference_queries: [{ work: 'Superman', track: 'Main Title', artist: 'John Williams' }] }))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ results: [{ kind: 'song', trackId: 1, trackName: 'Main Title (From Superman)', collectionName: 'Superman Score', artistName: 'John Williams', trackViewUrl: 'https://music.apple.com/us/album/score/1' }] }) })
      .mockResolvedValueOnce(modelResponse({ ...analysis, reference_insights: [{ source_id: 'recording-1', application: '用庄重主题建立英雄感' }, { source_id: 'invented', application: 'should disappear' }] }))
    const result = await h.invoke('script:analyze', { script: '英雄登场', targetDurationSeconds: 60, inputMode: 'auto', referenceResearch: true })
    expect(result).toMatchObject({ ok: true, analysis: { input_kind: 'brief', assumptions: ['建议纯音乐'], research: { status: 'found' } } })
    expect(result.analysis.research.sources).toHaveLength(1)
    expect(result.analysis.research.sources[0]).toMatchObject({ id: 'recording-1', application: '用庄重主题建立英雄感' })
    const [url, request] = h.fetch.mock.calls[1]
    expect(new URL(url).hostname).toBe('itunes.apple.com')
    expect(JSON.stringify(request.headers)).not.toMatch(/analysis-key|eleven-key|freesound-key/)
    expect(url).not.toContain(encodeURIComponent('英雄登场'))
    expect(h.fetch.mock.calls[2][1].body).toContain('不虚构人物')
    expect(h.fetch.mock.calls[2][1].body).toContain('recording-1')
  })
  it('keeps mixed-input conflicts visible and reports unavailable references without inventing sources', async () => {
    const h = harness()
    const response = value => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(value) } }] }) })
    h.fetch.mockResolvedValueOnce(response({ input_kind: 'mixed', intent: '有对白的英雄登场', assumptions: [], constraint_notes: ['保留台词，优先选择纯音乐。'], reference_queries: [{ work: 'Superman', track: 'Main Title', artist: 'John Williams' }] }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response({ ...analysis, reference_insights: [{ source_id: 'invented', application: 'not a source' }] }))
    const result = await h.invoke('script:analyze', { script: '剧情：人物在讲话。需求：英雄登场，音乐燃一点。', targetDurationSeconds: 60, inputMode: 'auto', referenceResearch: true })
    expect(result).toMatchObject({ ok: true, analysis: { input_kind: 'mixed', constraint_notes: ['保留台词，优先选择纯音乐。'], research: { status: 'unavailable', sources: [] } } })
  })
  it.each(['openai-compatible', 'anthropic', 'openai-responses'])('analyzes with %s credentials and parses its response', async (protocol) => {
    const h = harness(protocol)
    const content = JSON.stringify(analysis)
    const response = protocol === 'anthropic' ? { content: [{ type: 'text', text: content }] }
      : protocol === 'openai-responses' ? { output: [{ type: 'message', content: [{ type: 'output_text', text: content }] }] }
      : { choices: [{ message: { content } }] }
    h.fetch.mockResolvedValue({ ok: true, json: async () => response })
    const result = await h.invoke('script:analyze', { script: 'fixture script', targetDurationSeconds: 10, deepseekApiKey: 'ignored-renderer-key' })
    expect(result.ok).toBe(true)
    expect(result.analysis.title).toBe('Test analysis')
    expect(h.credentials).toHaveBeenCalledExactlyOnceWith('analysis')
    const [url, request] = h.fetch.mock.calls[0]
    expect(url).toBe('https://analysis.example/v1/test')
    expect(request.redirect).toBe('error')
    expect(JSON.stringify(request)).not.toContain('ignored-renderer-key')
    expect(JSON.stringify(request)).not.toMatch(/eleven-key|freesound-key/)
    const body = JSON.parse(request.body)
    expect(body.model).toBe('analysis-model')
    if (protocol === 'anthropic') {
      expect(request.headers['x-api-key']).toBe('analysis-key')
      expect(request.headers['anthropic-version']).toBe('2023-06-01')
      expect(body.system).toBeTruthy()
      expect(body.response_format).toBeUndefined()
    } else {
      expect(request.headers.Authorization).toBe('Bearer analysis-key')
      expect(protocol === 'openai-responses' ? body.input : body.messages[1].content).toContain('fixture script')
    }
  })
  it('explains missing Music permission in the standalone workbench without exposing the key', async () => {
    const h = harness()
    h.fetch.mockResolvedValue({ ok:false, status:401, text:async()=>JSON.stringify({detail:{status:'unauthorized',message:'The API key you used is missing the permission music_generation to execute this operation. eleven-key'}}) })
    const result = await h.invoke('music:generate',{prompt:'Piano',durationSeconds:15})
    expect(result.ok).toBe(false)
    expect(result.error).toContain('music_generation')
    expect(result.error).not.toMatch(/无效|eleven-key|voices_write/)
    expect(h.fetch).toHaveBeenCalledTimes(1)
  })
  it.each([3, 15, 60, 600])('generates %i seconds with ElevenLabs credentials and the selected music version', async (durationSeconds) => {
    const h = harness()
    h.fetch.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048), headers: { get: () => null } })
    expect((await h.invoke('music:generate', { prompt: 'Piano', durationSeconds, apiKey: 'analysis-key', model: 'deepseek-chat' })).ok).toBe(true)
    expect(h.credentials).toHaveBeenCalledExactlyOnceWith('music')
    const [url, request] = h.fetch.mock.calls[0]
    expect(url).toBe('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128')
    expect(request.headers['xi-api-key']).toBe('eleven-key')
    expect(request.headers.Authorization).toBeUndefined()
    expect(request.redirect).toBe('error')
    expect(JSON.parse(request.body)).toMatchObject({ model_id: 'music_v2', music_length_ms: durationSeconds * 1000 })
    expect(h.favorites.add).toHaveBeenCalledWith(expect.objectContaining({ provider: 'generated', filePath: expect.stringContaining(path.join('音乐', 'AI生成')) }), 'generated')
    expect(h.favorites.complete).toHaveBeenCalledWith('generated-test', expect.objectContaining({ duration: durationSeconds, bytes: 2048 }))
    expect(h.files.writeFile.mock.invocationCallOrder[0]).toBeLessThan(h.favorites.add.mock.invocationCallOrder[0])
  })
  it('saves generated music once in the system folder despite a project switch', async () => {
    const h = harness(), projectA = path.join(os.tmpdir(), 'music-project-a'), projectB = path.join(os.tmpdir(), 'music-project-b')
    h.storageContext.mockResolvedValue({ projectId: 'a', projectDir: projectA })
    let release
    h.fetch.mockImplementation(() => new Promise(resolve => { release = () => resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048), headers: { get: () => null } }) }))
    const pending = h.invoke('music:generate', { prompt: 'Piano', durationSeconds: 60 })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    h.storageContext.mockResolvedValue({ projectId: 'b', projectDir: projectB })
    release()
    const result = await pending
    const musicRoot = path.join(os.tmpdir(), 'mock-music-no-writes', '音乐')
    expect(result).toMatchObject({ ok: true, storage: { mode: 'system' }, filePath: expect.stringContaining(path.join(musicRoot, 'AI生成')) })
    expect(h.favorites.complete.mock.calls[0][1].filePath).toBe(result.filePath)
    expect(h.files.writeFile.mock.calls.filter(([file]) => file.endsWith('.mp3'))).toHaveLength(1)
    expect(h.files.copyFile).not.toHaveBeenCalled()
    expect(await h.invoke('music:storage-get')).toMatchObject({ root: musicRoot })
    expect(h.storageContext).not.toHaveBeenCalled()
  })
  it('does not submit a paid generation request when its captured directory cannot be written', async () => {
    const h = harness()
    h.files.writeFile.mockRejectedValue(new Error('read-only disk'))
    expect(await h.invoke('music:generate', { prompt: 'Piano', durationSeconds: 60 })).toMatchObject({ ok: false, error: expect.stringContaining('无法写入') })
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.favorites.add).not.toHaveBeenCalled()
  })
  it.each(['', 2, 601, 15.5, undefined])('rejects an invalid generation duration %s before requesting audio', async (durationSeconds) => {
    const h = harness()
    expect(await h.invoke('music:generate', { prompt: 'Piano', durationSeconds })).toMatchObject({ ok: false, error: '时长必须是 3–600 秒之间的整数。' })
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.favorites.add).not.toHaveBeenCalled()
  })
  it('searches Freesound with its token header and never forwards the key to audio previews', async () => {
    const h = harness()
    h.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ results: [{ id: 1, name: 'Test sound', duration: 10, previews: { 'preview-hq-mp3': 'https://cdn.example/preview.mp3' } }] }) })
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048) })
    expect((await h.invoke('music:auto-search', { provider: 'freesound', query: 'piano', minDuration: 3, maxDuration: 20, apiKey: 'analysis-key' })).ok).toBe(true)
    expect(h.credentials).toHaveBeenCalledExactlyOnceWith('freesound')
    const [url, request] = h.fetch.mock.calls[0]
    expect(new URL(url).origin).toBe('https://freesound.org')
    expect(new URL(url).searchParams.has('token')).toBe(false)
    expect(request.headers.Authorization).toBe('Token freesound-key')
    expect(request.redirect).toBe('error')
    expect(JSON.stringify(h.fetch.mock.calls[1])).not.toContain('freesound-key')
  })
  it('reports missing external credentials before making a network request', async () => {
    const h = harness()
    h.credentials.mockImplementation(() => { throw new Error('请填写 ElevenLabs 官方 API Key') })
    const result = await h.invoke('music:generate', { prompt: 'Piano', durationSeconds: 10, apiKey: 'renderer-key' })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('ElevenLabs')
    expect(h.fetch).not.toHaveBeenCalled()
  })
  it('adopts the selected candidate, preserves its license and imports it into the captured canvas', async () => {
    const h = harness()
    h.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ results: [{ id: 1, name: 'Same title', username: 'Artist', duration: 10, license: 'CC0', url: 'https://freesound.org/s/1/', previews: { 'preview-hq-mp3': 'https://cdn.example/first.mp3' } }] }) })
      .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048) })
    const search = await h.invoke('music:auto-search', { provider: 'freesound', query: 'piano', minDuration: 3, maxDuration: 20 })
    const result = await h.invoke('music:adopt-candidate', search.sessionId)
    expect(result).toMatchObject({ ok: true, canvas: { imported: true } })
    expect(h.captureTarget).toHaveBeenCalledTimes(1)
    expect(h.importMusic).toHaveBeenCalledWith(expect.objectContaining({ filePath: result.audioPath, title: 'Same title', license: 'CC0', sourceUrl: 'https://freesound.org/s/1/', target: expect.objectContaining({ canvasId: 'c' }) }))
    expect(h.files.writeFile.mock.calls.at(-1)?.[1]).toContain('CC0')
    expect(h.files.copyFile).toHaveBeenCalledWith(search.track.filePath, result.audioPath)
    expect(h.files.rename).toHaveBeenCalledWith(expect.stringMatching(/\.part$/), search.track.filePath)
    expect(h.captureTarget.mock.invocationCallOrder[0]).toBeLessThan(h.files.copyFile.mock.invocationCallOrder[0])
  })
  it('keeps equally named candidates from different sources in distinct files', async () => {
    const h = harness()
    const files = []
    for (const name of ['first', 'second']) {
      h.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ results: [{ id: 1, name: 'Same title', duration: 10, previews: { 'preview-hq-mp3': `https://cdn.example/${name}.mp3` } }] }) })
        .mockResolvedValueOnce({ ok: true, arrayBuffer: async () => new ArrayBuffer(2048) })
      const search = await h.invoke('music:auto-search', { provider: 'freesound', query: 'piano', minDuration: 3, maxDuration: 20 })
      files.push((await h.invoke('music:adopt-candidate', search.sessionId)).audioPath)
    }
    expect(files[0]).not.toBe(files[1])
  })
})
