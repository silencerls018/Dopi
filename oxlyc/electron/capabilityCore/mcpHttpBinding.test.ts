import http from 'node:http'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { beginCanvasAssistantTurn, canvasScopeToken } from './canvasAssistantScope'
import { startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { MODERN_VERSION } from './mcpVersions'

const dispatch = vi.hoisted(() => vi.fn(async () => ({ projects: [], activeProjectId: null })))
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/transport-fixture', getAppPath: () => process.cwd() },
  session: { defaultSession: {} },
}))
vi.mock('./dispatcher', () => ({ dispatch }))
vi.mock('../runtime', () => ({ runTask: vi.fn(), fetchTaskResult: vi.fn() }))
vi.mock('./lockfile', () => ({ readLiveInstance: () => null, writeMcpPort: vi.fn() }))
vi.mock('./security', () => ({ verifyToken: (v: string) => v === 'fixture', readToken: () => 'fixture' }))

let server: McpHttpServerHandle
beforeAll(async () => { server = await startMcpHttpServer() })
afterAll(async () => { await server.close() })

function post(body: unknown, headers: Record<string, string> = {}, path = '/mcp') {
  return fetch(`http://127.0.0.1:${server.port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer fixture', ...headers },
    signal: AbortSignal.timeout(3000),
    body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body),
  })
}

const envelope = { jsonrpc: '2.0', id: 'req-0' }
const headersFor = (method: string) => ({ 'mcp-method': method, 'mcp-protocol-version': MODERN_VERSION })
function modern(method: string, params: Record<string, unknown> = {}, version = MODERN_VERSION) {
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': { name: 'Dopi HTTP test', version: '1' },
  }
  return { ...envelope, method, params: { ...params, _meta } }
}

describe('local HTTP boundaries', () => {
  it('rejects origins and rebound host names even when the credential is valid', async () => {
    for (const origin of ['null', 'https://untrusted.example', 'http://localhost:444'])
      expect((await post({ ...envelope, method: 'ping' }, { origin })).status).toBe(403)
    const result = await new Promise<number | undefined>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: server.port, method: 'POST', path: '/mcp',
        headers: { host: 'untrusted.example:' + server.port, authorization: 'Bearer fixture', 'content-type': 'application/json' } },
      res => { res.resume(); resolve(res.statusCode) })
      req.on('error', reject).end(JSON.stringify({ ...envelope, method: 'ping' }))
    })
    expect(result).toBe(403)
    const local = await post({ ...envelope, method: 'ping' }, { origin: 'http://127.0.0.1:' + server.port })
    expect(local.status).toBe(200)
    expect(local.headers.get('cache-control')).toBe('no-store')
  })

  it('fails malformed requests promptly and leaves the next request usable', async () => {
    for (const request of [null, [], {}, { ...envelope, result: {} }, { ...envelope, method: 'ping', id: null },
      { jsonrpc: '2.0', method: 'tools/call' }, { method: 'ping', id: 3 }]) {
      const response = await post(request)
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ error: { code: -32600 } })
    }
    expect(await (await post('{')).json()).toMatchObject({ error: { code: -32700 } })
    const invalidUtf = Buffer.concat([Buffer.from('{"jsonrpc":"2.0","method":"ping","id":"'), Buffer.of(0xc0), Buffer.from('"}')])
    expect(await (await post(invalidUtf)).json()).toMatchObject({ error: { code: -32700 } })
    expect((await post({}, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await post(' '.repeat(8 * 1024 * 1024 + 1))).status).toBe(413)
    expect((await post({ ...envelope, method: 'ping' })).status).toBe(200)
    const stream = await fetch('http://127.0.0.1:' + server.port + '/mcp')
    expect(stream.status).toBe(405)
    expect(stream.headers.get('allow')).toBe('POST')
  })
})

describe('MCP 2026-07-28 Streamable HTTP', () => {
  it('serves stateless discovery and reports unsupported versions and methods transparently', async () => {
    const method = 'server/discover'
    const info = await post(modern(method), headersFor(method))
    expect(info.status).toBe(200)
    expect(await info.json()).toMatchObject({ ...envelope, result: { resultType: 'complete', capabilities: { tools: {} } } })
    const missing = await post(modern('unknown/method'), headersFor('unknown/method'))
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ ...envelope, error: { code: -32601 } })
    const future = await post(modern(method, {}, '2099-12-31'), { ...headersFor(method), 'mcp-protocol-version': '2099-12-31' })
    expect(future.status).toBe(400)
    expect(await future.json()).toMatchObject({ ...envelope, error: { code: -32022, data: {
      requested: '2099-12-31', supported: expect.arrayContaining([MODERN_VERSION]),
    } } })
  })

  it('rejects a mismatched method, name or version before dispatch', async () => {
    dispatch.mockClear()
    const name = 'oxlyc_list_projects'
    const body = modern('tools/call', { name })
    const valid = { ...headersFor('tools/call'), 'mcp-name': name }
    for (const headers of [{}, headersFor('tools/call'), { ...valid, 'mcp-name': name.toUpperCase() },
      { ...valid, 'mcp-method': 'tools/list' }, { ...valid, 'mcp-protocol-version': '2025-11-25' },
      { ...valid, 'mcp-name': '=?base64?BAD?=' }]) {
      const result = await post(body, headers)
      expect(result.status).toBe(400)
      expect(await result.json()).toMatchObject({ ...envelope, error: { code: -32020 } })
    }
    expect(dispatch).not.toHaveBeenCalled()
    const accepted = await post(body, valid)
    expect(await accepted.json()).toMatchObject({ result: { resultType: 'complete', content: expect.any(Array) } })
    expect(dispatch).toHaveBeenCalledOnce()
  })

  it('compares Unicode, whitespace, and literal sentinels after strict Base64 decoding', async () => {
    for (const uri of ['unsupported://☃分镜', ' padded ', '=?base64?literal?=']) {
      const encoded = '=?base64?' + Buffer.from(uri).toString('base64') + '?='
      const result = await post(modern('resources/read', { uri }), { ...headersFor('resources/read'), 'mcp-name': encoded })
      expect(result.status).toBe(200)
      expect(await result.json()).toMatchObject({ ...envelope, error: { code: -32602 } })
    }
  })

  it('filters discovery and validates metadata even through the Hermes directory', async () => {
    const scope = { projectId: 'project', canvasId: 'canvas', threadId: 'thread' }
    const release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes' })
    const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
    const call = async (method: string, name?: string) => {
      const response = await post(modern(method, name ? { name, arguments: {} } : {}),
        { ...headersFor(method), authorization: 'Bearer ' + token, ...(name && { 'mcp-name': name }) }, '/mcp/canvas')
      expect(response.status).toBe(200)
      const frame = await response.json()
      expect(frame.result.resultType).toBe('complete')
      return frame.result
    }
    try {
      expect((await call('server/discover')).instructions).toContain('oxlyc_canvas_directory')
      const catalog = await call('tools/list')
      expect(catalog.tools.map((t: { name: string }) => t.name)).toEqual(['oxlyc_canvas_directory', 'oxlyc_canvas_run'])
      const page = await call('tools/call', 'oxlyc_canvas_directory')
      expect(JSON.parse(page.content[0].text).tools).toContain('oxlyc_read_canvas')
      expect((await call('tools/call', 'oxlyc_create_project')).isError).toBe(true)
    } finally {
      release()
    }
  })
})
