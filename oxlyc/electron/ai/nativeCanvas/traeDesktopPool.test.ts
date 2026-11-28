import path from 'node:path'
import os from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTraeDesktopPool } from './traeDesktopPool'
import type { TraeDesktopBridge } from './traeDesktopBridge'

const pools: ReturnType<typeof createTraeDesktopPool>[] = []
afterEach(async () => { for (const pool of pools.splice(0)) await pool.close(); vi.useRealTimers() })
const workspace = (name = 'a') => path.join(os.tmpdir(), `oxlyc-pool-test-${name}`)
function fixture(options = {}) {
  const bridges: TraeDesktopBridge[] = []
  const connect = vi.fn(async () => {
    const bridge: TraeDesktopBridge = { entry: { exePath: 'Trae CN.exe', version: '3.4.18' } as TraeDesktopBridge['entry'],
      request: vi.fn(async () => ({ loggedIn: true, models: [] })),
      releaseTurn: vi.fn(async () => { bridge.cleanupConfirmed = true }), close: vi.fn(async () => {}) }
    bridges.push(bridge); return bridge
  })
  const pool = createTraeDesktopPool({ connect, ...options }); pools.push(pool)
  return { pool, connect, bridges, acquire: (name = 'a', signal = new AbortController().signal, projectId = 'p') => pool.acquire(workspace(name), signal, { projectId }) }
}

describe('TRAE desktop connection reuse', () => {
  it('reuses a released host, revokes old leases and never forwards events to the previous turn', async () => {
    const f = fixture(), first = await f.acquire(), listener = vi.fn()
    first.onEvent = listener
    await first.close()
    expect(first.cleanupConfirmed).toBe(true)
    await expect(first.request('renderer', 'prompt')).rejects.toThrow('已释放')
    const second = await f.acquire(), next = vi.fn()
    second.onEvent = next
    f.bridges[0].onEvent?.({ event: 'text_message' })
    expect(listener).not.toHaveBeenCalled(); expect(next).toHaveBeenCalledOnce()
    expect(f.connect).toHaveBeenCalledOnce(); expect(f.bridges[0].close).not.toHaveBeenCalled()
    await second.close()
    expect(f.bridges[0].releaseTurn).toHaveBeenCalledTimes(2)
  })
  it('rejects overlapping turns without starting another window', async () => {
    const f = fixture(); await f.acquire()
    await expect(f.acquire()).rejects.toThrow('上一条')
    expect(f.connect).toHaveBeenCalledOnce()
  })
  it('bounds idle windows, retains active windows and scopes cleanup by project', async () => {
    const f = fixture(), active = await f.acquire('active', undefined, 'other')
    const first = await f.acquire(); await first.close()
    const second = await f.acquire('b'); await second.close()
    await vi.waitFor(() => expect(f.bridges[1].close).toHaveBeenCalledOnce())
    expect(f.bridges[0].close).not.toHaveBeenCalled(); expect(f.bridges[2].close).not.toHaveBeenCalled()
    await f.pool.close('p')
    expect(f.bridges[2].close).toHaveBeenCalledOnce(); expect(f.bridges[0].close).not.toHaveBeenCalled()
    await active.close()
  })
  it('expires only idle hosts and keeps the new round alive beyond the previous idle deadline', async () => {
    vi.useFakeTimers()
    const f = fixture({ idleMs: 1000 }), first = await f.acquire(); await first.close()
    await vi.advanceTimersByTimeAsync(900)
    const second = await f.acquire()
    await vi.advanceTimersByTimeAsync(2000)
    expect(f.bridges[0].close).not.toHaveBeenCalled()
    await second.close(); await vi.advanceTimersByTimeAsync(1000)
    expect(f.bridges[0].close).toHaveBeenCalledOnce()
    await f.acquire(); expect(f.connect).toHaveBeenCalledTimes(2)
  })
  it('discards uncertain cleanup instead of reusing native privileges', async () => {
    const f = fixture(), first = await f.acquire()
    f.bridges[0].releaseTurn = vi.fn(async () => { f.bridges[0].cleanupConfirmed = false; f.bridges[0].cleanupPendingAgentIds = ['owned'] })
    await first.close()
    expect(first.cleanupConfirmed).toBe(false); expect(first.cleanupPendingAgentIds).toEqual(['owned'])
    expect(f.bridges[0].close).toHaveBeenCalledOnce()
    await f.acquire(); expect(f.connect).toHaveBeenCalledTimes(2)
  })
  it('drops cancelled or disconnected hosts, but a completed turn abort does not close its released host', async () => {
    const f = fixture(), controller = new AbortController(), first = await f.acquire('a', controller.signal)
    await first.close(); controller.abort()
    expect(f.bridges[0].close).not.toHaveBeenCalled()
    const cancel = new AbortController(), second = await f.acquire('a', cancel.signal)
    cancel.abort(); await second.close()
    expect(second.cleanupConfirmed).toBe(false)
    expect(f.bridges[0].close).toHaveBeenCalledOnce()
    const third = await f.acquire(), events = vi.fn(); third.onEvent = events
    f.bridges[1].onEvent?.({ event: 'bridge_error', error: 'closed' })
    await third.close(); expect(events).toHaveBeenCalledOnce()
    await f.acquire(); expect(f.connect).toHaveBeenCalledTimes(3)
  })
  it('reuses only an idle matching installation for a model probe', async () => {
    const f = fixture(), lease = await f.acquire(), entry = f.bridges[0].entry
    expect(await f.pool.readIdleModels(entry, new AbortController().signal)).toBeUndefined()
    await lease.close()
    expect(await f.pool.readIdleModels({ ...entry, version: 'different' }, new AbortController().signal)).toBeUndefined()
    expect(await f.pool.readIdleModels(entry, new AbortController().signal)).toMatchObject({ loggedIn: true })
    expect(f.connect).toHaveBeenCalledOnce(); expect(f.bridges[0].close).not.toHaveBeenCalled()
  })
  it('cancels a pending connection without leaving a reusable late window', async () => {
    let complete!: (bridge: TraeDesktopBridge) => void
    const controller = new AbortController(), bridge = { close: vi.fn(async () => {}) } as unknown as TraeDesktopBridge
    const pool = createTraeDesktopPool({ connect: async () => new Promise(resolve => { complete = resolve }) }); pools.push(pool)
    const pending = pool.acquire(workspace(), controller.signal)
    const rejected = expect(pending).rejects.toThrow()
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
    controller.abort(); complete(bridge); await rejected
    expect(bridge.close).toHaveBeenCalledOnce()
  })
})
