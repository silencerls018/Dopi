import { once } from 'node:events'
import { randomInt } from 'node:crypto'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import { runDirectCanvas, type DirectCanvasInput } from './run'
import type { CanvasMcpClient } from '../nativeCanvas/mcpClient'

const catalog = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock('../../catalog/catalogStore', () => ({
  readCatalog: catalog.lookup, normalizeProviderKind: (kind?: string) => kind || 'openai-compatible', extractVendorExtraHeaders: () => undefined,
}))
vi.mock('../../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => false }))
vi.mock('../../catalog/secrets', () => ({ decryptApiKeyRecord: (record?: { apiKey: string }) => record?.apiKey ?? '' }))

type Reply = (response: ServerResponse) => void
function reply(deltas: unknown[], finish: string | null = 'stop'): Reply {
  return response => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (delta: unknown, finish_reason: string | null) => {
      response.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n')
    }
    send({ reasoning_content: '隐藏的思考' }, null)
    for (const delta of deltas) send(delta, null)
    if (finish) send({}, finish)
    response.end(finish ? 'data: [DONE]\n\n' : '')
  }
}
const directory = 'oxlyc_canvas_directory'
const run = 'oxlyc_canvas_run'
const args = (name: string, params: object = {}) => ({ name, arguments: params })
function tools(inputs: object[], finish: string | null = 'tool_calls', name = run) {
  return reply(inputs.flatMap((input, index) => {
    const json = JSON.stringify(input)
    return [
      { tool_calls: [{ index, id: 'tool_' + index, type: 'function', function: { name, arguments: json.slice(0, 3) } }] },
      { tool_calls: [{ index, function: { arguments: json.slice(3) } }] },
    ]
  }), finish)
}
const result = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })
let server: Server
afterEach(async () => {
  vi.restoreAllMocks()
  catalog.lookup.mockReset()
  if (!server?.listening) return
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await closed
})

async function endpoint(replies: Reply[], vision = true) {
  const bodies: string[] = []
  const paths: string[] = []
  server = createServer(async (incoming, outgoing) => {
    paths.push(incoming.url || '')
    let body = ''
    incoming.setEncoding('utf8')
    for await (const chunk of incoming) body += chunk
    bodies.push(body)
    const next = replies.shift()
    if (next) next(outgoing)
    else outgoing.writeHead(400).end('unexpected model request')
  })
  // Some Windows hosts allocate ephemeral ports (e.g. 4190) that fetch forbids.
  for (let attempt = 0; ; attempt++) {
    server.listen(randomInt(20_000, 45_000), '127.0.0.1')
    try { await once(server, 'listening'); break } catch (error) {
      if (attempt >= 7 || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
    }
  }
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing loopback port')
  const vendor = { key: 'direct', providerKind: 'openai-compatible', baseUrlHint: 'http://127.0.0.1:' + address.port + '/v1', authType: 'bearer', enabled: true }
  const model = { vendorKey: 'direct', modelKey: 'text', modelAlias: 'gpt-4o', enabled: true, kind: 'text', meta: { supportsImageInput: vision } }
  catalog.lookup.mockReturnValue({ vendors: [vendor], models: [model], apiKeysByVendor: { direct: { apiKey: 'fake-local-key', enabled: true } } })
  const call = vi.fn<CanvasMcpClient['callTool']>().mockResolvedValue(result({ ok: true }))
  const list = vi.fn(async () => [run, directory, 'shell'].map(name => ({ name, inputSchema: {} })))
  const onDelta = vi.fn()
  const controller = new AbortController()
  const start = (input: Partial<DirectCanvasInput> = {}) => runDirectCanvas({
    vendorKey: 'direct', modelKey: 'text', message: '检查选中的节点', system: '画布助手',
    history: [], plainChat: false, signal: controller.signal, onDelta, onStatus: vi.fn(), client: { listTools: list, callTool: call },
    ...input,
  })
  return { start, bodies, paths, call, list, onDelta, controller, model, vendor }
}

function responsesStream(name: string, args: object): Reply {
  return response => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (event: object) => response.write('data: ' + JSON.stringify(event) + '\n\n')
    const item = { type: 'function_call', id: 'fc_1', call_id: 'call_' + name, name, arguments: '' }
    send({ type: 'response.output_item.added', output_index: 0, item })
    send({ type: 'response.function_call_arguments.delta', item_id: item.id, output_index: 0, delta: JSON.stringify(args) })
    send({ type: 'response.output_item.done', output_index: 0, item: { ...item, arguments: JSON.stringify(args), status: 'completed' } })
    const output = [{ type: 'reasoning', encrypted_content: 'opaque-' + name, summary: [], other: 'not-for-replay' },
      { ...item, arguments: JSON.stringify(args), status: 'completed' }]
    send({ type: 'response.completed', response: { output, usage: { input_tokens: 6, output_tokens: 4 } } })
    response.end('data: [DONE]\n\n')
  }
}

