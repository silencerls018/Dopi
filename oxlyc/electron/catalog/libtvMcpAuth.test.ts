import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibtvMcpCredentials } from './libtvMcpStore'

const mocks = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), enabled: vi.fn(), setEnabled: vi.fn(), clear: vi.fn(), open: vi.fn() }))
vi.mock('electron', () => ({ shell: { openExternal: mocks.open } }))
vi.mock('./libtvMcpStore', () => ({
  LIBTV_MCP_URL: 'https://mcp.liblib.tv/mcp', readLibtvMcpCredentials: mocks.read, saveLibtvMcpCredentials: mocks.save,
  libtvMcpEnabled: mocks.enabled, setLibtvMcpEnabled: mocks.setEnabled, clearLibtvMcpCredentials: mocks.clear,
}))
const realFetch = globalThis.fetch
const origin = 'https://mcp.liblib.tv'
const metadata = {
  issuer: origin + '/', authorization_endpoint: origin + '/authorize', token_endpoint: origin + '/token', registration_endpoint: origin + '/register',
  response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['client_secret_post'], code_challenge_methods_supported: ['S256'],
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
let credentials: LibtvMcpCredentials | undefined
let fetchMock: ReturnType<typeof vi.fn>
let tokenHandler: (init?: RequestInit) => Promise<Response>
let module: typeof import('./libtvMcpAuth')
let requests: { url: string; init?: RequestInit }[]

beforeEach(async () => {
  vi.resetModules(); vi.resetAllMocks()
  credentials = undefined; requests = []
  mocks.read.mockImplementation(() => credentials ? structuredClone(credentials) : undefined)
  mocks.save.mockImplementation(value => { credentials = structuredClone(value) })
  mocks.enabled.mockReturnValue(false)
  mocks.setEnabled.mockImplementation(value => mocks.enabled.mockReturnValue(value))
  mocks.clear.mockImplementation(() => { credentials = undefined; mocks.enabled.mockReturnValue(false) })
  tokenHandler = async () => json({ access_token: 'access-fixture', token_type: 'Bearer', refresh_token: 'refresh-fixture', expires_in: 3600 })
  fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    requests.push({ url, init })
    if (url.includes('/.well-known/oauth-protected-resource')) return json({ resource: origin + '/mcp', authorization_servers: [origin + '/'] })
    if (url.includes('/.well-known/')) return json(metadata)
    if (url === origin + '/register') return json({ ...JSON.parse(String(init?.body)), client_id: 'client-fixture', client_secret: 'secret-fixture' }, 201)
    if (url === origin + '/token') return tokenHandler(init)
    if (url === origin + '/mcp') {
      if (init?.method !== 'POST') return new Response(null, { status: 405 })
      const rpc = JSON.parse(String(init.body))
      if (!('id' in rpc)) return new Response(null, { status: 202 })
      return json({ jsonrpc: '2.0', id: rpc.id, result: rpc.method === 'initialize'
        ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
        : { tools: [{ name: 'fixture_read', inputSchema: { type: 'object' } }] } })
    }
    throw new Error('Unexpected URL ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  module = await import('./libtvMcpAuth')
})
afterEach(() => { module.libtvMcpLogout(); vi.unstubAllGlobals() })
function stored(expiresAt = Date.now() + 300_000): LibtvMcpCredentials {
  return { redirectUrl: 'http://127.0.0.1:1234/callback', client: { client_id: 'client-fixture', client_secret: 'secret-fixture' }, tokens: { access_token: 'old-fixture', refresh_token: 'refresh-fixture', token_type: 'Bearer' }, expiresAt }
}

describe('LibTV official OAuth flow', () => {
  it('explains token invalidation without trying a remote connection', async () => {
    mocks.enabled.mockReturnValue(true)
    credentials = { redirectUrl: 'http://127.0.0.1:1234/callback', client: { client_id: 'fixture' } }
    expect(await module.libtvMcpStatus()).toMatchObject({ enabled: true, authorized: false, connected: false, message: expect.stringContaining('重新授权') })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('uses SDK discovery, client registration, state validation and PKCE without returning tokens to the UI', async () => {
    let authorization: URL | undefined
    mocks.open.mockImplementation(async (url: string) => {
      authorization = new URL(url)
      const callback = new URL(authorization.searchParams.get('redirect_uri')!)
      callback.searchParams.set('code', 'code-fixture')
      callback.searchParams.set('state', 'wrong-state')
      expect((await realFetch(callback)).status).toBe(400)
      expect(mocks.save).not.toHaveBeenCalled()
      callback.searchParams.set('state', authorization.searchParams.get('state')!)
      expect((await realFetch(callback)).status).toBe(200)
    })
    expect(await module.libtvMcpLoginStart()).toMatchObject({ ok: true })
    expect(mocks.enabled()).toBe(true)
    expect(credentials?.tokens?.access_token).toBe('access-fixture')
    const body = new URLSearchParams(String(requests.find(req => req.url.endsWith('/token'))?.init?.body))
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('client_secret')).toBe('secret-fixture')
    expect(authorization!.searchParams.get('code_challenge_method')).toBe('S256')
    expect(createHash('sha256').update(body.get('code_verifier')!).digest('base64url')).toBe(authorization!.searchParams.get('code_challenge'))
    const status = await module.libtvMcpStatus()
    expect(status).toMatchObject({ connected: true, toolCount: 1 })
    expect(JSON.stringify(status)).not.toMatch(/access-fixture|secret-fixture|refresh-fixture/)
    expect(requests.filter(req => req.url.endsWith('/mcp')).every(req => !String(req.init?.body).includes('tools/call'))).toBe(true)
  })
  it('coalesces concurrent login and cancels without replacing existing authorization', async () => {
    credentials = stored()
    mocks.open.mockResolvedValue(undefined)
    const first = module.libtvMcpLoginStart()
    expect(module.libtvMcpLoginStart()).toBe(first)
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1))
    module.libtvMcpCancelLogin()
    expect(await first).toMatchObject({ ok: false })
    expect(credentials?.tokens?.access_token).toBe('old-fixture')
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it('serializes refresh and keeps the rotated token for subsequent requests', async () => {
    credentials = stored(0)
    const tokens = await Promise.all([module.getLibtvMcpAccessToken(), module.getLibtvMcpAccessToken(), module.getLibtvMcpAccessToken(true)])
    expect(tokens).toEqual(['access-fixture', 'access-fixture', 'access-fixture'])
    expect(requests.filter(req => req.url.endsWith('/token'))).toHaveLength(1)
    expect(credentials!.expiresAt).toBeGreaterThan(Date.now())
    expect(await module.getLibtvMcpAccessToken()).toBe('access-fixture')
    expect(mocks.save).toHaveBeenCalledTimes(1)
  })
  it('does not resurrect credentials when logout races an in-flight refresh', async () => {
    credentials = stored(0)
    let finish: (response: Response) => void = () => undefined
    tokenHandler = () => new Promise(resolve => { finish = resolve })
    const pending = module.getLibtvMcpAccessToken().catch(() => 'rejected')
    await vi.waitFor(() => expect(requests.some(req => req.url.endsWith('/token'))).toBe(true))
    module.libtvMcpLogout()
    finish(json({ access_token: 'late-fixture', token_type: 'Bearer', expires_in: 3600 }))
    expect(await pending).toBe('rejected')
    expect(credentials).toBeUndefined()
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it('blocks credential-bearing requests to nonofficial origins and forbids redirects', async () => {
    for (const url of ['http://mcp.liblib.tv/token', 'https://mcp.liblib.tv.evil.example/token', 'https://user:pass@mcp.liblib.tv/token']) {
      await expect(module.libtvMcpFetch(url)).rejects.toThrow('Invalid LibTV MCP origin')
    }
    expect(fetchMock).not.toHaveBeenCalled()
    await module.libtvMcpFetch(origin + '/.well-known/oauth-authorization-server')
    expect(fetchMock.mock.lastCall![1]).toMatchObject({ redirect: 'error' })
  })
})
