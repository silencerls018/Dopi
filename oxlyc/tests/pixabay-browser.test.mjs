/* global AbortController, AbortSignal, queueMicrotask */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createPixabayBrowser } = require('../resources/music-workbench/pixabay-browser')
const searchUrl = 'https://pixabay.com/music/search/cinematic/'
const data = { page: { results: [{ id: 1, name: 'Cinematic', duration: 60, href: '/music/main-title-cinematic-1/',
  tagList: [['instrumental', '/music/search/instrumental/']], user: { username: 'Artist' },
  sources: { src: 'https://cdn.pixabay.com/audio/track.mp3' } }] } }

function harness(initial = {}) {
  const state = { url: searchUrl, bootstrap: '/bootstrap/abc123.json', challenge: false, ...initial }
  const windows = []
  const dataPage = { url: 'https://pixabay.com/bootstrap/abc123.json', bootstrap: '', challenge: false, ready: true, data }
  const sourceSession = Object.assign(new EventEmitter(), {
    fetch: vi.fn(async () => ({ ok: true, json: async () => data })),
    setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(),
  })
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.destroyed = false; windows.push(this)
      const contents = Object.assign(new EventEmitter(), {
        executeJavaScript: vi.fn(async () => ({ ...state })),
        setWindowOpenHandler: vi.fn(),
      })
      Object.defineProperty(this, 'webContents', { get: () => {
        if (this.destroyed) throw new TypeError('Object has been destroyed')
        return contents
      } })
      this.show = vi.fn()
      this.focus = vi.fn()
      this.loadURL = vi.fn(async url => {
        if (url.includes('/bootstrap/')) Object.assign(state, dataPage)
        queueMicrotask(() => {
          if (!this.destroyed) { contents.emit('did-navigate', {}, url, state.httpStatus || 200); contents.emit('dom-ready') }
        })
      })
    }
    isDestroyed() { return this.destroyed }
    destroy() { this.destroyed = true; this.emit('closed') }
  }
  const session = { fromPartition: vi.fn(() => sourceSession) }
  return { client: createPixabayBrowser({ BrowserWindow, session }), state, dataPage, windows, sourceSession, session }
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('Pixabay normal browser search', () => {
  it('reads real-page metadata and downloads through one isolated session without exposing app credentials', async () => {
    const h = harness()
    const tracks = await h.client.search({ query: 'cinematic' })
    expect(tracks[0]).toMatchObject({ provider: 'pixabay', sourceUrl: 'https://pixabay.com/music/main-title-cinematic-1/', tags: ['instrumental'], hasVocals: false })
    expect(h.windows[0].loadURL).toHaveBeenCalledExactlyOnceWith(searchUrl)
    expect(h.windows[0].options.webPreferences).toEqual({ session: h.sourceSession, sandbox: true, contextIsolation: true, nodeIntegration: false })
    expect(h.windows[0].show).not.toHaveBeenCalled()
    expect(h.windows[0].destroyed).toBe(true)
    expect(h.sourceSession.fetch).toHaveBeenCalledExactlyOnceWith('https://pixabay.com/bootstrap/abc123.json', expect.objectContaining({ headers: { Accept: 'application/json' } }))
    await h.client.fetchAudio(tracks[0].audioUrl, { signal: AbortSignal.timeout(1000) })
    expect(h.session.fromPartition).toHaveBeenCalledExactlyOnceWith('persist:music-pixabay')
    expect(h.sourceSession.fetch.mock.calls[1]).toEqual([tracks[0].audioUrl, expect.objectContaining({ redirect: 'error' })])
    expect(() => h.client.fetchAudio('https://cdn.pixabay.com.evil.test/audio.mp3')).toThrow('地址异常')
  })

  it('shows a normal verification page and continues the original search after the user completes it', async () => {
    vi.useFakeTimers()
    const h = harness({ bootstrap: '', challenge: true })
    const progress = vi.fn()
    const pending = h.client.search({ query: 'cinematic', onProgress: progress })
    await vi.advanceTimersByTimeAsync(500)
    expect(h.windows[0].show).toHaveBeenCalledOnce()
    expect(progress).toHaveBeenCalledWith(expect.stringContaining('通过后会自动继续'))
    expect(h.sourceSession.fetch).not.toHaveBeenCalled()
    h.state.bootstrap = '/bootstrap/abc123.json'
    h.state.challenge = false
    await vi.advanceTimersByTimeAsync(500)
    expect(await pending).toHaveLength(1)
    expect(h.windows[0].loadURL).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels on closing verification and can search again without a stuck busy state', async () => {
    vi.useFakeTimers()
    const h = harness({ bootstrap: '', challenge: true })
    const pending = h.client.search({ query: 'cinematic' })
    const rejected = expect(pending).rejects.toThrow('搜索已取消')
    await vi.advanceTimersByTimeAsync(500)
    await expect(h.client.search({ query: 'piano' })).rejects.toThrow('正在搜索')
    h.windows[0].destroy()
    await rejected
    expect(h.sourceSession.fetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    h.state.bootstrap = '/bootstrap/abc123.json'
    h.state.challenge = false
    const next = h.client.search({ query: 'cinematic' })
    await vi.advanceTimersByTimeAsync(500)
    expect(await next).toHaveLength(1)
  })

  it('closes the source window on cancellation without importing results or fetching again', async () => {
    const h = harness({ bootstrap: '' })
    const controller = new AbortController()
    const pending = h.client.search({ query: 'cinematic', signal: controller.signal })
    controller.abort(new Error('已取消搜索。'))
    await expect(pending).rejects.toThrow('已取消搜索')
    expect(h.windows[0].destroyed).toBe(true)
    expect(h.sourceSession.fetch).not.toHaveBeenCalled()
  })

  it('bounds verification waiting and destroys the source window on timeout', async () => {
    const timeout = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    const h = harness({ bootstrap: '', challenge: true })
    const pending = h.client.search({ query: 'cinematic' })
    timeout.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
    await expect(pending).rejects.toThrow('验证超时')
    expect(AbortSignal.timeout).toHaveBeenCalledWith(120000)
    expect(h.windows[0].destroyed).toBe(true)
    expect(h.windows[0].loadURL).toHaveBeenCalledTimes(1)
    expect(h.sourceSession.fetch).not.toHaveBeenCalled()
  })

  it.each(['https://evil.test/bootstrap/abc.json', '/accounts/secret', '/bootstrap/abc.json?redirect=evil'])('rejects unexpected bootstrap address %s', async bootstrap => {
    const h = harness({ bootstrap })
    await expect(h.client.search({ query: 'cinematic' })).rejects.toThrow('地址异常')
    expect(h.sourceSession.fetch).not.toHaveBeenCalled()
    expect(h.windows[0].destroyed).toBe(true)
  })

  it('does not import a different query and blocks navigation or popups outside the source', async () => {
    vi.useFakeTimers()
    const h = harness({ url: 'https://pixabay.com/music/search/piano/' })
    const controller = new AbortController()
    const pending = h.client.search({ query: 'cinematic', signal: controller.signal })
    const rejected = expect(pending).rejects.toThrow('cancel')
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.sourceSession.fetch).not.toHaveBeenCalled()
    const event = { preventDefault: vi.fn() }
    h.windows[0].webContents.emit('will-navigate', event, 'file:///private')
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(h.windows[0].webContents.setWindowOpenHandler.mock.calls[0][0]()).toEqual({ action: 'deny' })
    controller.abort(new Error('cancel')); await rejected
  })

  it('distinguishes an empty result from a changed data format or rejected data request', async () => {
    const h = harness()
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ page: { results: [] } }) })
    expect(await h.client.search({ query: 'cinematic' })).toEqual([])
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ unexpected: [] }) })
    await expect(h.client.search({ query: 'cinematic' })).rejects.toThrow('数据格式已变化')
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: true, json: async () => { throw new Error('Unexpected HTML') } })
    await expect(h.client.search({ query: 'cinematic' })).rejects.toThrow('未返回音乐数据')
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: false, status: 500 })
    await expect(h.client.search({ query: 'cinematic' })).rejects.toThrow('500')
    expect(h.windows.every(window => window.destroyed)).toBe(true)
  })

  it('shows verification despite challenge URL parameters and does not use bootstrap data before verification', async () => {
    vi.useFakeTimers()
    const h = harness({ url: `${searchUrl}?__cf_chl_rt_tk=fixture`, challenge: true })
    const pending = h.client.search({ query: 'cinematic' })
    await vi.advanceTimersByTimeAsync(500)
    expect(h.windows[0].show).toHaveBeenCalledOnce()
    expect(h.windows[0].focus).toHaveBeenCalledOnce()
    expect(h.sourceSession.fetch).not.toHaveBeenCalled()
    h.state.challenge = false
    await vi.advanceTimersByTimeAsync(500)
    expect(await pending).toHaveLength(1)
  })

  it.each([403, 200])('opens the data challenge after HTTP %s and reads results after user verification without refetching', async status => {
    vi.useFakeTimers()
    const h = harness()
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: status === 200, status, headers: new Map([['content-type', 'text/html'], ['cf-mitigated', 'challenge']]) })
    h.dataPage.challenge = true
    h.dataPage.url += '?__cf_chl_tk=fixture'
    const progress = vi.fn()
    const pending = h.client.search({ query: 'cinematic', onProgress: progress })
    await vi.advanceTimersByTimeAsync(500)
    expect(h.windows[0].show).toHaveBeenCalledOnce()
    expect(progress).toHaveBeenCalledWith(expect.stringContaining('音乐数据请求被网站拦截'))
    expect(h.windows[0].destroyed).toBe(false)
    h.state.challenge = false
    await vi.advanceTimersByTimeAsync(500)
    expect(await pending).toHaveLength(1)
    expect(h.sourceSession.fetch).toHaveBeenCalledTimes(1)
    expect(h.sourceSession.fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ credentials: 'include', referrer: searchUrl }))
    expect(h.windows[0].loadURL).toHaveBeenLastCalledWith('https://pixabay.com/bootstrap/abc123.json', { httpReferrer: searchUrl })
    expect(h.windows[0].destroyed).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports a persistent data denial instead of looping or treating it as an empty catalog', async () => {
    const h = harness()
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: false, status: 403 })
    Object.assign(h.dataPage, { httpStatus: 403, data: undefined })
    await expect(h.client.search({ query: 'cinematic' })).rejects.toThrow('网站仍拒绝访问音乐数据（403）')
    expect(h.windows[0].loadURL).toHaveBeenCalledTimes(2)
    expect(h.sourceSession.fetch).toHaveBeenCalledTimes(1)
    expect(h.windows[0].destroyed).toBe(true)
  })

  it('cancels the data verification window and releases the search for another attempt', async () => {
    vi.useFakeTimers()
    const h = harness()
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: false, status: 403 })
    h.dataPage.challenge = true
    const pending = h.client.search({ query: 'cinematic' })
    const rejected = expect(pending).rejects.toThrow('搜索已取消')
    await vi.advanceTimersByTimeAsync(500)
    h.windows[0].destroy()
    await rejected
    expect(vi.getTimerCount()).toBe(0)
    Object.assign(h.state, { url: searchUrl, bootstrap: '/bootstrap/abc123.json', challenge: false })
    const next = h.client.search({ query: 'cinematic' })
    await vi.advanceTimersByTimeAsync(500)
    expect(await next).toHaveLength(1)
  })

  it('times out data verification within the original search deadline', async () => {
    vi.useFakeTimers()
    const timeout = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    const h = harness()
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: false, status: 403 })
    h.dataPage.challenge = true
    const pending = h.client.search({ query: 'cinematic' })
    const rejected = expect(pending).rejects.toThrow('验证超时')
    await vi.advanceTimersByTimeAsync(500)
    timeout.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
    await rejected
    expect(AbortSignal.timeout).toHaveBeenCalledTimes(1)
    expect(h.windows[0].destroyed).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not open verification for ordinary rate limits', async () => {
    const h = harness()
    h.sourceSession.fetch.mockResolvedValueOnce({ ok: false, status: 429 })
    await expect(h.client.search({ query: 'cinematic' })).rejects.toThrow('请求过于频繁（429）')
    expect(h.windows[0].show).not.toHaveBeenCalled()
    expect(h.windows[0].loadURL).toHaveBeenCalledTimes(1)
  })
})