it('uses Responses with closed schemas and paired call IDs on the official versioned Astra connection', async () => {
  const payload = { fileName: '测试.md', content: '# 交付' }
  const api = await endpoint([responsesStream(directory, { topic: null, tool: 'oxlyc_deliver_file' }),
    responsesStream(run, { name: 'oxlyc_deliver_file', arguments: JSON.stringify(payload) })])
  const local = api.vendor.baseUrlHint
  api.model.modelAlias = 'gpt-6.3-astra'
  api.vendor.baseUrlHint = 'https://api.openai.com/v1'
  const transport = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    expect(String(url)).toBe('https://api.openai.com/v1/responses')
    return transport(local + '/responses', init)
  })
  api.call.mockResolvedValueOnce(result({ name: 'oxlyc_deliver_file' }))
    .mockResolvedValueOnce(result({ ok: true, fileName: '测试.md', bytes: 8, path: './exports/画布助手/测试.md' }))
  expect((await api.start({ message: '给我 MD 文件' })).text).toBe('文件已保存。')
  expect(api.paths).toEqual(['/v1/responses', '/v1/responses'])
  const [first, second] = api.bodies.map(body => JSON.parse(body))
  expect(first).toMatchObject({ model: 'gpt-6.3-astra', store: false, reasoning: { effort: 'low' } })
  for (const entry of first.tools) {
    expect(entry.strict).toBe(true)
    expect(entry.parameters.additionalProperties).toBe(false)
    expect(entry.parameters.required).toEqual(Object.keys(entry.parameters.properties))
  }
  expect(first.tools[1].parameters.properties.arguments.type).toBe('string')
  expect(second.input.at(-3)).toEqual({ type: 'reasoning', encrypted_content: 'opaque-' + directory, summary: [] })
  expect(JSON.stringify(api.onDelta.mock.calls)).not.toContain('opaque-')
  expect(api.bodies[1]).not.toContain('not-for-replay')
  expect(second.input.slice(-2)).toMatchObject([
    { type: 'function_call', call_id: 'call_' + directory, arguments: JSON.stringify({ topic: null, tool: 'oxlyc_deliver_file' }) },
    { type: 'function_call_output', call_id: 'call_' + directory },
  ])
  expect(api.call.mock.calls).toEqual([[directory, { tool: 'oxlyc_deliver_file' }], [run, args('oxlyc_deliver_file', payload)]])
})

it('uses the drama directory and stops at the writing choice during a Responses asset breakdown', async () => {
  const payload = { action: 'start', attachmentId: 'script-docx' }
  const api = await endpoint([responsesStream(directory, { topic: 'drama', tool: null }),
    responsesStream(run, { name: 'oxlyc_drama_analysis', arguments: JSON.stringify(payload) })])
  api.model.modelAlias = 'gpt-6.3-astra'
  api.vendor.providerKind = 'openai-responses'
  api.call.mockResolvedValueOnce(result({ tools: ['oxlyc_drama_analysis'] }))
    .mockResolvedValueOnce(result({ status: 'writing_skill_required' }))
  expect((await api.start({ message: '把剧本重新拆资产' })).text).toContain('确认')
  expect(api.paths).toEqual(['/v1/responses', '/v1/responses'])
  expect(api.call.mock.calls).toEqual([[directory, { topic: 'drama' }], [run, args('oxlyc_drama_analysis', payload)]])
})

