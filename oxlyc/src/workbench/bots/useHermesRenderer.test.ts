import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { PortableRuntimeStatus } from '../../../electron/shared/portableRuntime'
import { useHermesRenderer } from './useHermesRenderer'

type TestBridge = {
  bots: { rendererUrl: Mock }
  agentRuntime: { portable: { status: Mock; onStatus: Mock; setSource: Mock; prepare: Mock; repair: Mock } }
}

const state = vi.hoisted(() => ({
  slots: [] as unknown[], cursor: 0,
  effects: [] as Array<() => void | (() => void)>,
  dependencies: undefined as unknown[] | undefined,
  cleanup: undefined as void | (() => void),
  bridge: undefined as unknown as TestBridge,
}))

// A deterministic hook harness exercises async bridge calls and progress races
// without a browser or a real Agent process.
vi.mock('react', () => ({
  useState(initial: unknown) {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = typeof initial === 'function' ? initial() : initial
    return [state.slots[index], (value: unknown) => {
      state.slots[index] = typeof value === 'function' ? value(state.slots[index]) : value
    }]
  },
  useEffect(effect: () => void | (() => void), dependencies: unknown[]) {
    if (!state.dependencies || dependencies.some((value, index) => value !== state.dependencies![index])) {
      state.dependencies = dependencies
      state.effects.push(effect)
    }
  },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => state.bridge }))

function TestRuntime() {
  state.cursor = 0
  const result = useHermesRenderer()
  for (const effect of state.effects.splice(0)) { state.cleanup?.(); state.cleanup = effect() }
  return result
}
async function settle() { for (let index = 0; index < 6; index++) await Promise.resolve(); return TestRuntime() }
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

let emit!: (value: PortableRuntimeStatus) => void
beforeEach(() => {
  state.cleanup?.(); state.cleanup = undefined; state.dependencies = undefined
  state.slots = []; state.cursor = 0; state.effects = []
  const snapshot: PortableRuntimeStatus = { enabled: true, phase: 'missing', source: 'github' }
  state.bridge = {
    bots: { rendererUrl: vi.fn().mockRejectedValue(Error('RUNTIME_DOWNLOAD_REQUIRED')) },
    agentRuntime: { portable: {
      status: vi.fn().mockResolvedValue(snapshot),
      onStatus: vi.fn((listener: typeof emit) => { emit = listener; return vi.fn() }),
      setSource: vi.fn(async (source: 'github' | 'cnb') => ({ ...snapshot, source })),
      prepare: vi.fn(), repair: vi.fn(),
    } },
  }
})

describe('Hermes preparation source selection', () => {
  it('preserves a persisted CNB selection when the renderer later reports a required download', async () => {
    const request = deferred<string>()
    state.bridge.bots.rendererUrl.mockReturnValue(request.promise)
    state.bridge.agentRuntime.portable.status.mockResolvedValue({ enabled: true, phase: 'missing', source: 'cnb' })
    TestRuntime(); await settle()
    request.reject(Error('RUNTIME_DOWNLOAD_REQUIRED'))
    const runtime = await settle()
    expect(runtime.status).toMatchObject({ phase: 'missing', source: 'cnb' })
  })

  it('changes only the preference, waits for acknowledgement, and does not prepare or reload', async () => {
    TestRuntime(); let runtime = await settle()
    const request = deferred<PortableRuntimeStatus>()
    state.bridge.agentRuntime.portable.setSource.mockReturnValue(request.promise)
    const pending = runtime.changeSource('cnb')
    runtime = TestRuntime()
    expect(runtime.busy).toBe(true)
    expect(runtime.status?.source).toBe('github')
    request.resolve({ enabled: true, phase: 'missing', source: 'cnb' })
    await pending; runtime = await settle()
    expect(runtime.status?.source).toBe('cnb')
    expect(runtime.busy).toBe(false)
    expect(state.bridge.agentRuntime.portable.setSource).toHaveBeenCalledExactlyOnceWith('cnb')
    expect(state.bridge.agentRuntime.portable.prepare).not.toHaveBeenCalled()
    expect(state.bridge.agentRuntime.portable.repair).not.toHaveBeenCalled()
    expect(state.bridge.bots.rendererUrl).toHaveBeenCalledTimes(1)
  })

  it('does not let an old renderer failure unlock a download already in progress', async () => {
    const request = deferred<string>()
    state.bridge.bots.rendererUrl.mockReturnValue(request.promise)
    TestRuntime(); await settle()
    emit({ enabled: true, phase: 'downloading', source: 'cnb', bytes: 10, total: 100 })
    request.reject(Error('RUNTIME_DOWNLOAD_REQUIRED'))
    const runtime = await settle()
    expect(runtime.status).toMatchObject({ phase: 'downloading', source: 'cnb', bytes: 10 })
    expect(runtime.busy).toBe(true)
    await runtime.changeSource('github')
    expect(state.bridge.agentRuntime.portable.setSource).not.toHaveBeenCalled()
  })

  it('keeps the previous source on failure and exposes the actionable failure', async () => {
    TestRuntime(); await settle()
    emit({ enabled: true, phase: 'error', source: 'github', message: 'Old download error', details: 'OLD_DOWNLOAD' })
    const runtime = TestRuntime()
    state.bridge.agentRuntime.portable.setSource.mockRejectedValue(Error('PREFERENCE_WRITE_FAILED'))
    await runtime.changeSource('cnb')
    const failed = await settle()
    expect(failed.status?.source).toBe('github')
    expect(failed.error).toBe('portableRuntime.sourceFailed')
    expect(failed.details).toContain('PREFERENCE_WRITE_FAILED')
    expect(failed.busy).toBe(false)
  })

  it.each(['checking', 'downloading', 'verifying', 'starting'] as const)('rejects source changes and new downloads while %s', async phase => {
    TestRuntime(); await settle()
    emit({ enabled: true, phase, source: 'github' })
    const runtime = TestRuntime()
    await runtime.changeSource('cnb'); await runtime.download()
    expect(runtime.busy).toBe(true)
    expect(state.bridge.agentRuntime.portable.setSource).not.toHaveBeenCalled()
    expect(state.bridge.agentRuntime.portable.prepare).not.toHaveBeenCalled()
  })
})
