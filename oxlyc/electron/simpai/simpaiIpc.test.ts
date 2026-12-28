import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Exercising the real IPC handlers never touches Electron, user files, Python,
// or a listening port. Resetting the module simulates a fresh main process.
type Handler = (event: unknown, payload: unknown) => Promise<Record<string, unknown>>
const fake = vi.hoisted(() => ({
  config: '',
  handlers: new Map<string, Handler>(),
  spawn: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { getPath: () => '/test' },
  ipcMain: { handle: (key: string, handler: Handler) => fake.handlers.set(key, handler) },
  dialog: {},
}))
vi.mock('../assets/projectAssetStore', () => ({ writeAsset: vi.fn() }))
vi.mock('./loraLibrary', () => ({ LoraLibrary: class {} }))
vi.mock('node:child_process', () => ({ spawn: fake.spawn, execFileSync: vi.fn() }))
vi.mock('node:fs', () => ({ default: {
  existsSync: () => true,
  readFileSync: () => fake.config,
  writeFileSync: (_path: string, data: string) => { fake.config = data },
} }))

const original = 'http://127.0.0.1:8217'
const second = 'http://127.0.0.1:8191'
const id = { run_id: 'oxlyc-node-17374624513' }
const prefix = '[CTHINK_UNREACHABLE]'
const catalog = { ok: true, presets: [{ name: 'Studio', backend_engine: 'Comfy' }] }
const json = (value: unknown, status = 200) => Response.json(value, { status })
const http = vi.fn<typeof fetch>()
function invoke(name: string, payload: unknown = id) {
  return fake.handlers.get('oxlyc:simpai:' + name)!({}, payload)
}
async function reboot() {
  vi.resetModules()
  fake.handlers.clear()
  const { registerSimpaiIpc } = await import('./simpaiIpc')
  registerSimpaiIpc()
}