it.each(['deepseek-flash', 'gpt-6.3-astra'])('keeps the configured Chat Completions relay for %s', async alias => {
  const api = await endpoint([tools([args('oxlyc_read_canvas')]), reply([{ content: '已读取' }])])
  api.model.modelAlias = alias
  expect((await api.start()).text).toBe('已读取')
  expect(api.paths).toEqual(['/v1/chat/completions', '/v1/chat/completions'])
  expect(JSON.parse(api.bodies[0])).not.toHaveProperty('reasoning_effort')
  expect(JSON.parse(api.bodies[0]).tools[1].function.parameters.properties.arguments.type).toBe('object')
})

it.each(['[]', 'null', '{', '"nested"'])('never forwards invalid serialized arguments %s', async value => {
  const api = await endpoint([responsesStream(run, { name: 'oxlyc_generate', arguments: value })])
  api.vendor.providerKind = 'openai-responses'
  await expect(api.start()).rejects.toThrow('本批未执行')
  expect(api.call).not.toHaveBeenCalled()
})

it.each([
  ['Invalid schema for function oxlyc_canvas_run: additionalProperties failed', '工具定义'],
  ['invalid_function_parameters', '工具定义'],
  ['Unsupported parameter: parallel_tool_calls', '未接受工具请求'],
  ['Unsupported tool_choice for this model', '未接受工具请求'],
  ['This model does not support tools', '不支持工具调用'],
  ['tool_call_id did not match any prior call', '工具对话记录'],
  ['tools: bad request', '未接受工具请求'],
  ['invalid max_tokens', '直连模型请求失败'],
])('distinguishes provider errors without exposing payloads or retrying: %s', async (message, expected) => {
  const api = await endpoint([response => response.writeHead(400, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ error: { message: message + ' private-user-data' } }))])
  const error = await api.start().catch((reason: Error) => reason.message)
  expect(error).toContain(expected)
  expect(error).toContain('HTTP 400')
  expect(error).not.toContain('private-user-data')
  expect(api.call).not.toHaveBeenCalled()
  expect(api.bodies).toHaveLength(1)
})

it('stops at a real pending-file receipt without another provider request', async () => {
  const api = await endpoint([tools([args('oxlyc_workspace', { action: 'export' })])])
  api.call.mockResolvedValueOnce({ isError: true, structuredContent: { status: 'error', code: 'file_pending', performed: false } })
  expect((await api.start()).text).toContain('保存到项目')
  expect(api.bodies).toHaveLength(1)
})

it('streams a plain turn with bounded history without exposing tools, credentials or reasoning', async () => {
  const api = await endpoint([reply([{ content: '第一' }, { content: '句' }])])
  const history = Array.from({ length: 80 }, (_, i) => ({ role: 'user' as const, content: '第' + i + '条' }))
  expect(await api.start({ plainChat: true, history })).toEqual({ text: '第一句' })
  expect(api.list).not.toHaveBeenCalled()
  expect(api.onDelta.mock.calls.flat().join('')).toBe('第一句')
  expect(api.bodies[0]).toContain('第79条')
  expect(api.bodies[0]).not.toMatch(/第0条|fake-local-key|隐藏的思考|oxlyc_canvas/)
})

