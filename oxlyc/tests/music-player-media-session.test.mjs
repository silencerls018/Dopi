import { describe, it, expect, vi } from 'vitest'
import { bindMediaSession } from '../resources/music-workbench/local-player/ui/media-session.mjs'

function fixture() {
  const audio = Object.assign(new EventTarget(), { currentTime: 6, duration: 30, playbackRate: 1, paused: true })
  const controls = { play: vi.fn(), pause: vi.fn(), stop: vi.fn(), adjacent: vi.fn(), seek: vi.fn() }
  const handlers = new Map()
  const session = {
    setActionHandler: vi.fn((name, handler) => handlers.set(name, handler)),
    setPositionState: vi.fn(),
  }
  const host = Object.assign(new EventTarget(), {
    navigator: { mediaSession: session },
    MediaMetadata: class { constructor(fields) { Object.assign(this, fields) } },
  })
  const item = { name: '雨夜.wav', path: 'C:\\private\\雨夜.wav', relativePath: 'private\\雨夜.wav' }
  return { host, session, audio, controls, handlers, item, show: bindMediaSession(audio, controls, host) }
}

describe('desktop audio media session', () => {
  it('routes transport and seeking through player controls, including A/B and queue handling', () => {
    const { audio, controls, handlers, item, show } = fixture()
    expect(handlers.size).toBe(0)
    show(item)
    handlers.get('play')()
    audio.paused = false
    handlers.get('play')()
    expect(controls.play).toHaveBeenCalledOnce()
    handlers.get('pause')()
    handlers.get('stop')()
    handlers.get('previoustrack')()
    handlers.get('nexttrack')()
    expect(controls.pause).toHaveBeenCalledOnce()
    expect(controls.stop).toHaveBeenCalledOnce()
    expect(controls.adjacent.mock.calls).toEqual([[-1], [1]])
    handlers.get('seekbackward')()
    handlers.get('seekforward')({ seekOffset: 7 })
    handlers.get('seekto')({ seekTime: 0 })
    handlers.get('seekto')({ seekTime: NaN })
    expect(controls.seek.mock.calls).toEqual([[1], [13], [0]])
    expect(audio.currentTime).toBe(6)
  })

  it('publishes only public fields and clears old metadata on track changes', () => {
    const { show, session, item } = fixture()
    show(item, { title: '雨夜', artist: 'AC/DC', album: '测试', location: item.path })
    expect(session.metadata).toEqual({ title: '雨夜', artist: 'AC/DC', album: '测试' })
    show({ name: '/private/next.wav' }, { title: item.path, artist: '/Users/private', album: 'file:///private/x' })
    expect(session.metadata).toEqual({ title: 'next.wav', artist: '', album: '' })
    show({ name: 'moved\\new name.wav' })
    expect(session.metadata.title).toBe('new name.wav')
  })

  it('keeps position synchronized across speed changes, seek loops, errors, unload and page exit', () => {
    const { audio, session, handlers, host, item, show } = fixture()
    audio.duration = NaN
    show(item)
    expect(session.playbackState).toBe('paused')
    expect(session.setPositionState).toHaveBeenLastCalledWith()
    audio.paused = false
    audio.duration = 30
    audio.dispatchEvent(new Event('playing'))
    expect(session.playbackState).toBe('playing')
    expect(session.setPositionState).toHaveBeenLastCalledWith({ position: 6, duration: 30, playbackRate: 1 })
    audio.playbackRate = 1.5
    audio.dispatchEvent(new Event('ratechange'))
    expect(session.setPositionState).toHaveBeenLastCalledWith({ position: 6, duration: 30, playbackRate: 1.5 })
    audio.currentTime = 2.125
    audio.dispatchEvent(new Event('seeked'))
    expect(session.setPositionState).toHaveBeenLastCalledWith({ position: 2.125, duration: 30, playbackRate: 1.5 })
    audio.error = true
    audio.dispatchEvent(new Event('error'))
    expect(session.playbackState).toBe('paused')
    show(null)
    expect(session.playbackState).toBe('none')
    expect(session.metadata).toBeNull()
    expect(session.setPositionState).toHaveBeenLastCalledWith()
    expect([...handlers.values()].every(value => value === null)).toBe(true)
    show(item)
    expect(handlers.get('play')).toBeTypeOf('function')
    host.dispatchEvent(new Event('pagehide'))
    show(item)
    expect(session.metadata).toBeNull()
    expect(handlers.get('play')).toBeNull()
    session.setPositionState.mockClear()
    audio.dispatchEvent(new Event('play'))
    expect(session.setPositionState).not.toHaveBeenCalled()
  })

  it('supports hosts without media keys and those with only partial support', () => {
    const { audio, controls, item, host, session, show, handlers } = fixture()
    expect(() => bindMediaSession(audio, controls, {})(item)).not.toThrow()
    delete host.MediaMetadata
    session.setPositionState.mockImplementation(() => { throw new Error('not supported') })
    session.setActionHandler.mockImplementationOnce(() => { throw new Error('not supported') })
    expect(() => show(item)).not.toThrow()
    expect(handlers.get('play')).toBeUndefined()
    handlers.get('nexttrack')()
    expect(controls.adjacent).toHaveBeenCalledWith(1)
  })
})
