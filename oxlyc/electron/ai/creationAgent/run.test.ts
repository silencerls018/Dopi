import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import type { CreationAgentRequest, CreationCanvasSnapshot } from '../../shared/creationAgent'
import { runCreationAgent } from './run'

const catalog = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock('../../catalog/executableModel', () => ({ findExecutableModelForTask: catalog.lookup }))

const request: CreationAgentRequest = {
  projectId: 'p', canvasId: 'film', requestId: 'turn', vendorKey: 'direct', modelKey: 'text', message: '换个例子讲讲惯性',
}
const snapshot: CreationCanvasSnapshot = {
  canvasId: 'film', canvasName: '剪辑室', nodeCount: 2, edgeCount: 0, selectedNodeIds: ['n:1'],
  nodes: [
    { id: 'n:1', kind: 'text', title: '列车', shotIndex: 2, prompt: '列车在雨中驶向远方' },
    { id: 'n:2', kind: 'text', title: '雪山', prompt: '不应附带的未选中内容' },
  ],
}
let server: Server | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  catalog.lookup.mockReset()
  if (!server?.listening) return
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await closed
})

type Reply = (response: ServerResponse) => void
const sse = (deltas: object[], reason: string | null = 'stop'): Reply => response => {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const send = (delta: object, finish_reason: string | null) => {
    response.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n')
  }
  send({ reasoning_content: '隐藏的思考' }, null)
  for (const delta of deltas) send(delta, null)
  if (reason) send({}, reason)
  response.end(reason ? 'data: [DONE]\n\n' : '')
}
const call = (name: string, args: unknown, reason = 'tool_calls') => {
  const json = JSON.stringify(args)
  return sse([
    { tool_calls: [{ index: 0, id: 'tool_1', type: 'function', function: { name, arguments: json.slice(0, 3) } }] },
    { tool_calls: [{ index: 0, function: { arguments: json.slice(3) } }] },
  ], reason)
}