it('uses the real streaming transport and returns paired tool results and image bytes to the chosen model', async () => {
  const api = await endpoint([tools([{ topic: 'media' }], 'tool_calls', directory),
    tools([args('oxlyc_read_chat_attachment', { attachmentId: 'image' })]), reply([{ content: '是图片' }])])
  api.call.mockResolvedValueOnce(result({ tools: ['oxlyc_read_chat_attachment'] }))
    .mockResolvedValueOnce({ content: [{ type: 'image', data: 'YWJj', mimeType: 'image/jpeg' }] })
  expect((await api.start()).text).toBe('是图片')
  expect(api.call.mock.calls).toEqual([[directory, { topic: 'media' }], [run, args('oxlyc_read_chat_attachment', { attachmentId: 'image' })]])
  const first = JSON.parse(api.bodies[0])
  expect(first.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual([directory, run])
  expect(first.model).toBe('gpt-4o')
  expect(api.bodies[2]).toContain('data:image/jpeg;base64,YWJj')
  expect(api.bodies[2]).toContain('"tool_call_id":"tool_0"')
  expect(api.bodies.join('')).not.toMatch(/fake-local-key|隐藏的思考/)
})

it('stops on an image receipt for a text-only model', async () => {
  const api = await endpoint([tools([args('oxlyc_read_chat_attachment')])], false)
  api.call.mockResolvedValueOnce({ content: [{ type: 'image', data: 'YWJj', mimeType: 'image/jpeg' }] })
  await expect(api.start()).rejects.toThrow('图片识别')
  expect(api.bodies).toHaveLength(1)
})

it('asks for the script once in the original file order without letting the model guess or retry', async () => {
  const call = args('oxlyc_drama_analysis', { action: 'start' })
  const api = await endpoint([tools([call, call])])
  api.call.mockResolvedValueOnce(result({ status: 'source_required', sources: [
    { attachmentId: 'private-a', title: '开发方案.docx' }, { attachmentId: 'private-b', title: '分场剧本.docx' },
  ] }))
  const history = [{ role: 'user' as const, content: '请查看这些附件。' }, { role: 'assistant' as const, content: '有两份 Word。' }]
  const { text } = await api.start({ message: '现在开始拆资产', history })
  expect(text).toMatch(/回复序号[\s\S]+1\. .开发方案.docx[\s\S]+2\. .分场剧本.docx/u)
  expect(text).not.toContain('private-')
  expect(api.call).toHaveBeenCalledOnce()
  expect(api.bodies).toHaveLength(1)
  expect(JSON.parse(api.bodies[0]).messages.slice(-3)).toEqual([...history, { role: 'user', content: '现在开始拆资产' }])
})

it.each(['awaiting_user', 'writing_skill_required'])('stops immediately at %s, even within a batch', async status => {
  const api = await endpoint([tools([args('oxlyc_ask_user'), args('oxlyc_generate')])])
  api.call.mockResolvedValueOnce(result({ status }))
  expect((await api.start()).text).toContain('确认')
  expect(api.call).toHaveBeenCalledOnce()
  expect(api.bodies).toHaveLength(1)
})

it('does not accept a fabricated file link or a missing receipt', async () => {
  const api = await endpoint([reply([{ content: '已保存 [文件](sandbox:/fake.srt)' }]), tools([args('oxlyc_deliver_file')])])
  await expect(api.start({ message: '导出字幕文件' })).rejects.toThrow('交付回执')
  await expect(api.start({ message: '导出字幕文件' })).rejects.toThrow('交付回执')
  expect(api.onDelta).not.toHaveBeenCalled()
})

it.each([['oxlyc_deliver_file', '字幕.srt'], ['oxlyc_process_video', '视频.mp4'], ['oxlyc_workspace', '打包.zip']])(
  'ends at a verified %s delivery, without another model request', async (name, fileName) => {
    const api = await endpoint([tools([args(name, name === 'oxlyc_workspace' ? { action: 'export' } : {})])])
    api.call.mockResolvedValueOnce(result({ ok: true, fileName, bytes: 42, path: './exports/画布助手/' + fileName }))
    expect((await api.start({ message: '导出文件' })).text).toContain('已保存')
    expect(api.bodies).toHaveLength(1)
  })

it.each(['length', null])('does not dispatch an incomplete streamed write (%s)', async reason => {
  const api = await endpoint([tools([args('oxlyc_generate')], reason)])
  await expect(api.start()).rejects.toThrow()
  expect(api.call).not.toHaveBeenCalled()
})

it('blocks a duplicate write with reordered fields', async () => {
  const api = await endpoint([tools([args('oxlyc_generate', { x: 1, y: 2 })]), tools([args('oxlyc_generate', { y: 2, x: 1 })])])
  await expect(api.start()).rejects.toThrow('重复提交')
  expect(api.call).toHaveBeenCalledOnce()
})

it.each([true, false])('requires reviewing a preview before any commit in the batch (preview first %s)', async first => {
  const edit = { operations: [{ type: 'update', nodeId: 'a', title: '清晨' }] }
  const preview = args('oxlyc_edit_canvas', { ...edit, dryRun: true })
  const commit = args('oxlyc_edit_canvas', { ...edit, ifRevision: 'a'.repeat(64) })
  const api = await endpoint([tools(first ? [preview, commit] : [commit, preview]), tools([commit]), reply([{ content: '改名已核对' }])])
  api.call.mockResolvedValueOnce(result({ status: 'preview', performed: false, revision: 'a'.repeat(64) }))
    .mockResolvedValueOnce(result({ status: 'applied', performed: true, verification: 'matched' }))
  expect((await api.start()).text).toBe('改名已核对')
  expect(api.bodies[1]).toContain('review_required')
  expect(api.call.mock.calls).toEqual([[run, preview], [run, commit]])
})

it('allows a new read after a structured version refusal and defers subsequent writes in that batch', async () => {
  const edit = args('oxlyc_edit_canvas', { ifRevision: 'b'.repeat(64) })
  const read = args('oxlyc_read_canvas', { context: {} })
  const api = await endpoint([tools([edit, args('oxlyc_delete_nodes'), read]), reply([{ content: '已变化，未改动。' }])])
  api.call.mockResolvedValueOnce({ isError: true, content: [{ type: 'text', text: '错误：版本已变化' }],
    structuredContent: { status: 'error', code: 'revision_changed', performed: false, instruction: '核对范围后重新预演' } })
  expect((await api.start()).text).toContain('未改动')
  expect(api.bodies[1]).toContain('revision_changed')
  expect(api.bodies[1]).toContain('review_required')
  expect(api.call.mock.calls).toEqual([[run, edit], [run, read]])
})

it.each(['mismatch', 'unavailable'])('does not continue writing after verification %s', async verification => {
  const api = await endpoint([tools([args('oxlyc_edit_canvas'), args('oxlyc_generate')]), reply([{ content: '待核对' }])])
  api.call.mockResolvedValueOnce(result({ status: 'applied', performed: true, verification }))
  expect((await api.start()).text).toBe('待核对')
  expect(api.bodies[1]).toContain('review_required')
  expect(api.call).toHaveBeenCalledOnce()
})

it('stops after an uncertain order and never dispatches a replacement', async () => {
  const api = await endpoint([tools([args('oxlyc_generate'), args('oxlyc_generate', { count: 2 })])])
  api.call.mockResolvedValueOnce(result({ status: 'generation_unknown', taskId: 'generation-1' }))
  expect((await api.start()).text).toContain('核对原任务')
  expect(api.call).toHaveBeenCalledOnce()
})

it('rejects the entire batch if the provider stops after only one of two calls was completed', async () => {
  const api = await endpoint([reply([{ tool_calls: [
    { index: 0, id: 'first', type: 'function', function: { name: run, arguments: JSON.stringify(args('oxlyc_generate')) } },
    { index: 1, id: 'second', type: 'function', function: { name: run, arguments: '{"name":' } },
  ] }], 'tool_calls')])
  await expect(api.start()).rejects.toThrow()
  expect(api.call).not.toHaveBeenCalled()
})

it('can correct an isolated workspace formula without repeating a submitted generation', async () => {
  const api = await endpoint([tools([args('oxlyc_workspace', { action: 'run', code: 'invalid' })]),
    tools([args('oxlyc_workspace', { action: 'run', code: 'return {result:2}' })]),
    tools([args('oxlyc_generate'), args('oxlyc_generate', { count: 2 })])])
  api.call.mockResolvedValueOnce({ isError: true, ...result({ error: 'invalid formula' }) })
    .mockResolvedValueOnce(result({ result: 2 })).mockResolvedValueOnce(result({ status: 'accepted' }))
  expect((await api.start()).text).toContain('已提交')
  expect(api.bodies[1]).toContain('invalid formula')
  expect(api.call).toHaveBeenCalledTimes(3)
})

it('never retries an ambiguous transport failure or exposes its error', async () => {
  const api = await endpoint([tools([args('oxlyc_generate')])])
  api.call.mockRejectedValueOnce(new Error('fake-local-key'))
  await expect(api.start()).rejects.toThrow(/^未收到画布操作的有效回执/)
  expect(api.call).toHaveBeenCalledOnce()
  expect(api.bodies).toHaveLength(1)
})

it('honors cancellation mid-batch without executing the next action', async () => {
  const api = await endpoint([tools([args('oxlyc_read_canvas'), args('oxlyc_generate')])])
  api.call.mockImplementationOnce(async () => { api.controller.abort(); return result({ ok: true }) })
  await expect(api.start()).rejects.toMatchObject({ name: 'AbortError' })
  expect(api.call).toHaveBeenCalledOnce()
})

it('rejects forged tools and malformed run envelopes before any host action', async () => {
  const api = await endpoint([tools([{}], 'tool_calls', 'shell'), tools([args('oxlyc_generate'), { name: 'oxlyc_generate' }])])
  await expect(api.start()).rejects.toThrow()
  await expect(api.start()).rejects.toThrow()
  expect(api.call).not.toHaveBeenCalled()
})

it('stops without retrying a prompt edit when the host cannot confirm the write', async () => {
  const api = await endpoint([tools([args('oxlyc_set_node_prompt', { nodeId: 'shot', prompt: '改稿' })])])
  api.call.mockRejectedValueOnce(new Error('private detail'))
  await expect(api.start()).rejects.toThrow(/^无法确认提示词是否已保存。请先查看原节点的提示词，避免重复修改。$/)
  expect(api.call).toHaveBeenCalledOnce()
})

it('continues a 57-scene breakdown across the normal step and payload limits with bounded history', async () => {
  const taskId = 'a'.repeat(64)
  const name = 'oxlyc_drama_analysis'
  const total = 57
  const calls = Array.from({ length: total }, (_, index) => [
    args(name, index ? { action: 'next', taskId } : { action: 'start' }),
    args(name, { action: 'submit', taskId, unitId: 'unit-' + (index + 1), payload: { quote: '场景' + index } }),
  ]).flat()
  const api = await endpoint([...calls.map(call => tools([call])), reply([{ content: '清单已入库' }])])
  let completed = 0
  api.call.mockImplementation(async (_, request) => {
    const { action } = (request as { arguments: { action: string } }).arguments
    if (action === 'submit') completed++
    return result({ taskId, total, completed, revision: completed + 1,
      status: completed === total ? 'published' : 'collecting',
      openAction: { type: 'openDramaAssets', taskId, projectId: 'p' },
      ...(action !== 'submit' && { nextUnit: { unitId: 'unit-' + (completed + 1), text: '剧本'.repeat(5000) } }) })
  })
  expect((await api.start({ message: '拆全剧资产' })).text).toBe('清单已入库')
  expect(completed).toBe(total)
  expect(api.call).toHaveBeenCalledTimes(114)
  expect(api.bodies.every(body => body.includes('拆全剧资产') && body.length < 40_000)).toBe(true)
}, 30_000)

it('writes all 57 routed scene drafts with catalog lookups and bounded tool history', async () => {
  const targets = Array.from({ length: 57 }, (_, index) => ({ code: '1-' + (index + 1), id: 'canvas-' + index }))
  const replies = targets.flatMap(({ code }, index) => [
    tools([args('oxlyc_video_asset_catalog', { scene: code })]),
    tools([args('oxlyc_scene_canvas', { action: 'place', scene: code, drafts: [
      { key: 'shot-' + index, kind: 'video', title: code + ' 片头', prompt: '走进树林'.repeat(2400) },
    ] })]),
  ])
  const api = await endpoint([...replies, reply([{ content: '全剧草稿已写入' }])])
  let completed = 0
  api.call.mockImplementation(async (_, request) => {
    const { name } = request as { name: string }
    if (name === 'oxlyc_video_asset_catalog') return result({ assets: ['青年猎手'] })
    const { id, code } = targets[completed++]
    const placed = [code + '-shot']
    return result({ scene: code, canvasId: id, created: false, changed: true, placed, createdNodeIds: placed })
  })
  expect((await api.start({ message: '全剧分场写视频提示词', scriptRouting: { kind: 'video', targets } })).text)
    .toBe('全剧草稿已写入')
  expect(completed).toBe(57)
  expect(api.call).toHaveBeenCalledTimes(114)
  expect(api.bodies.every(body => body.includes('全剧分场写视频提示词') && body.length < 40_000)).toBe(true)
  expect(api.bodies.at(-1)).toContain('scenesWithNewDrafts')
  expect(api.bodies.at(-1)).toContain('1-57')
  expect(api.bodies.at(-1)).not.toContain('shot-0')
}, 30_000)

it('fails closed for a missing or disabled selection, never defaulting to another model', async () => {
  const api = await endpoint([])
  await expect(api.start({ modelKey: 'unknown' })).rejects.toThrow('不可用')
  api.model.enabled = false
  await expect(api.start()).rejects.toThrow('不可用')
  expect(api.bodies).toHaveLength(0)
})

it('does not expose an upstream credential echo in errors, chat or HTTP diagnostics', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const api = await endpoint([response => response.writeHead(401, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ error: { message: 'fake-local-key' } }))])
  await expect(api.start()).rejects.toThrow(/^直连模型授权失败，请检查 API 密钥和模型权限。$/)
  expect(log.mock.calls.flat().join('')).not.toContain('fake-local-key')
  expect(api.onDelta).not.toHaveBeenCalled()
})

