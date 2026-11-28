/* global AbortController, Response, ReadableStream, TextEncoder */
import { afterEach, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { requestMusicJson } = require('../resources/music-workbench/analysis-client')
const { buildAnalysisRequest } = require('../resources/music-workbench/analysis-request')
const credentials = { endpoint: 'http://127.0.0.1/test', apiKey: 'secret-fixture', nativeVendor: 'workbuddy-agent',
  nativeModel: 'chosen-model', nativeReasoningEffort: 'max', model: 'workbuddy-agent', protocol: 'openai-compatible' }
const encoder = new TextEncoder()
const event = value => `data: ${JSON.stringify(value)}\n\n`
const progress = value => `event: oxlyc-progress\ndata: ${JSON.stringify(value)}\n\n`
function fixture() {
  let controller
  const body = new ReadableStream({ start(value) { controller = value } })
  return { response: new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
    send: value => controller.enqueue(encoder.encode(value)), bytes: value => controller.enqueue(value), close: () => controller.close() }
}
afterEach(() => vi.useRealTimers())

it('opts only WorkBuddy into streamed waiting and preserves model/effort', () => {
  const body = JSON.parse(buildAnalysisRequest(credentials, 'task').body)
  expect(body).toMatchObject({ stream: true, oxlyc_wait_for_completion: true, oxlyc_model: 'chosen-model', reasoning_effort: 'max' })
  expect(JSON.parse(buildAnalysisRequest({ ...credentials, nativeVendor: 'codex-agent' }, 'task').body).stream).toBe(false)
})

it('waits beyond five minutes, distinguishes heartbeat from model progress and completes one original request', async () => {
  vi.useFakeTimers()
  const f = fixture(), trace = [], onProgress = vi.fn(), fetcher = vi.fn(async () => f.response)
  const running = requestMusicJson({ credentials: { ...credentials, onProgress }, prompt: 'private task', stage: '研究', trace, fetcher })
  await vi.advanceTimersByTimeAsync(0)
  f.send(progress({ requestId: 'request-1', phase: 'reasoning', firstProgressMs: 1000, modelIdleMs: 0 }))
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(305000)
  f.send(progress({ requestId: 'request-1', phase: 'reasoning', firstProgressMs: 1000, modelIdleMs: 304000 }))
  await vi.advanceTimersByTimeAsync(1000)
  expect(onProgress.mock.calls.at(-1)[0].message).toContain('模型已 304 秒暂无新进展')
  f.send(event({ choices: [{ delta: { reasoning_content: 'private reasoning' } }] }))
  // Split a multi-byte UTF-8 answer across transport chunks.
  const bytes = encoder.encode(event({ choices: [{ delta: { content: '{"intent":"英雄登场"}' } }] }))
  const cut = bytes.findIndex(value => value > 127) + 1
  f.bytes(bytes.slice(0, cut)); f.bytes(bytes.slice(cut))
  f.send(event({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n')
  expect(await running).toEqual({ intent: '英雄登场' })
  expect(fetcher).toHaveBeenCalledOnce()
  expect(trace[0]).toMatchObject({ requestId: 'request-1', status: 'received', firstProgressMs: 1000, elapsedMs: 306000 })
  expect(trace.at(-1).hasReasoning).toBe(true)
  expect(JSON.stringify(trace)).not.toMatch(/private task|private reasoning|secret-fixture/)
  expect(vi.getTimerCount()).toBe(0)
})

it('rejects incomplete streamed answers without a schema retry or silently using partial content', async () => {
  const f = fixture(), fetcher = vi.fn(async () => f.response)
  const running = requestMusicJson({ credentials, prompt: 'task', stage: '研究', fetcher })
  f.send(event({ choices: [{ delta: { content: '{"looks":"complete"}' } }] })); f.close()
  await expect(running).rejects.toMatchObject({ diagnostic: { kind: 'stream-interrupted' } })
  expect(fetcher).toHaveBeenCalledOnce()
})

it.each([
  ['WorkBuddy 无法连接模型服务，请检查网络或代理后重试。', 'upstream-network'],
  ['ACP 会话提前退出（1）', 'process-exit'],
  ['服务端请求超时', 'upstream-timeout'],
  ['CLI 尚未登录', 'authentication'],
])('retains an explicit provider failure: %s', async (message, kind) => {
  const f = fixture(), fetcher = vi.fn(async () => f.response)
  const running = requestMusicJson({ credentials, prompt: 'task', stage: '研究', fetcher })
  f.send(event({ error: { message } }))
  await expect(running).rejects.toMatchObject({ message: `研究失败：${message}`, diagnostic: { kind } })
  expect(fetcher).toHaveBeenCalledOnce()
})

it('classifies user cancellation separately from network errors and never retries it', async () => {
  const controller = new AbortController(), fetcher = vi.fn(async () => { controller.abort(); controller.signal.throwIfAborted() })
  await expect(requestMusicJson({ credentials, prompt: 'task', stage: '研究', fetcher, signal: controller.signal }))
    .rejects.toMatchObject({ diagnostic: { kind: 'cancelled' } })
  expect(fetcher).toHaveBeenCalledOnce()
})
