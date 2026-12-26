import { afterEach, expect, it, vi } from 'vitest'
import { invokeDesktopRpc, transportTimeoutMs } from './mcpLocalHttp'

const instance = { port: 49200, token: 'fixture', pid: 1, startedAt: 1, version: '0.1' }

it('aligns long-running tool deadlines across both internal transports', () => {
  vi.stubEnv('OXLYC_POLL_TIMEOUT_MS', '')
  expect(transportTimeoutMs('oxlyc_read_canvas')).toBe(360_000)
  expect(transportTimeoutMs('oxlyc_process_video')).toBe(540_000)
  expect(transportTimeoutMs('generate')).toBe(900_000)
  vi.stubEnv('OXLYC_POLL_TIMEOUT_MS', '1200000')
  expect(transportTimeoutMs('oxlyc_generate')).toBe(1_500_000)
  expect(transportTimeoutMs('generate')).toBe(1_500_000)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([
  ['canvas.edit', { dryRun: true }],
  ['canvas.edit', { ifRevision: 'read-version' }],
  ['canvas.deleteNodes', { dryRun: false }],
  ['canvas.deleteNodes', { ifRevision: 'read-version' }],
  ['canvas.read', { context: {} }],
] as const)('rejects the %s upgrade on an old desktop without replay as a legacy method', async (method, params) => {
  const request = vi.fn(async (_url: string, options: RequestInit) => {
    const wire = JSON.parse(String(options.body))
    expect(wire).toEqual({ method: method + '.v2', params })
    return Response.json({ ok: false, error: '未知方法: ' + wire.method }, { status: 404 })
  })
  vi.stubGlobal('fetch', request)
  await expect(invokeDesktopRpc(instance, method, params)).rejects.toThrow('更新并重启')
  expect(request).toHaveBeenCalledOnce()
})

it('keeps legacy RPC methods and gates Hermes-only routing independently', async () => {
  const fetch = vi.fn(async () => Response.json({ ok: true, result: { changed: false } }))
  vi.stubGlobal('fetch', fetch)
  for (const hermes of [true, false]) {
    const result = await invokeDesktopRpc(instance, 'canvas.edit', {}, hermes)
    expect(result).toEqual({ changed: false })
    const [, options] = fetch.mock.lastCall! as unknown as [string, RequestInit]
    expect(JSON.parse(String(options.body))).toEqual({ method: 'canvas.edit', params: {} })
    expect(new Headers(options.headers).get('x-hermes-oxlyc-tools')).toBe(hermes ? '1' : null)
    expect(options.redirect).toBe('error')
  }
})

it('keeps the slow polling window through body consumption and never replays a timed out write', async () => {
  vi.useFakeTimers()
  vi.stubEnv('OXLYC_POLL_TIMEOUT_MS', String(20 * 60_000))
  let signal!: AbortSignal
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    signal = options.signal!
    return { json: () => new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })) }
  })
  vi.stubGlobal('fetch', fetch)
  const pending = expect(invokeDesktopRpc(instance, 'generate', {}, true)).rejects.toThrow('勿重复提交')
  await vi.advanceTimersByTimeAsync(24 * 60_000)
  expect(signal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(60_000)
  await pending
  expect(fetch).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
