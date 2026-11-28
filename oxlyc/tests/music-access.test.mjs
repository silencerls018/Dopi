/* global AbortController, AbortSignal, Response, queueMicrotask */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
const { createMusicAccess } = createRequire(import.meta.url)('../resources/music-workbench/music-access')
const track = { provider: 'pixabay', sourceUrl: 'https://pixabay.com/music/test-1/', audioUrl: 'https://cdn.pixabay.com/audio/test.mp3' }
function harness() {
  const state = { url: track.sourceUrl, ready: true, challenge: true }, windows = []
  const sourceSession = { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn() }
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.destroyed = false; windows.push(this)
      const contents = Object.assign(new EventEmitter(), { executeJavaScript: vi.fn(async () => ({ ...state })), setWindowOpenHandler: vi.fn() })
      Object.defineProperty(this, 'webContents', { get: () => { if (this.destroyed) throw new Error('Object has been destroyed'); return contents } })
      this.show = vi.fn(); this.loadURL = vi.fn(async () => { queueMicrotask(() => contents.emit('dom-ready')) })
    }
    isDestroyed() { return this.destroyed }
    destroy() { this.destroyed = true; this.emit('closed') }
  }
  const session = { fromPartition: vi.fn(() => sourceSession) }
  const fetchAudio = vi.fn(async () => state.challenge ? new Response('<html>challenge</html>', { status: 403, headers: { 'Content-Type': 'text/html' } }) : new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } }))
  const onStatus = vi.fn(), fetch = createMusicAccess({ BrowserWindow, session, fetchAudio, onStatus })
  return { state, windows, session, fetchAudio, onStatus, fetch }
}
afterEach(() => vi.useRealTimers())
describe('user-completed audio verification', () => {
  it('shows the source in the same cookie session, then retries the exact Range request once', async () => {
    vi.useFakeTimers(); const h = harness()
    const result = h.fetch(track, { headers: { Range: 'bytes=0-1023' } })
    await vi.advanceTimersByTimeAsync(500)
    expect(h.windows[0].show).toHaveBeenCalledOnce()
    expect(h.session.fromPartition).toHaveBeenCalledWith('persist:music-pixabay')
    expect(h.windows[0].options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
    expect(h.onStatus).toHaveBeenCalledWith(expect.objectContaining({ phase: 'waiting' }))
    h.state.challenge = false; await vi.advanceTimersByTimeAsync(500)
    expect((await result).status).toBe(200)
    expect(h.fetchAudio).toHaveBeenCalledTimes(2)
    expect(h.fetchAudio.mock.calls[1][1].headers).toEqual({ Range: 'bytes=0-1023' })
    expect(h.windows[0].destroyed).toBe(true)
  })
  it('shares one popup between playback and download; canceling one caller keeps the other alive', async () => {
    vi.useFakeTimers(); const h = harness(), controller = new AbortController()
    const first = h.fetch(track, { signal: controller.signal }), rejected = expect(first).rejects.toThrow('changed track')
    const second = h.fetch(track)
    await vi.advanceTimersByTimeAsync(500)
    expect(h.windows).toHaveLength(1)
    controller.abort(new Error('changed track')); await rejected
    expect(h.windows[0].destroyed).toBe(false)
    h.state.challenge = false; await vi.advanceTimersByTimeAsync(500)
    expect((await second).ok).toBe(true)
  })
  it('closing the popup settles safely and the next explicit attempt can open it again', async () => {
    vi.useFakeTimers(); const h = harness()
    const first = h.fetch(track), rejected = expect(first).rejects.toThrow('再次点击播放')
    await vi.advanceTimersByTimeAsync(500); h.windows[0].destroy(); await rejected
    const retry = h.fetch(track)
    await vi.advanceTimersByTimeAsync(500)
    expect(h.windows).toHaveLength(2)
    h.state.challenge = false; await vi.advanceTimersByTimeAsync(500)
    expect((await retry).ok).toBe(true)
  })
  it('does not open a popup for waveform reads, ordinary 404s or mismatched source sites', async () => {
    const h = harness()
    await expect(h.fetch(track, { interactive: false })).rejects.toThrow('未取得音频')
    h.fetchAudio.mockResolvedValueOnce(new Response('', { status: 404 }))
    expect((await h.fetch(track)).status).toBe(404)
    await expect(h.fetch({ ...track, sourceUrl: 'https://evil.test/verify' })).rejects.toThrow('未取得音频')
    expect(h.windows).toHaveLength(0)
  })
  it('a plain access denial is probed without showing a window or retrying forever', async () => {
    vi.useFakeTimers(); const h = harness(); h.state.challenge = false
    h.fetchAudio.mockImplementation(async () => new Response('forbidden', { status: 403 }))
    const result = h.fetch(track), rejected = expect(result).rejects.toThrow('仍拒绝音频访问')
    await vi.advanceTimersByTimeAsync(500); await rejected
    expect(h.windows[0].show).not.toHaveBeenCalled()
    expect(h.fetchAudio).toHaveBeenCalledTimes(2)
  })
  it('stops waiting at the deadline and permits another attempt', async () => {
    vi.useFakeTimers(); const h = harness(), timeout = new AbortController()
    const original = AbortSignal.timeout
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => ms === 120000 ? timeout.signal : original(ms))
    try {
      const result = h.fetch(track), rejected = expect(result).rejects.toThrow('验证超时')
      await vi.advanceTimersByTimeAsync(500)
      timeout.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError' })); await rejected
      expect(h.windows[0].destroyed).toBe(true)
    } finally { vi.restoreAllMocks() }
  })
})
