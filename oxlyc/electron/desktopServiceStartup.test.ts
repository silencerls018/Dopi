import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDesktopServiceStartup, waitForStartupStep } from './desktopServiceStartup'
import { setDesktopStartupReadiness, waitForDesktopStartup, waitForNativeAccountStartup } from './desktopStartupReadiness'

const deferred = () => {
  let resolve!: () => void
  return { promise: new Promise<void>(done => { resolve = done }), resolve: () => resolve() }
}
afterEach(() => vi.useRealTimers())

describe('desktop background startup', () => {
  it('cleans up readiness deadlines on success, failure, shutdown and timeout', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    await waitForStartupStep(Promise.resolve(), 60_000, controller.signal)
    expect(vi.getTimerCount()).toBe(0)
    await expect(waitForStartupStep(Promise.reject(Error('startup')), 60_000, controller.signal)).rejects.toThrow('startup')
    expect(vi.getTimerCount()).toBe(0)
    const timeout = waitForStartupStep(deferred().promise, 1_000, controller.signal)
    await vi.advanceTimersByTimeAsync(1_000)
    await timeout
    const shutdown = waitForStartupStep(deferred().promise, 60_000, controller.signal)
    controller.abort()
    await shutdown
    await waitForStartupStep(deferred().promise, 60_000, controller.signal)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does no optional work before the window and coalesces early AI requests', async () => {
    const probe = deferred()
    const account = vi.fn(() => probe.promise)
    const core = vi.fn()
    const ready = vi.fn()
    const startup = createDesktopServiceStartup({ stages: [[{ name: 'account', start: account }], [{ name: 'MCP', start: core }]], onReady: ready, onError: vi.fn() })
    const first = startup.ensureReady()
    expect(startup.isReady()).toBe(false)
    expect(startup.ensureReady()).toBe(first)
    await Promise.resolve()
    expect(account).not.toHaveBeenCalled()
    startup.windowReady(30_000)
    await vi.waitFor(() => expect(account).toHaveBeenCalledOnce())
    expect(core).not.toHaveBeenCalled()
    probe.resolve()
    await first
    expect(startup.isReady()).toBe(true)
    expect(core).toHaveBeenCalledOnce()
    expect(ready).toHaveBeenCalledOnce()
    startup.stop()
    expect(startup.isReady()).toBe(false)
  })

  it('requires a working profile for bot calls without disabling independent native providers', async () => {
    const services = vi.fn(async () => {})
    const profiles = vi.fn(async () => {}).mockRejectedValueOnce(new Error('unavailable'))
    const dispose = setDesktopStartupReadiness(services, profiles)
    try {
      await expect(waitForDesktopStartup('bot')).rejects.toThrow('unavailable')
      await waitForNativeAccountStartup('qoder-agent')
      expect(profiles).toHaveBeenCalledTimes(1)
      await waitForDesktopStartup('bot')
      expect(profiles).toHaveBeenCalledTimes(2)
      expect(services).toHaveBeenCalledTimes(3)
    } finally { dispose() }
  })

  it('limits native probes to two and completes despite an unavailable account', async () => {
    const probes = [deferred(), deferred(), deferred()]
    const starts = probes.map(probe => vi.fn(() => probe.promise))
    const onError = vi.fn(), onReady = vi.fn()
    const startup = createDesktopServiceStartup({
      stages: [starts.map((start, index) => ({ name: String(index), start })), [{ name: 'missing', start: () => { throw Error('offline') } }]],
      onError, onReady,
    })
    startup.windowReady(30_000)
    const ready = startup.ensureReady()
    await vi.waitFor(() => expect(starts[1]).toHaveBeenCalledOnce())
    expect(starts[2]).not.toHaveBeenCalled()
    probes[0].resolve()
    await vi.waitFor(() => expect(starts[2]).toHaveBeenCalledOnce())
    probes[1].resolve(); probes[2].resolve()
    await ready
    expect(onError).toHaveBeenCalledWith('missing', expect.any(Error))
    expect(onReady).toHaveBeenCalledOnce()
    startup.stop()
  })

  it('waits briefly in the background but an explicit AI request bypasses that delay', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const start = vi.fn(), onReady = vi.fn()
    const startup = createDesktopServiceStartup({ stages: [[{ name: 'account', start }]], onError: vi.fn(), onReady })
    startup.windowReady(750)
    await vi.advanceTimersByTimeAsync(749)
    expect(start).not.toHaveBeenCalled()
    await startup.ensureReady()
    expect(start).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1000)
    expect(start).toHaveBeenCalledOnce()
    expect(onReady).toHaveBeenCalledOnce()
    startup.stop()
  })

  it('automatically warms enabled services after the window without an AI request', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const start = vi.fn()
    const startup = createDesktopServiceStartup({ stages: [[{ name: 'account', start }]], onError: vi.fn(), onReady: vi.fn() })
    startup.windowReady(750)
    await vi.advanceTimersByTimeAsync(750)
    await startup.ensureReady()
    expect(start).toHaveBeenCalledOnce()
    startup.stop()
  })

  it('cancels queued work and closes a service that finishes starting during shutdown', async () => {
    const probe = deferred(), stop = vi.fn(), next = vi.fn(), onReady = vi.fn()
    const startup = createDesktopServiceStartup({ stages: [[{ name: 'slow', start: () => probe.promise, stop }], [{ name: 'next', start: next }]], onError: vi.fn(), onReady })
    startup.windowReady()
    const ready = startup.ensureReady()
    const failed = expect(ready).rejects.toThrow('shutting down')
    await Promise.resolve()
    startup.stop()
    probe.resolve()
    await failed
    expect(stop).toHaveBeenCalledOnce()
    expect(next).not.toHaveBeenCalled()
    expect(onReady).not.toHaveBeenCalled()
  })

  it('does not launch anything when the app closes before the window is ready', async () => {
    const start = vi.fn()
    const startup = createDesktopServiceStartup({ stages: [[{ name: 'account', start }]], onError: vi.fn(), onReady: vi.fn() })
    const ready = startup.ensureReady()
    const failed = expect(ready).rejects.toThrow('shutting down')
    startup.stop()
    startup.windowReady()
    await failed
    expect(start).not.toHaveBeenCalled()
  })

  it('makes native text calls wait without blocking unrelated remote providers', async () => {
    const probe = deferred(), wait = vi.fn(() => probe.promise)
    const dispose = setDesktopStartupReadiness(wait)
    try {
      await waitForNativeAccountStartup('remote-provider')
      expect(wait).not.toHaveBeenCalled()
      let completed = false
      const native = waitForNativeAccountStartup('workbuddy-agent').then(() => { completed = true })
      await Promise.resolve()
      expect(completed).toBe(false)
      probe.resolve()
      await native
      expect(completed).toBe(true)
    } finally { dispose() }
  })
})
