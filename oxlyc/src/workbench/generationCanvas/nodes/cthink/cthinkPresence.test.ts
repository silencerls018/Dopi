import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('C-Think service presence', () => {
  it('follows actual service readiness and hides the entry after a failed probe', async () => {
    const presence = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error('offline'))
    vi.stubGlobal('window', { oxlycDesktop: { simpai: { presence } } })
    const state = await import('./cthinkPresence')
    await state.refreshCThinkPresence()
    expect(state.getCThinkRunning()).toBe(false)
    await state.refreshCThinkPresence()
    expect(state.getCThinkRunning()).toBe(true)
    await state.refreshCThinkPresence()
    expect(state.getCThinkRunning()).toBe(false)
  })

  it('shares concurrent probes and rejects a stale response after an explicit stop', async () => {
    let resolve!: (value: { ok: boolean }) => void
    const presence = vi.fn(
      () =>
        new Promise<{ ok: boolean }>((done) => {
          resolve = done
        }),
    )
    vi.stubGlobal('window', { oxlycDesktop: { simpai: { presence } } })
    const state = await import('./cthinkPresence')
    const first = state.refreshCThinkPresence()
    expect(state.refreshCThinkPresence()).toBe(first)
    state.publishCThinkRunning(false)
    resolve({ ok: true })
    await first
    expect(presence).toHaveBeenCalledTimes(1)
    expect(state.getCThinkRunning()).toBe(false)
  })
})