// Localhost, the project's real Vercel SDK provider, and a single mock for catalog credentials.
async function endpoint(replies: Reply[], authType: 'none' | 'bearer' = 'none') {
  const captures: { url?: string; body: string; auth?: string }[] = []
  server = createServer(async (incoming, outgoing) => {
    let body = ''
    incoming.setEncoding('utf8')
    for await (const chunk of incoming) body += chunk
    captures.push({ url: incoming.url, auth: incoming.headers.authorization, body })
    const reply = replies.shift()
    if (!reply) outgoing.writeHead(400).end('unexpected model request')
    else reply(outgoing)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing loopback port')
  catalog.lookup.mockReturnValue({
    vendor: { key: 'direct', baseUrlHint: 'http://127.0.0.1:' + address.port + '/v1', authType, enabled: true },
    model: { vendorKey: 'direct', modelKey: 'text', modelAlias: 'deepseek-v4-flash', kind: 'text', enabled: true },
    apiKey: authType === 'none' ? '' : 'fake-test-key',
  })
  return captures
}
const controller = () => new AbortController().signal

it.each(['none', 'bearer'] as const)('streams a multi-turn %s chat without tools or hidden context', async auth => {
  const captures = await endpoint([sse([{ content: '突然刹车，' }, { content: '身体仍会前倾。' }])], auth)
  const history = [{ role: 'user' as const, content: '讲讲惯性' }, { role: 'assistant' as const, content: '例如汽车。' }]
  const onDelta = vi.fn(), queryCanvas = vi.fn(), readScene = vi.fn()
  const result = await runCreationAgent({ ...request, history }, { onDelta, queryCanvas, readScene }, controller())
  expect(result).toEqual({ text: '突然刹车，身体仍会前倾。' })
  expect(onDelta.mock.calls.flat().join('')).toBe(result.text)
  expect(queryCanvas).not.toHaveBeenCalled()
  expect(readScene).not.toHaveBeenCalled()
  expect(catalog.lookup).toHaveBeenCalledWith('direct', 'text', 'text')
  expect(captures).toHaveLength(1)
  expect(captures[0].url).toBe('/v1/chat/completions')
  expect(captures[0].auth).toBe(auth === 'none' ? 'Bearer no-key-required' : 'Bearer fake-test-key')
  const body = JSON.parse(captures[0].body)
  expect(body).toMatchObject({ model: 'deepseek-v4-flash', stream: true, thinking: { type: 'disabled' } })
  expect(body.messages).toEqual([expect.objectContaining({ role: 'system' }), ...history, { role: 'user', content: request.message }])
  expect(body.tools).toBeUndefined()
})

it('reads specific node details only after a summary, then returns one preview without replaying reasoning', async () => {
  const actions = [
    { type: 'update', nodeId: 'n:1', prompt: '列车停下。' },
    { type: 'create', kind: 'image', ref: 'station', title: '站台', prompt: '深夜无人的站台' },
    { type: 'connect', source: 'n:1', target: 'station' },
  ]
  const captures = await endpoint([
    call('read_canvas', { kind: 'summary' }),
    call('read_canvas', { kind: 'nodes', nodeIds: ['n:1'] }),
    call('propose_canvas', { actions }),
  ])
  const queryCanvas = vi.fn(async () => snapshot), onActivity = vi.fn()
  const result = await runCreationAgent({ ...request, message: '调整画布里列车的结尾并连到车站' }, { queryCanvas, onActivity }, controller())
  expect(result.proposal).toEqual({ canvasId: 'film', actions })
  expect(onActivity.mock.calls.flat()).toEqual(['reading', 'reading', 'proposing'])
  expect(queryCanvas).toHaveBeenCalledTimes(2)
  expect(captures).toHaveLength(3)
  expect(captures[0].body).not.toContain('剪辑室')
  expect(captures[1].body).toContain('列车')
  expect(captures[1].body).toContain('shotIndex')
  expect(captures[1].body).not.toContain('驶向远方')
  expect(captures[2].body).toContain('驶向远方')
  expect(captures[2].body).not.toMatch(/未选中内容|隐藏的思考|reasoning_content|tool_calls/u)
})

it('allows only the requested scene and does not persist it into the next chat', async () => {
  const captures = await endpoint([
    call('read_scene', { code: '1-1' }), sse([{ content: '朝阳升起。' }]), sse([{ content: '你好' }]),
  ])
  const readScene = vi.fn(async () => ({ label: '1-1', text: '黄昏的街道' }))
  await runCreationAgent({ ...request, message: '写 1-1 的提示词' }, { readScene }, controller())
  await runCreationAgent(request, { readScene }, controller())
  expect(readScene).toHaveBeenCalledExactlyOnceWith('1-1')
  expect(captures[0].body).not.toContain('黄昏的街道')
  expect(captures[1].body).toContain('黄昏的街道')
  expect(captures[2].body).not.toMatch(/黄昏的街道|read_scene/u)
})

it('does not expose a scene tool when a source has already been selected', async () => {
  const captures = await endpoint([sse([{ content: '好' }])])
  const reference = { label: '选文', text: '车站的长椅' }
  await runCreationAgent({ ...request, message: '给我写 1-1 的提示词', reference }, { readScene: vi.fn() }, controller())
  expect(captures[0].body).toContain('车站的长椅')
  expect(captures[0].body).not.toContain('read_scene')
})

it.each([
  ['给 1-1 写提示词，放到画布上', '1-1'],
  ['把这场戏放到画布上', '本场'],
])('allows one explicitly named scene to inform a canvas preview for %s', async (message, code) => {
  const actions = [{ type: 'create', kind: 'image', ref: 'preview', title: '背影', prompt: '街道上独行的背影' }]
  const captures = await endpoint([call('propose_canvas', { actions })])
  const readScene = vi.fn(async () => ({ label: '1-1', text: '男人独自走在长街上' }))
  const queryCanvas = vi.fn()
  const result = await runCreationAgent({ ...request, message }, { readScene, queryCanvas }, controller())
  expect(readScene).toHaveBeenCalledExactlyOnceWith(code)
  expect(queryCanvas).not.toHaveBeenCalled()
  expect(result.proposal).toEqual({ canvasId: 'film', actions })
  expect(captures).toHaveLength(1)
  expect(JSON.parse(captures[0].body).tools).toHaveLength(2)
  expect(captures[0].body).toContain('男人独自走在长街上')
  expect(captures[0].body).not.toContain('"name":"read_scene"')
})

it('rejects a different scene after reading exactly the one the user named', async () => {
  const captures = await endpoint([call('read_scene', { code: '1-2' })])
  const readScene = vi.fn(async () => ({ label: '1-1', text: '列车启动。' }))
  await expect(runCreationAgent({ ...request, message: '把剧本 1-1 做成画布上的图片节点' },
    { readScene, queryCanvas: vi.fn() }, controller())).rejects.toThrow()
  expect(readScene).toHaveBeenCalledExactlyOnceWith('1-1')
  expect(captures).toHaveLength(1)
})

it('does not ask the model for a script-based proposal if script access is off or the scene is missing', async () => {
  const captures = await endpoint([])
  const turn = { ...request, message: '把剧本 1-1 做成画布上的图片节点' }
  await expect(runCreationAgent(turn, { queryCanvas: vi.fn() }, controller())).rejects.toThrow(/引用/u)
  const readScene = vi.fn(async () => { throw new Error('未找到场次') })
  await expect(runCreationAgent(turn, { queryCanvas: vi.fn(), readScene }, controller())).rejects.toThrow(/未找到场次/u)
  expect(captures).toHaveLength(0)
})

it('stops if the canvas changes during a read', async () => {
  const captures = await endpoint([call('read_canvas', { kind: 'summary' })])
  const queryCanvas = vi.fn(async () => ({ ...snapshot, canvasId: 'other' }))
  await expect(runCreationAgent({ ...request, message: '读取画布' }, { queryCanvas }, controller())).rejects.toThrow(/画布已切换/u)
  expect(captures).toHaveLength(1)
})

it('limits implicit node details to the current selection and labels truncated text', async () => {
  const captures = await endpoint([call('read_canvas', { kind: 'nodes' }), sse([{ content: '场景一' }])])
  const nodes = snapshot.nodes?.map(node => node.id === 'n:1' ? { ...node, prompt: '云'.repeat(12001) } : node)
  const queryCanvas = vi.fn(async () => ({ ...snapshot, nodes }))
  await runCreationAgent({ ...request, message: '看画布选中的内容' }, { queryCanvas }, controller())
  expect(captures[1].body).toContain('云'.repeat(12000))
  expect(captures[1].body).not.toContain('云'.repeat(12001))
  expect(captures[1].body).not.toContain('未选中内容')
  expect(JSON.parse(captures[1].body).messages.at(-1).content).toContain('"truncated":true')
})

it('retries only a tool-rejecting endpoint as a text-only conversation', async () => {
  const captures = await endpoint([res => {
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'tools not supported by this model' } }))
  }, sse([{ content: '我可以先给你文字方案。' }])])
  const queryCanvas = vi.fn()
  const result = await runCreationAgent({ ...request, message: '调整画布中的节点' }, { queryCanvas }, controller())
  expect(result).toEqual({ text: '我可以先给你文字方案。' })
  expect(captures).toHaveLength(2)
  expect(JSON.parse(captures[0].body).tools).toHaveLength(2)
  expect(JSON.parse(captures[1].body).tools).toBeUndefined()
  expect(queryCanvas).not.toHaveBeenCalled()
})