beforeEach(async () => {
  fake.config = JSON.stringify({ baseUrl: original, installDir: '/test/studio' })
  fake.spawn.mockReset()
  http.mockReset().mockImplementation(async () => { throw new Error('Offline') })
  vi.stubGlobal('fetch', http)
  await reboot()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('C-Think task routing', () => {
  it('keeps the original host after lost presence, another discovery and an app restart', async () => {
    http.mockResolvedValueOnce(json(catalog)).mockResolvedValueOnce(json({ ok: true }))
    await invoke('run', { ...id, prompt: 'private prompt', uploads: ['private image'] })
    expect(fake.config).not.toMatch(/private|oxlyc-node/)
    expect((await invoke('presence')).ok).toBe(false)
    http.mockImplementation(async url => String(url).startsWith(second) ? json(catalog) : json({}, 404))
    expect((await invoke('discover', { force: true })).baseUrl).toBe(second)
    expect(JSON.parse(fake.config)).toMatchObject({ baseUrl: second, installDir: '/test/studio' })
    http.mockClear()
    http.mockResolvedValueOnce(json({ state: 'running' }))
    expect((await invoke('poll')).state).toBe('running')
    await reboot()
    http.mockResolvedValueOnce(json({ state: 'running' })).mockResolvedValueOnce(json({ ok: true }))
    expect((await invoke('poll')).state).toBe('running')
    await invoke('control', { ...id, action: 'stop' })
    expect(http.mock.calls.map(([url]) => url)).toEqual(['poll-run', 'poll-run', 'control-run']
      .map(method => original + '/canvas-workbench/' + method))
  })

  it('can recover a legacy task by reading the saved local service; redirects and project URLs are not trusted', async () => {
    await expect(invoke('control')).rejects.toThrow('unknown run_id')
    http.mockResolvedValueOnce(json(JSON.stringify({ state: 'running' }))).mockResolvedValueOnce(json({ ok: true }))
    await invoke('poll', { ...id, baseUrl: 'http://example.invalid' })
    await invoke('control', { ...id, action: 'stop' })
    expect(http.mock.calls).toHaveLength(2)
    expect(http).toHaveBeenCalledWith(original + '/canvas-workbench/poll-run', expect.objectContaining({ redirect: 'error' }))
    expect(http).toHaveBeenCalledWith(original + '/canvas-workbench/control-run', expect.anything())
    fake.config = JSON.stringify({ baseUrl: 'http://example.invalid' })
    await reboot()
    await expect(invoke('poll')).rejects.toThrow(prefix)
    expect(http.mock.calls).toHaveLength(2)
  })

  it('never replays a possibly accepted submission and can poll its ID without a catalog', async () => {
    http.mockResolvedValueOnce(json(catalog)).mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'))
    await expect(invoke('run')).rejects.toThrow(prefix)
    await reboot()
    await expect(invoke('run')).rejects.toThrow('duplicate run_id')
    http.mockResolvedValueOnce(json({ state: 'finished' }))
    expect(await invoke('poll')).toEqual({ state: 'finished' })
    expect(http.mock.calls.map(([url]) => String(url).split('/').pop())).toEqual(['preset-catalog', 'run-node', 'poll-run'])
    expect(http.mock.calls[2][1]?.body).toEqual(JSON.stringify(id))
  })

  it('does not bind or control a different task returned by an older service', async () => {
    http.mockResolvedValueOnce(json({ state: 'running', run_id: 'other' }))
    await expect(invoke('poll')).rejects.toThrow('different run ID')
    await expect(invoke('control')).rejects.toThrow('unknown run_id')
    expect(http).toHaveBeenCalledTimes(1)
  })

  it('allows a read-only check after a truncated submission response', async () => {
    http.mockResolvedValueOnce(json(catalog)).mockResolvedValueOnce(new Response('{"ok":'))
      .mockResolvedValueOnce(json({ state: 'running', ...id }))
    await expect(invoke('run')).rejects.toThrow(/^\[CTHINK_UNREACHABLE\] (?!.*HTTP 200)/)
    expect((await invoke('poll')).state).toBe('running')
    expect(http).toHaveBeenCalledTimes(3)
  })

  it('does not infer an accepted task on a refused connection or explicit rejection', async () => {
    const failure = new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
    http.mockResolvedValueOnce(json(catalog)).mockRejectedValueOnce(failure)
    await expect(invoke('run')).rejects.not.toThrow(prefix)
    http.mockResolvedValueOnce(json(catalog)).mockResolvedValueOnce(json({ ok: false, error: 'missing model' }, 422))
    await expect(invoke('run', { run_id: 'another' })).rejects.toThrow('missing model')
    expect(http).toHaveBeenCalledTimes(4)
  })

  it('marks transient poll failures, without echoing transport details or treating missing tasks as retryable', async () => {
    http.mockRejectedValueOnce(new TypeError('private address')).mockResolvedValueOnce(json({ error: 'private path' }, 503))
      .mockResolvedValueOnce(new Response('gateway down', { status: 502 }))
      .mockResolvedValueOnce(json({ ok: false, error: 'task expired' }, 404))
      .mockResolvedValueOnce(json({ ok: false, details: 'bad id' }))
      .mockResolvedValueOnce(json({ state: 'failed', message: 'model error' }))
    for (let i = 0; i < 3; i++) {
      await expect(invoke('poll')).rejects.toThrow(/^\[CTHINK_UNREACHABLE\] (?!.*private)/)
    }
    await expect(invoke('poll')).rejects.toThrow(/^task expired$/)
    await expect(invoke('poll')).rejects.toThrow(/^bad id$/)
    expect(await invoke('poll')).toEqual({ state: 'failed', message: 'model error' })
    expect(http).toHaveBeenCalledTimes(6)
  })

  it('does not retry a failed stop or replace API errors with discovery failures', async () => {
    http.mockResolvedValueOnce(json({ state: 'running' })).mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(json(catalog)).mockResolvedValueOnce(json({ ok: false, error: 'invalid preset' }))
    await invoke('poll')
    await expect(invoke('control', { ...id, action: 'stop' })).rejects.toThrow()
    await expect(invoke('dry-run')).rejects.toThrow('invalid preset')
    expect(http).toHaveBeenCalledTimes(4)
  })

  it('rechecks a busy owned process instead of spawning a second launcher', async () => {
    vi.useFakeTimers()
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(), stderr: new EventEmitter(), killed: false, exitCode: null,
    })
    let ready = false
    fake.spawn.mockImplementation(() => { ready = true; return child })
    http.mockImplementation(async () => ready ? json(catalog) : json({}, 404))
    await invoke('launch')
    await vi.advanceTimersByTimeAsync(0)
    expect((await invoke('launch-status')).state).toBe('running')
    ready = false
    expect((await invoke('launch')).state).toBe('starting')
    expect(fake.spawn).toHaveBeenCalledTimes(1)
    child.emit('exit', 1)
    await vi.advanceTimersByTimeAsync(1500)
    expect(fake.spawn).toHaveBeenCalledTimes(1)
  })
})
