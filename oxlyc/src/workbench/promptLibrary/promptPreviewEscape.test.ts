import { afterEach, expect, it, vi } from 'vitest'
import { bindPromptPreviewEscape } from './promptPreviewEscape'

afterEach(() => vi.useRealTimers())
it('exits fullscreen without closing, handles reentry and cleans up', () => {
  vi.useFakeTimers()
  const doc = Object.assign(new EventTarget(), { fullscreenElement: {} as object | null, exitFullscreen: vi.fn(async () => {}) })
  const target = new EventTarget()
  const close = vi.fn()
  const cleanup = bindPromptPreviewEscape(doc as unknown as Document, target as unknown as Window, close)
  const escape = () => target.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape', repeat: false }))
  escape()
  expect(doc.exitFullscreen).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  doc.fullscreenElement = null
  doc.dispatchEvent(new Event('fullscreenchange'))
  escape()
  expect(close).not.toHaveBeenCalled()
  doc.fullscreenElement = {}
  doc.dispatchEvent(new Event('fullscreenchange'))
  escape()
  expect(doc.exitFullscreen).toHaveBeenCalledTimes(2)
  doc.fullscreenElement = null
  doc.dispatchEvent(new Event('fullscreenchange'))
  vi.advanceTimersByTime(301)
  escape()
  expect(close).toHaveBeenCalledOnce()
  cleanup()
  escape()
  expect(close).toHaveBeenCalledOnce()
})