it.each([
  ['delete', { type: 'delete', nodeId: 'n:1' }],
  ['unread node', { type: 'focus', nodeId: 'n:1' }],
  ['generation', { type: 'create', kind: 'image', title: '图', prompt: '月亮', generate: true }],
])('rejects %s without invisible repair calls', async (_reason, action) => {
  const captures = await endpoint([call('propose_canvas', { actions: [action] })])
  await expect(runCreationAgent({ ...request, message: '调整画布' }, { queryCanvas: vi.fn() }, controller())).rejects.toThrow()
  expect(captures).toHaveLength(1)
})

it.each(['length', 'content_filter', null])('rejects partial outputs (%s)', async reason => {
  await endpoint([sse([{ content: '片段' }], reason)])
  await expect(runCreationAgent(request, {}, controller())).rejects.toThrow(/完整|长度/u)
})

it('aborts the actual in-flight stream', async () => {
  const abort = new AbortController()
  const captures = await endpoint([res => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write('data: {"choices":[{"index":0,"delta":{"content":"开头"},"finish_reason":null}]}\n\n')
  }])
  await expect(runCreationAgent(request, { onDelta: () => abort.abort() }, abort.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(captures).toHaveLength(1)
})

it('rejects native and malformed requests before any model lookup', async () => {
  await expect(runCreationAgent({ ...request, vendorKey: 'codex-agent' }, {}, controller())).rejects.toThrow(/文本 API/u)
  await expect(runCreationAgent({ ...request, message: 'a'.repeat(32001) }, {}, controller())).rejects.toThrow(/32000/u)
  expect(catalog.lookup).not.toHaveBeenCalled()
})
