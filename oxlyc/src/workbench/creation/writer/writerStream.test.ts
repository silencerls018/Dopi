import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { runTextTaskStream } from '../../../../electron/textTaskRunner'
import type { Vendor, Model } from '../../../../electron/catalog/types'
import { runWriterTask } from './writerTask'

const catalog = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock('../../../../electron/runtime', () => ({
  billingKindForTaskKind: () => 'text',
  findExecutableModelForTask: catalog.lookup,
}))

const model: Model = { vendorKey: 'local-writer', modelKey: 'writer-id', modelAlias: 'writer-engine',
  labelZh: 'Test', enabled: true, kind: 'text' }
const sample = '林夏：天亮了。'
let server: Server | undefined

afterEach(async () => {
  vi.unstubAllGlobals()
  if (!server?.listening) return
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await closed
})

// Actual SDK and network stream on loopback. Replace only the desktop transport and catalog lookup.
async function localWriter(authType: 'none' | 'bearer', finish: 'length' | 'stop' | 'content_filter' | null) {
  const captures: { url?: string; body: string; authorization?: string }[] = []
  server = createServer(async (request, response) => {
    let body = ''
    request.setEncoding('utf8')
    for await (const chunk of request) body += chunk
    captures.push({ url: request.url, body, authorization: request.headers.authorization })
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (delta: object, finish_reason: string | null = null) => {
      response.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n')
    }
    send({ reasoning_content: 'not script text' })
    send({ content: '林夏：' })
    send({ content: '天亮了。' })
    if (finish) send({}, finish)
    response.end(finish ? 'data: [DONE]\n\n' : '')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test port')
  const vendor: Vendor = { key: 'local-writer', name: 'Writer', baseUrlHint: 'http://127.0.0.1:' + address.port + '/v1', enabled: true, authType }
  catalog.lookup.mockReset().mockReturnValue({ vendor, model, apiKey: authType === 'none' ? '' : 'fixture-key' })
  let payload: unknown
  const onDelta = vi.fn()
  vi.stubGlobal('window', { oxlycDesktop: { tasks: {
    runTextStream: async (request: unknown) => {
      payload = request
      return { streamId: 'abc' }
    },
    onTextEvent: (_id: string, receive: (data: unknown) => void) => {
      void runTextTaskStream(payload,
        { onDelta: delta => receive({ type: 'delta', delta }) }).then(
        result => receive({ type: 'done', result }),
        cause => receive({ type: 'error', message: cause.message }))
      return () => {}
    },
  } } })
  const result = runWriterTask({ projectId: 'film', model: { vendorKey: model.vendorKey, modelKey: model.modelKey,
    available: true, label: 'Writer' }, original: '林夏：天亮啦。', mode: 'dialogue', note: '', signal: new AbortController().signal, onDelta })
  return { result, captures, onDelta }
}

it.each(['none', 'bearer'] as const)('streams writer text through a local %s API without exposing reasoning', async authType => {
  const { result, captures, onDelta } = await localWriter(authType, 'stop')
  await expect(result).resolves.toBe(sample)
  expect(onDelta.mock.calls.flat().join('')).toBe(sample)
  expect(captures).toHaveLength(1)
  expect(catalog.lookup).toHaveBeenCalledWith('local-writer', 'writer-id', 'text')
  expect(captures[0].url).toBe('/v1/chat/completions')
  expect(JSON.parse(captures[0].body)).toMatchObject({ model: 'writer-engine', stream: true,
    messages: [{ role: 'user', content: expect.stringContaining('林夏：天亮啦。') }] })
  expect(captures[0].authorization).toBe(authType === 'none' ? 'Bearer no-key-required' : 'Bearer fixture-key')
})
it('does not return partial text after a model reaches its output budget', async () => {
  const { result } = await localWriter('bearer', 'length')
  await expect(result).rejects.toThrow(/长度上限/u)
})

it.each(['content_filter', null] as const)('rejects partial script responses with finish reason %s', async finish => {
  const { result, onDelta } = await localWriter('none', finish)
  await expect(result).rejects.toThrow(/完整/u)
  expect(onDelta).toHaveBeenCalled()
})

it('does not alter existing text tasks that accepted a provider without a finish reason', async () => {
  const { result } = await localWriter('none', null)
  await expect(result).rejects.toThrow(/完整/u)
  const legacy = await runTextTaskStream({ vendor: model.vendorKey, request: { kind: 'chat', prompt: 'test',
    extras: { modelKey: model.modelKey } } })
  expect(legacy).toMatchObject({ status: 'succeeded', raw: { choices: [{ message: { content: sample } }] } })
})
