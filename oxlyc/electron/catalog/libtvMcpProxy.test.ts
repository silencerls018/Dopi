import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleLibtvMcpRequest } from './libtvMcpProxy'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), token: vi.fn(), enabled: vi.fn(), credentials: vi.fn(), confirm: vi.fn(), version: vi.fn() }))
vi.mock('./libtvMcpAuth', () => ({ libtvMcpFetch: mocks.fetch, getLibtvMcpAccessToken: mocks.token, libtvMcpAuthorizationVersion: mocks.version }))
vi.mock('./libtvMcpStore', () => ({ LIBTV_MCP_URL: 'https://mcp.liblib.tv/mcp', libtvMcpEnabled: mocks.enabled, readLibtvMcpCredentials: mocks.credentials }))
vi.mock('../capabilityCore/security', () => ({ verifyToken: (value: string) => value === 'local-fixture' }))
vi.mock('./libtvMcpConfirmation', () => ({ confirmLibtvMcpToolCall: mocks.confirm }))
let server: http.Server, url: string
beforeEach(async () => {
  vi.resetAllMocks()
  mocks.enabled.mockReturnValue(true)
  mocks.credentials.mockReturnValue({ tokens: { access_token: 'fixture' } })
  mocks.confirm.mockResolvedValue(true)
  mocks.version.mockReturnValue(1)
  mocks.token.mockImplementation(async (force: boolean) => force ? 'renewed-fixture' : 'remote-fixture')
  server = http.createServer((req, res) => { void handleLibtvMcpRequest(req, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/libtv-mcp`
})
afterEach(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) })
const call = (body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}', headers = {}) => fetch(url, { method: 'POST', headers: { Authorization: 'Bearer local-fixture', ...headers }, body })

describe('LibTV MCP relay', () => {
  it('reports missing OAuth as authentication failure before any network request or tool confirmation', async () => {
    mocks.credentials.mockReturnValue(undefined)
    const res = await call('{"jsonrpc":"2.0","id":1,"method":"initialize"}')
    expect(res.status).toBe(403)
    expect(await res.text()).toContain('requires sign-in')
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.token).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
  it('preserves JSON, remote schemas and session headers while replacing local authorization', async () => {
    const result = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'official-tool', inputSchema: { type: 'object', properties: { remoteProject: { type: 'string' } } } }] } })
    mocks.fetch.mockResolvedValue(new Response(result, { headers: { 'content-type': 'application/json', 'mcp-session-id': 'remote-session' } }))
    const res = await call(undefined, { 'mcp-protocol-version': '2025-06-18', 'mcp-session-id': 'remote-session' })
    expect(await res.text()).toBe(result)
    expect(res.headers.get('mcp-session-id')).toBe('remote-session')
    const init = mocks.fetch.mock.calls[0][1]
    expect(init.headers.get('Authorization')).toBe('Bearer remote-fixture')
    expect(init.headers.get('mcp-session-id')).toBe('remote-session')
    expect(init.headers.get('mcp-protocol-version')).toBe('2025-06-18')
    expect(init.body).toContain('tools/list')
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
  it('passes SSE bytes, GET resume and DELETE without inventing tool responses', async () => {
    const stream = 'id: 7\nevent: message\ndata: {"jsonrpc":"2.0","id":5,"result":{}}\n\n'
    mocks.fetch.mockImplementation(async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
    for (const method of ['GET', 'DELETE']) {
      const res = await fetch(url, { method, headers: { Authorization: 'Bearer local-fixture', 'last-event-id': '6' } })
      expect(await res.text()).toBe(stream)
      const init = mocks.fetch.mock.lastCall![1]
      expect(init.method).toBe(method)
      expect(init.body).toBeUndefined()
      expect(init.headers.get('last-event-id')).toBe('6')
    }
  })
  it('rejects unauthorized, browser-origin and paused calls before fetching upstream', async () => {
    expect((await call(undefined, { Authorization: 'Bearer wrong' })).status).toBe(401)
    expect((await call(undefined, { Origin: 'https://evil.example' })).status).toBe(401)
    mocks.enabled.mockReturnValue(false)
    expect((await call()).status).toBe(503)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it('refreshes only after a 401 and retries exactly once', async () => {
    mocks.fetch.mockResolvedValueOnce(new Response('', { status: 401 })).mockResolvedValueOnce(new Response('{}', { headers: { 'content-type': 'application/json' } }))
    expect((await call()).status).toBe(200)
    expect(mocks.token.mock.calls.map(args => args[0])).toEqual([false, true])
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
  })
  it('never submits a declined tool call or a batch that could bypass confirmation', async () => {
    mocks.confirm.mockResolvedValue(false)
    const res = await call('{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"generate","arguments":{"prompt":"fixture"}}}')
    expect(await res.json()).toMatchObject({ id: 5, result: { isError: true } })
    expect(mocks.confirm.mock.calls[0].slice(0, 2)).toEqual(['generate', { prompt: 'fixture' }])
    expect((await call('[{"method":"tools/call"}]')).status).toBe(400)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it('does not submit to a different account if authorization changes during confirmation', async () => {
    mocks.confirm.mockImplementation(async () => { mocks.version.mockReturnValue(2); return true })
    const res = await call('{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"generate"}}')
    expect(res.status).toBe(503)
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it.each(['timeout', 'server-error', 'expired'])('does not replay a generation on %s', async reason => {
    if (reason === 'timeout') mocks.fetch.mockRejectedValue(new Error('remote-fixture must not leak'))
    else mocks.fetch.mockImplementation(async () => new Response('', { status: reason === 'expired' ? 401 : 502 }))
    const res = await call('{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"generate"}}')
    expect(res.status).toBe(reason === 'server-error' ? 502 : reason === 'expired' ? 403 : 503)
    expect(await res.text()).not.toContain('remote-fixture')
    expect(mocks.fetch).toHaveBeenCalledTimes(reason === 'expired' ? 2 : 1)
    expect(res.headers.get('www-authenticate')).toBeNull()
  })
})
