import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { get } from 'node:http'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tapnowAccount, tapnowCall, tapnowCancelLogin, tapnowDisconnect, tapnowLogin, tapnowStorageError, tapnowTools, withTapnowReader } from './tapnowAuth'
import { readTapnowSession, saveTapnowSession } from './tapnowStore'

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  available: vi.fn(),
  encrypt: vi.fn(async (text: string) => Buffer.from(text).reverse()),
  decrypt: vi.fn(async (bytes: Buffer) => ({ result: Buffer.from(bytes).reverse().toString(), shouldReEncrypt: false })),
}))
vi.mock('electron', () => ({
  shell: { openExternal: mocks.open },
  safeStorage: {
    isAsyncEncryptionAvailable: mocks.available, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: mocks.encrypt,
    decryptStringAsync: mocks.decrypt,
  },
}))

// Each callback is a separate, closed HTTP connection, independent of fetch mocks and pools.
const loopbackFetch = (url: URL) => new Promise<{status: number|undefined}>((resolve,reject) => {
  get(url, {agent:false}, response => {
    response.on('end', () => resolve({status:response.statusCode}))
    response.on('error',reject)
    response.resume()
  }).on('error',reject)
})
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const token = (prefix = 'first') => ({ access_token: prefix + '-access', refresh_token: prefix + '-refresh', token_type: 'Bearer', expires_in: 3600 })
const tools = ['catalog', 'submit'].map(name => ({ name, inputSchema: { type: 'object' } }))
const origins = (site: 'media' | 'ai') => ({
  resource: 'https://mcp.tapnow.' + site + '/api/agent-gateway/mcp/general/mcp',
  issuer: 'https://oauth.tapnow.' + site,
})
let root: string
let requests: { url: string; init: RequestInit; method?: string }[]
let oauth: { resource: string; issuer: string }
let metadata: Record<string, unknown>
let refresh: () => Promise<Response>
let invoke: (id: number) => Promise<Response>
let rejectInit: boolean
let redirect: URL
let callback: URL
let mockFetch: ReturnType<typeof vi.fn>

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-tapnow-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  requests = []
  oauth = origins('media')
  metadata = {}
  rejectInit = false
  mocks.available.mockReset().mockResolvedValue(true)
  mocks.open.mockReset().mockImplementation(async (url: string) => {
    redirect = new URL(url)
    callback = new URL(redirect.searchParams.get('redirect_uri')!)
    callback.searchParams.set('iss', oauth.issuer)
    callback.searchParams.set('code', 'example-code')
    callback.searchParams.set('state', redirect.searchParams.get('state')!)
    const invalid = new URL(callback)
    invalid.searchParams.set('state', 'wrong')
    expect((await loopbackFetch(invalid)).status).toBe(400)
    invalid.searchParams.set('state', redirect.searchParams.get('state')!)
    invalid.searchParams.set('iss', 'https://other.example')
    expect((await loopbackFetch(invalid)).status).toBe(400)
    expect((await loopbackFetch(callback)).status).toBe(200)
  })
  refresh = async () => json(token('rotated'))
  invoke = async id => json({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'ok' }] } })
  mockFetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = input instanceof Request ? input.url : String(input)
    const { resource, issuer } = oauth
    const rpc = url === resource && typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    requests.push({ url, init, method: rpc?.method })
    if (url === resource.replace('/api/', '/.well-known/oauth-protected-resource/api/')) {
      return json({ resource, authorization_servers: [issuer] })
    }
    if (url === issuer + '/.well-known/oauth-authorization-server') return json({
      issuer, registration_endpoint: issuer + '/oauth/register', authorization_endpoint: issuer + '/authorize',
      token_endpoint: issuer + '/token', response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
      grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none', 'client_secret_basic'],
      ...metadata,
    })
    if (url === issuer + '/oauth/register') return json({ ...JSON.parse(String(init.body)), client_id: 'example-client' }, 201)
    if (url === issuer + '/revoke') return json({})
    if (url === issuer + '/token') {
      return String(init.body).includes('grant_type=refresh_token') ? refresh() : json(token())
    }
    if (url !== resource) throw new Error('Unexpected network request')
    if (!rpc) return new Response(null, { status: 405 })
    if (!('id' in rpc)) return new Response(null, { status: 202 })
    const reply = (result: unknown) => json({ jsonrpc: '2.0', id: rpc.id, result })
    if (rpc.method === 'initialize') {
      if (rejectInit && new Headers(init.headers).get('authorization') === 'Bearer first-access') return json({}, 401)
      return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1.0' } })
    }
    if (rpc.method === 'tools/list') return rpc.params?.cursor
      ? reply({ tools: [tools[1]] }) : reply({ tools: [tools[0]], nextCursor: 'page2' })
    if (rpc.method === 'tools/call') return invoke(rpc.id)
    throw new Error('Unexpected RPC method')
  })
  vi.stubGlobal('fetch', mockFetch)
})

