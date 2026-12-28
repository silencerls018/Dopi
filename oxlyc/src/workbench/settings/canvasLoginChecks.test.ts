import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cancelCanvasLoginCheck, followCanvasLogin, onCanvasLoginCheck, verifyCanvasLogin } from './canvasLoginChecks'

const cleanups: Array<() => void> = []
let focused = true
let revision = 0
beforeEach(() => {
  vi.useFakeTimers()
  focused = true
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }))
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => focused }))
})
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('follows a terminal opening before Qoder finishes login, even without a window focus event', async () => {
  const check = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true)
  cleanups.push(onCanvasLoginCheck(check))
  followCanvasLogin('qoder', ++revision)
  await vi.advanceTimersByTimeAsync(100_000)
  expect(check.mock.calls).toEqual([['qoder', 'login'], ['qoder', 'retry'], ['qoder', 'retry']])
  expect(vi.getTimerCount()).toBe(0)
})

it('coalesces notifications from settings and chat and updates both on a manual check', async () => {
  const chat = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
  const settings = vi.fn().mockResolvedValue(true)
  cleanups.push(onCanvasLoginCheck(chat), onCanvasLoginCheck(settings))
  followCanvasLogin('trae', ++revision)
  followCanvasLogin('trae', revision)
  await vi.advanceTimersByTimeAsync(100)
  verifyCanvasLogin('trae')
  await vi.advanceTimersByTimeAsync(50_000)
  verifyCanvasLogin('codex')
  await vi.advanceTimersByTimeAsync(50_000)
  expect(chat.mock.calls).toEqual([['trae', 'login'], ['trae', 'retry'], ['codex', 'manual']])
  expect(settings.mock.calls).toEqual(chat.mock.calls)
})

it('pauses while the browser is in front and combines focus and visibility changes', async () => {
  focused = false
  const check = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
  cleanups.push(onCanvasLoginCheck(check))
  followCanvasLogin('qoder', ++revision)
  await vi.advanceTimersByTimeAsync(90_000)
  expect(check).toHaveBeenCalledTimes(1)
  focused = true
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(1000)
  expect(check).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('does not overlap slow checks and does not restart after logout or a path change', async () => {
  let finish!: (verified: boolean) => void
  const check = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve }))
  cleanups.push(onCanvasLoginCheck(check))
  followCanvasLogin('gemini', ++revision)
  window.dispatchEvent(new Event('focus'))
  verifyCanvasLogin('gemini')
  await vi.advanceTimersByTimeAsync(5_000)
  cancelCanvasLoginCheck('gemini')
  finish(false)
  await vi.advanceTimersByTimeAsync(100_000)
  expect(check).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('bounds unsuccessful retries, releases listeners and leaves unrelated clients alone', async () => {
  const check = vi.fn().mockResolvedValue(false)
  cleanups.push(onCanvasLoginCheck(check))
  followCanvasLogin('doubaocli', ++revision)
  await vi.advanceTimersByTimeAsync(300_000)
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(5000)
  expect(check.mock.calls.map(([id]) => id)).toEqual(Array(6).fill('doubaocli'))
  expect(vi.getTimerCount()).toBe(0)
})

it('ends the follow-up when all consuming views close or no view uses the account', async () => {
  const check = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue(false)
  const dispose = onCanvasLoginCheck(check)
  cleanups.push(dispose)
  followCanvasLogin('workbuddy', ++revision)
  await vi.advanceTimersByTimeAsync(5000)
  expect(check).toHaveBeenCalledTimes(1)
  followCanvasLogin('minimax', ++revision)
  await vi.advanceTimersByTimeAsync(100)
  dispose()
  await vi.advanceTimersByTimeAsync(5000)
  expect(check).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('can follow a login result from a bridge without setup events and expires even if the user stays away', async () => {
  focused = false
  const check = vi.fn().mockResolvedValue(false)
  cleanups.push(onCanvasLoginCheck(check))
  followCanvasLogin('qoder')
  await vi.advanceTimersByTimeAsync(181_000)
  focused = true
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(5000)
  expect(check).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})
