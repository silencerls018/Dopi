import { afterEach, expect, it, vi } from 'vitest'
import { streamTextTask, type StreamTextTaskInput } from './streamTextTask'

const input: StreamTextTaskInput = {
  vendor: { key: 'fixture', name: 'fixture', enabled: true, baseUrlHint: 'https://fixture.invalid/v1' },
  model: { modelKey: 'deepseek-flash', vendorKey: 'fixture', kind: 'text', enabled: true, labelZh: 'fixture' },
  apiKey: 'fixture', prompt: '写一段服装提示词',
}

function modelStream() {
  vi.useFakeTimers()
  let stream: ReadableStreamDefaultController<Uint8Array>
  const fetch = vi.fn(async (_url: unknown, init: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller
        init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason), { once: true })
      },
    })
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
  })
  vi.stubGlobal('fetch', fetch)
  return {
    fetch,
    chunk(delta: object, finish_reason: string | null = null) {
      const payload = { choices: [{ index: 0, delta, finish_reason }] }
      stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(payload) + '\n\n'))
    },
    finish() { stream.close() },
  }
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('waits for skill processing and counts streamed reasoning as activity without returning it in the prompt', async () => {
  const server = modelStream()
  const onDelta = vi.fn()
  const task = streamTextTask(input, { skillWriting: true, onDelta })
  await vi.advanceTimersByTimeAsync(45_000)
  expect(server.fetch).toHaveBeenCalledTimes(1)
  server.chunk({ reasoning_content: 'processing' })
  await vi.advanceTimersByTimeAsync(95_000)
  expect(onDelta).not.toHaveBeenCalled()
  server.chunk({ content: '深色外套' })
  server.chunk({}, 'stop')
  server.finish()
  expect((await task).text).toBe('深色外套')
  expect(onDelta.mock.calls).toEqual([['深色外套']])
})

it.each([[false, 30_000], [true, 120_000]] as const)('bounds a silent connection with skillWriting=%s', async (skillWriting, limit) => {
  const server = modelStream()
  const check = expect(streamTextTask(input, { skillWriting })).rejects.toThrow(limit / 1000 + ' 秒内未收到模型输出')
  await vi.advanceTimersByTimeAsync(limit)
  await check
  expect(server.fetch).toHaveBeenCalledTimes(1)
})

it('applies the overall timeout even after reasoning starts', async () => {
  const server = modelStream()
  const check = expect(streamTextTask(input, { skillWriting: true })).rejects.toThrow('整体超过 300s')
  await vi.advanceTimersByTimeAsync(100)
  server.chunk({ reasoning_content: 'processing' })
  await vi.advanceTimersByTimeAsync(300_000)
  await check
})
