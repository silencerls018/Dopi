import { afterEach, describe, expect, it, vi } from 'vitest'
import { CanvasImageDecodePool } from './canvasImageDecodePool'

class WorkerStub {
  static all: WorkerStub[] = []
  onmessage?: (event: { data: unknown }) => void
  onerror?: () => void
  sent: Array<{ kind: string; id: number; url?: string }> = []
  terminate = vi.fn()
  constructor() { WorkerStub.all.push(this) }
  postMessage(message: { kind: string; id: number; url?: string }) { this.sent.push(message) }
  complete() {
    const task = this.sent.findLast((message) => message.kind === 'decode')!
    const bitmap = { width: 64, height: 32, close: vi.fn() }
    this.onmessage?.({ data: { id: task.id, bitmap, naturalWidth: 1024, naturalHeight: 512 } })
    return bitmap
  }
}
const pools: CanvasImageDecodePool[] = []
afterEach(() => { pools.splice(0).forEach((pool) => pool.dispose()); vi.useRealTimers(); vi.unstubAllGlobals(); WorkerStub.all = [] })
function setup(options?: ConstructorParameters<typeof CanvasImageDecodePool>[0]) {
  vi.useFakeTimers()
  vi.stubGlobal('Worker', WorkerStub)
  vi.stubGlobal('navigator', { hardwareConcurrency: 3 })
  const pool = new CanvasImageDecodePool(options)
  pools.push(pool)
  return pool
}
describe('canvas worker scheduling and lifetime', () => {
  it('keeps concurrency bounded and prioritizes visible images over queued nearby images', async () => {
    const pool = setup(), signal = new AbortController().signal
    const promises = [pool.decode('a', 64, 'same-origin', 100, signal), pool.decode('b', 64, 'same-origin', 100, signal), pool.decode('near', 64, 'same-origin', 100, signal), pool.decode('visible', 64, 'same-origin', 0, signal)]
    expect(pool.stats()).toEqual({ busy: 2, queued: 2, workers: 2 })
    WorkerStub.all[0].complete()
    expect(WorkerStub.all[0].sent.at(-1)?.url).toBe('visible')
    WorkerStub.all[1].complete()
    expect(WorkerStub.all[1].sent.at(-1)?.url).toBe('near')
    WorkerStub.all[0].complete(); WorkerStub.all[1].complete()
    await Promise.all(promises)
    expect(pool.stats().busy).toBe(0)
  })
  it('cancels pending work and closes a late bitmap instead of delivering a released image', async () => {
    const pool = setup(), controller = new AbortController()
    const pending = pool.decode('cancelled', 64, 'same-origin', 0, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort(); await rejected
    expect(WorkerStub.all[0].sent.at(-1)?.kind).toBe('cancel')
    const bitmap = WorkerStub.all[0].complete()
    expect(bitmap.close).toHaveBeenCalledOnce()
    expect(pool.stats().busy).toBe(0)
  })
  it('releases a failed worker and allows subsequent images to decode', async () => {
    const pool = setup(), signal = new AbortController().signal
    const pending = pool.decode('failed', 64, 'same-origin', 0, signal)
    const rejected = expect(pending).rejects.toThrow('Image worker unavailable')
    WorkerStub.all[0].onerror?.(); await rejected
    expect(WorkerStub.all[0].terminate).toHaveBeenCalledOnce()
    const next = pool.decode('next', 64, 'same-origin', 0, signal)
    WorkerStub.all[1].complete(); await next
  })
  it('runs one decode at a time in the low-memory configuration', async () => {
    const pool = setup({ concurrency: 1 }), signal = new AbortController().signal
    const first = pool.decode('first', 64, 'same-origin', 0, signal)
    const second = pool.decode('second', 64, 'same-origin', 0, signal)
    expect(pool.stats()).toEqual({ busy: 1, queued: 1, workers: 1 })
    WorkerStub.all[0].complete()
    expect(WorkerStub.all).toHaveLength(1)
    expect(WorkerStub.all[0].sent.at(-1)?.url).toBe('second')
    WorkerStub.all[0].complete()
    await Promise.all([first, second])
  })
  it('waits for in-flight work when lowering concurrency and shrinks excess idle workers', async () => {
    const pool = setup(), signal = new AbortController().signal
    const first = pool.decode('first', 64, 'same-origin', 0, signal)
    const second = pool.decode('second', 64, 'same-origin', 0, signal)
    const third = pool.decode('third', 64, 'same-origin', 0, signal)
    pool.configure({ concurrency: 1 })
    WorkerStub.all[0].complete()
    expect(pool.stats()).toEqual({ busy: 1, queued: 1, workers: 1 })
    expect(WorkerStub.all[0].terminate).toHaveBeenCalledOnce()
    WorkerStub.all[1].complete()
    expect(WorkerStub.all[1].sent.at(-1)?.url).toBe('third')
    WorkerStub.all[1].complete()
    await Promise.all([first, second, third])
  })
  it('retires only idle workers and recreates them for the next project', async () => {
    const pool = setup(), signal = new AbortController().signal
    const first = pool.decode('first', 64, 'same-origin', 0, signal)
    const second = pool.decode('still-running', 64, 'same-origin', 0, signal)
    WorkerStub.all[0].complete(); await first
    vi.advanceTimersByTime(30_000)
    expect(WorkerStub.all[0].terminate).toHaveBeenCalledOnce()
    expect(WorkerStub.all[1].terminate).not.toHaveBeenCalled()
    expect(pool.stats()).toEqual({ busy: 1, queued: 0, workers: 1 })
    WorkerStub.all[1].complete(); await second
    vi.advanceTimersByTime(30_000)
    expect(pool.stats().workers).toBe(0)
    const next = pool.decode('new-project', 64, 'same-origin', 0, signal)
    WorkerStub.all[2].complete(); await next
  })
  it('cancels both running and queued work on project release and closes late results', async () => {
    const pool = setup({ concurrency: 1 }), signal = new AbortController().signal
    const first = pool.decode('running', 64, 'same-origin', 0, signal)
    const second = pool.decode('queued', 64, 'same-origin', 0, signal)
    const results = Promise.all([first, second].map((pending) => pending.catch((error: Error) => error.name)))
    pool.dispose()
    expect(await results).toEqual(['AbortError', 'AbortError'])
    expect(pool.stats()).toEqual({ busy: 0, queued: 0, workers: 0 })
    const late = WorkerStub.all[0].complete()
    expect(late.close).toHaveBeenCalledOnce()
    const next = pool.decode('reopened', 64, 'same-origin', 0, signal)
    WorkerStub.all[1].complete(); await next
  })
})