it('can correct a rejected archive in place and deliver multiple files in one batch', async () => {
  const first = args('oxlyc_workspace', { action: 'export', fileName: 'one.zip' })
  const second = args('oxlyc_workspace', { action: 'export', fileName: 'two.zip' })
  const api = await endpoint([tools([first]), tools([args('oxlyc_workspace', { action: 'write' }), first, second])])
  api.call.mockResolvedValueOnce({ isError: true, ...result({ error:'invalid metadata' }) })
    .mockResolvedValueOnce(result({ bytes: 15 }))
  for (const fileName of ['one.zip','two.zip']) {
    api.call.mockResolvedValueOnce(result({ fileName, ok:true, bytes:42, path:'./exports/画布助手/' + fileName }))
  }
  expect((await api.start({ message: '帮我做两个 Skill' })).text).toContain('2 份文件')
  expect(api.bodies[1]).toContain('invalid metadata')
  expect(api.call).toHaveBeenCalledTimes(4)
})

it('requires a delivery receipt when asked to create a Skill without saying ZIP', async () => {
  const api = await endpoint([reply([{ content: '已经打包好 Skill。' }])])
  await expect(api.start({ message: '做一个 Skill' })).rejects.toThrow('交付回执')
  expect(api.onDelta).not.toHaveBeenCalled()
})