afterEach(async () => {
  await tapnowDisconnect()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('TapNow OAuth isolation', () => {
  it.each(['media', 'ai'] as const)('connects %s via public client and verified loopback PKCE, without rendering credentials', async site => {
    oauth = origins(site)
    expect((await tapnowAccount()).connected).toBe(false)
    expect(tapnowStorageError()).toBe('')
    await tapnowLogin(site)
    const state = await tapnowAccount()
    expect(state).toMatchObject({ pending: false, connected: true, site })
    expect(state.identity).toBeTruthy()
    expect(redirect.origin).toBe(oauth.issuer)
    expect(redirect.searchParams.get('resource')).toBe(oauth.resource)
    expect(redirect.searchParams.get('code_challenge_method')).toBe('S256')
    expect(callback.hostname).toBe('127.0.0.1')
    expect(JSON.parse(String(requests.find(r => r.url.endsWith('/oauth/register'))?.init.body))).toMatchObject({
      token_endpoint_auth_method: 'none', scope: 'mcp.tools.invoke mcp.tools.read',
    })
    const body = new URLSearchParams(String(requests.find(r => r.url.endsWith('/token'))?.init.body))
    expect(body.get('client_id')).toBe('example-client')
    expect(body.get('client_secret')).toBeNull()
    expect(body.get('code')).toBe('example-code')
    expect(createHash('sha256').update(body.get('code_verifier')!).digest('base64url')).toBe(redirect.searchParams.get('code_challenge'))
    expect(requests.every(r => r.init.redirect === 'error')).toBe(true)
    const file = path.join(root, 'tapnow-mcp.json')
    expect(fs.readFileSync(file, 'utf8') + JSON.stringify(state)).not.toMatch(/first-access|first-refresh|example-client|example-code/)
    expect((await readTapnowSession())?.tokens.access_token).toBe('first-access')
    await tapnowDisconnect()
    expect(fs.existsSync(file)).toBe(false)
    await expect(tapnowTools()).rejects.toThrow('连接 TapNow')
  })
  it('refuses insecure storage and never attempts browser login when unavailable', async () => {
    mocks.available.mockResolvedValue(false)
    await expect(tapnowLogin('media')).rejects.toThrow('安全存储')
    expect(fs.readdirSync(root)).toEqual([])
    expect(mockFetch).not.toHaveBeenCalled()
  })
  it.each([
    { token_endpoint: 'https://oauth.tapnow.ai/token' },
    { registration_endpoint: 'https://oauth.tapnow.media.malicious.example/oauth/register' },
    { authorization_endpoint: 'http://oauth.tapnow.media/authorize' },
    { issuer: 'https://mcp.tapnow.media' },
  ])('blocks discovery endpoint substitution before registration', async patch => {
    metadata = patch
    await expect(tapnowLogin('media')).rejects.toThrow()
    expect(requests.every(r => r.url.includes('/.well-known/'))).toBe(true)
    expect(mocks.open).not.toHaveBeenCalled()
  })
  it('preserves the original account on login cancellation and coalesces duplicate login', async () => {
    await tapnowLogin('media')
    const before = await tapnowAccount()
    mocks.open.mockReset().mockResolvedValue(undefined)
    const first = tapnowLogin('media')
    expect(tapnowLogin('media')).toBe(first)
    expect((await tapnowAccount()).pending).toBe(true)
    await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledOnce())
    tapnowCancelLogin()
    await expect(first).rejects.toThrow('授权已取消')
    expect(await tapnowAccount()).toEqual(before)
  })
  it('does not install cancelled credentials when the keychain finishes encrypting late', async () => {
    await tapnowLogin('media')
    const before = await tapnowAccount()
    let finish!: (buffer: Buffer) => void
    mocks.encrypt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = tapnowLogin('media')
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    tapnowCancelLogin()
    finish(Buffer.from('cancelled'))
    await expect(pending).rejects.toThrow('授权已取消')
    expect(await tapnowAccount()).toEqual(before)
  })
  it('disconnects locally before revoking the official refresh token and ignores off-site revocation URLs', async () => {
    metadata = { revocation_endpoint: oauth.issuer + '/revoke' }
    await tapnowLogin('media')
    await tapnowDisconnect()
    expect((await tapnowAccount()).connected).toBe(false)
    const post = requests.find(r => r.url === oauth.issuer + '/revoke')
    expect(post?.init.method).toBe('POST')
    expect(new URLSearchParams(String(post?.init.body)).get('token')).toBe('first-refresh')
    metadata = { revocation_endpoint: 'https://other.example/revoke' }
    await tapnowLogin('media')
    await tapnowDisconnect()
    expect(requests.filter(r => r.url.endsWith('/revoke'))).toHaveLength(1)
  })
})

describe('TapNow account-bound MCP', () => {
  beforeEach(async () => { await tapnowLogin('media'); requests = [] })
  it('loads existing ciphertext once and prevents submission if it changes on disk', async () => {
    mocks.decrypt.mockClear()
    const file = path.join(root, 'tapnow-mcp.json')
    const encrypted = fs.readFileSync(file, 'utf8')
    fs.writeFileSync(file, 'broken')
    expect(await readTapnowSession(true)).toBeUndefined()
    expect(tapnowStorageError()).toContain('重新连接')
    fs.writeFileSync(file, encrypted)
    const [a, b] = await Promise.all([readTapnowSession(true), readTapnowSession(true)])
    expect(a?.tokens.refresh_token).toBe('first-refresh')
    expect(b).toBe(a)
    expect(tapnowStorageError()).toBe('')
    for (let i = 0; i < 100; ++i) expect((await tapnowAccount()).connected).toBe(true)
    await tapnowTools()
    expect(mocks.decrypt).toHaveBeenCalledOnce()
    fs.rmSync(file)
    await expect(tapnowCall('submit', {})).rejects.toThrow('连接 TapNow')
    expect(requests.some(r => r.method === 'tools/call')).toBe(false)
  })
  it('discards a late decryption if the local session changes while waiting for the keychain', async () => {
    const file = path.join(root, 'tapnow-mcp.json')
    const saved = fs.readFileSync(file, 'utf8')
    const record = await readTapnowSession()
    fs.writeFileSync(file, JSON.stringify({ version: 1, encrypted: Buffer.from('new').toString('base64') }))
    let finish!: (value: { result: string; shouldReEncrypt: boolean }) => void
    mocks.decrypt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = readTapnowSession(true)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    fs.writeFileSync(file, saved)
    finish({ result: JSON.stringify({ ...record, identity: 'other' }), shouldReEncrypt: false })
    expect(await pending).toBeUndefined()
    expect((await tapnowAccount()).identity).toBe(record?.identity)
  })
  it('keeps inaccessible ciphertext untouched when the keychain belongs to a different profile', async () => {
    const file = path.join(root, 'tapnow-mcp.json')
    const saved = JSON.stringify({ version: 1, encrypted: Buffer.from('unrelated-ciphertext').toString('base64') })
    fs.writeFileSync(file, saved)
    mocks.decrypt.mockImplementationOnce(() => { throw new Error('private keychain failure') })
    expect(await readTapnowSession(true)).toBeUndefined()
    expect((await tapnowAccount()).connected).toBe(false)
    expect(tapnowStorageError()).toMatch(/安全存储.*重新连接/)
    expect(tapnowStorageError()).not.toContain('private')
    expect(fs.readFileSync(file, 'utf8')).toBe(saved)
  })
  it.each(['list_models', 'get_tapies_balance', 'estimate_generation_cost', 'get_production_result', 'list_visual_projects', 'tapnow_status', 'upload_image'])(
    'does not imply that a paid generation was submitted when %s fails', async name => {
      invoke = async () => json({}, 502)
      await expect(tapnowCall(name, {})).rejects.toThrow(name === 'upload_image' ? '图片上传失败' : '读取 TapNow 数据')
    })
  it('uses one client for parallel catalog and balance reads, rejecting non-reader methods before submission', async () => {
    const { identity } = await tapnowAccount()
    const result = await withTapnowReader(identity, call => Promise.all([
      call('list_models', { type: 'image' }), call('list_models', { type: 'video' }), call('get_tapies_balance', {}),
    ]))
    expect(result).toHaveLength(3)
    expect(requests.filter(r => r.method === 'initialize')).toHaveLength(1)
    expect(requests.filter(r => r.method === 'tools/call')).toHaveLength(3)
    await expect(withTapnowReader(identity, call => call('submit' as 'list_models', {}))).rejects.toThrow()
    expect(requests.filter(r => r.method === 'tools/call')).toHaveLength(3)
    invoke = async () => json({ error: 'first-access' }, 500)
    await expect(withTapnowReader(identity, call => call('list_models', {}))).rejects.toThrow(/^((?!生成|first-access).)+$/)
  })
  it('preserves the account on transient refresh errors and drops explicitly revoked grants', async () => {
    await saveTapnowSession({ ...(await readTapnowSession())!, expiresAt: 0 })
    refresh = async () => json({ error: 'server_error' }, 503)
    await expect(tapnowCall('submit', {})).rejects.toThrow('TapNow')
    expect((await tapnowAccount()).connected).toBe(true)
    refresh = async () => json({ error: 'invalid_grant' }, 400)
    await expect(tapnowCall('submit', {})).rejects.toThrow('TapNow')
    expect((await tapnowAccount()).connected).toBe(false)
    expect(requests.some(r => r.method === 'tools/call')).toBe(false)
  })
  it('loads all pages, coalesces concurrent requests and caches tools only for the active account', async () => {
    const [a, b] = await Promise.all([tapnowTools(), tapnowTools(true)])
    expect(a).toMatchObject(tools)
    expect(b).toEqual(a)
    expect(await tapnowTools()).toEqual(a)
    expect(requests.filter(r => r.method === 'tools/list')).toHaveLength(2)
    expect(requests.filter(r => r.method === 'tools/call')).toHaveLength(0)
    expect(requests.filter(r => r.method).every(r => r.url === oauth.resource &&
      new Headers(r.init.headers).get('Authorization') === 'Bearer first-access')).toBe(true)
    const { identity } = await tapnowAccount()
    await tapnowLogin('media')
    await expect(tapnowCall('submit', {}, { identity })).rejects.toThrow('已变更')
    await tapnowTools()
    expect(requests.filter(r => r.method === 'tools/list')).toHaveLength(4)
    expect(requests.filter(r => r.method === 'tools/call')).toHaveLength(0)
  })
  it('serializes concurrent refresh on 401 during initialization without duplicate tool requests', async () => {
    rejectInit = true
    const [a, b] = await Promise.all([tapnowCall('submit', {}), tapnowCall('catalog', {})])
    expect(a).toEqual(b)
    expect(a.content).toEqual([{ type: 'text', text: 'ok' }])
    expect(requests.filter(r => r.url.endsWith('/token'))).toHaveLength(1)
    expect(requests.filter(r => r.method === 'tools/call')).toHaveLength(2)
    expect((await readTapnowSession())?.tokens.refresh_token).toBe('rotated-refresh')
  })
  it.each([401, 403, 429, 500])('does not replay a generation on HTTP %i or expose response secrets', async status => {
    invoke = async () => json({ error: 'first-access' }, status)
    await expect(tapnowCall('submit', {})).rejects.toThrow(/^((?!first-access).)*TapNow((?!first-access).)*$/)
    expect(requests.filter(r => r.method === 'tools/call')).toHaveLength(1)
  })
  it('never restores a disconnected account when a refresh result arrives late', async () => {
    await saveTapnowSession({ ...(await readTapnowSession())!, expiresAt: 0 })
    let finish!: (res: Response) => void
    refresh = () => new Promise(resolve => { finish = resolve })
    const pending = tapnowCall('submit', {}).catch(() => 'stopped')
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    await tapnowDisconnect()
    finish(json(token('late')))
    expect(await pending).toBe('stopped')
    expect(await readTapnowSession()).toBeUndefined()
    expect(requests.some(r => r.method === 'tools/call')).toBe(false)
  })
  it('does not overwrite a different session while encrypting a refreshed token', async () => {
    await saveTapnowSession({ ...(await readTapnowSession())!, expiresAt: 0 })
    let finish!: (buffer: Buffer) => void
    mocks.encrypt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = tapnowCall('submit', {}).catch(() => 'stopped')
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const file = path.join(root, 'tapnow-mcp.json')
    const replacement = JSON.stringify({ version: 1, encrypted: Buffer.from('different-session').toString('base64') })
    fs.writeFileSync(file, replacement)
    finish(Buffer.from('late-session'))
    expect(await pending).toBe('stopped')
    expect(fs.readFileSync(file, 'utf8')).toBe(replacement)
    expect(requests.some(r => r.method === 'tools/call')).toBe(false)
  })
  it('does not submit when pre-cancelled', async () => {
    await expect(tapnowCall('submit', {}, { signal: AbortSignal.abort() })).rejects.toThrow('取消')
    expect(requests).toHaveLength(0)
  })
})
