import { randomBytes, randomUUID } from 'node:crypto'
import http from 'node:http'
import { shell } from 'electron'
import {
  discoverAuthorizationServerMetadata, discoverOAuthProtectedResourceMetadata, exchangeAuthorization,
  refreshAuthorization, registerClient, startAuthorization,
} from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import {
  assertTapnowStorage, readTapnowSession, saveTapnowSession, clearTapnowSession, detachTapnowSession, tapnowStorageError,
  type TapnowSite, type TapnowSession,
} from './tapnowStore'
import { withTapnowClient } from './tapnowClient'

export type { TapnowSite }
export { tapnowStorageError }
const SCOPE = 'mcp.tools.invoke mcp.tools.read'
const EXPIRED = 'TapNow 授权已失效，请重新连接。'
const CHANGED = 'TapNow 连接已变更，请重新确认当前账号。'
const resourceFor = (site: TapnowSite) => new URL('https://mcp.tapnow.' + site + '/api/agent-gateway/mcp/general/mcp')
const issuerFor = (site: TapnowSite) => 'https://oauth.tapnow.' + site
const expiry = (tokens: OAuthTokens) => typeof tokens.expires_in === 'number' ? Date.now() + tokens.expires_in * 1000 : undefined
let active = new AbortController()
let login: { site: TapnowSite; controller: AbortController; promise: Promise<void> } | undefined
let refresh: { identity: string; promise: Promise<string> } | undefined
let catalog: { identity: string; expires: number; tools: Tool[] } | undefined
let listing: { identity: string; promise: Promise<Tool[]> } | undefined

export async function tapnowAccount() {
  const session = await readTapnowSession()
  return { connected: !!session, site: session?.site ?? login?.site ?? 'media', identity: session?.identity ?? '', pending: !!login }
}

function changeAccount() {
  const previous = active
  active = new AbortController()
  refresh = undefined
  catalog = undefined
  listing = undefined
  previous.abort()
}

async function requireSession(identity?: string, checkDisk = false): Promise<TapnowSession> {
  const session = await readTapnowSession(checkDisk)
  if (!session) throw new Error(tapnowStorageError() || '请先在账号设置中连接 TapNow。')
  if (identity !== undefined && session.identity !== identity) throw new Error(CHANGED)
  return session
}

// TapNow hosts its authorization server separately. Never let SDK discovery fall
// back to the MCP origin or follow redirects containing the authorization code.
async function discover(site: TapnowSite, signal: AbortSignal) {
  const resource = resourceFor(site)
  const issuer = issuerFor(site)
  const resourceMetadataUrl = new URL('/.well-known/oauth-protected-resource' + resource.pathname, resource)
  const fetchFn: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.href !== resourceMetadataUrl.href && (url.origin !== issuer || url.username || url.password)) {
      throw new Error('TapNow 授权地址校验失败。')
    }
    return fetch(input, { ...init, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]) })
  }
  const protectedResource = await discoverOAuthProtectedResourceMetadata(resource, { resourceMetadataUrl }, fetchFn)
  if (protectedResource.resource !== resource.href || !protectedResource.authorization_servers?.includes(issuer)) {
    throw new Error('TapNow 授权服务不匹配。')
  }
  const metadata = await discoverAuthorizationServerMetadata(issuer, { fetchFn })
  if (!metadata || metadata.issuer !== issuer ||
      ![metadata.authorization_endpoint, metadata.registration_endpoint, metadata.token_endpoint].every(endpoint => {
        if (!endpoint) return false
        const url = new URL(endpoint)
        return url.origin === issuer && !url.username && !url.password
      })) throw new Error('TapNow 授权端点不匹配。')
  return { metadata, issuer, resource, fetchFn }
}

async function authorize(site: TapnowSite, controller: AbortController): Promise<void> {
  const { signal } = controller
  await assertTapnowStorage()
  if (signal.aborted) throw new Error('TapNow 授权已取消或超时。')
  const state = randomBytes(32).toString('base64url')
  let resolveCode!: (value: string) => void
  let rejectCode!: (error: Error) => void
  const code = new Promise<string>((resolve, reject) => { resolveCode = resolve; rejectCode = reject })
  void code.catch(() => undefined)
  let consumed = false
  let callback: URL | undefined
  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('Content-Security-Policy', "default-src 'none'")
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Connection', 'close')
    const raw = req.url || '/'
    const url = callback && URL.canParse(raw, callback) ? new URL(raw, callback) : undefined
    const params = url?.searchParams
    if (consumed || signal.aborted || req.method !== 'GET' || !callback || req.headers.host !== callback.host ||
        !url || url.origin !== callback.origin || url.pathname !== callback.pathname ||
        !params || params.get('state') !== state || params.getAll('state').length !== 1 ||
        (params.has('iss') && params.get('iss') !== issuerFor(site)) ||
        (!params.has('error') && (!params.get('code') || params.getAll('code').length !== 1))) {
      res.writeHead(400).end('无效的授权回调。'); return
    }
    consumed = true
    res.end('已收到 TapNow 授权响应，请返回 DOPI 查看连接结果。')
    if (params.has('error')) rejectCode(new Error('declined'))
    else resolveCode(params.get('code')!)
  })
  signal.addEventListener('abort', () => rejectCode(new Error('cancelled')), { once: true })
  const timer = setTimeout(() => controller.abort(), 5 * 60_000)
  let stage = '无法连接 TapNow 授权服务，请检查网络和所选站点。'
  try {
    const { issuer, metadata, resource, fetchFn } = await discover(site, signal)
    signal.throwIfAborted()
    stage = '无法启动本机 TapNow 授权回调，请检查本机网络权限。'
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error()
    callback = new URL('http://127.0.0.1:' + address.port + '/callback')
    stage = 'TapNow 客户端注册失败，请检查所选站点或稍后重试。'
    const client = await registerClient(issuer, { metadata, fetchFn, scope: SCOPE, clientMetadata: {
      client_name: 'DOPI', redirect_uris: [callback.href], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
    } })
    const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
      metadata, clientInformation: client, redirectUrl: callback, state, scope: SCOPE, resource,
    })
    signal.throwIfAborted()
    stage = '无法打开 TapNow 授权页，请检查默认浏览器。'
    await shell.openExternal(authorizationUrl.href)
    stage = '你未同意本次 TapNow 授权。'
    const authorizationCode = await code
    signal.throwIfAborted()
    stage = '未能完成 TapNow 授权，请重新连接。'
    const tokens = await exchangeAuthorization(issuer, {
      metadata, clientInformation: client, authorizationCode, codeVerifier, redirectUri: callback, resource, fetchFn,
    })
    signal.throwIfAborted()
    if (!tokens.access_token) throw new Error()
    stage = '无法加密保存 TapNow 连接，请检查系统安全存储和设置目录权限。'
    await saveTapnowSession({ client, tokens, site, expiresAt: expiry(tokens), identity: randomUUID(),
      revocationEndpoint: 'revocation_endpoint' in metadata ? metadata.revocation_endpoint : undefined }, signal)
    changeAccount()
  } catch {
    throw new Error(signal.aborted ? 'TapNow 授权已取消或超时。' : stage)
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
  }
}

export function tapnowLogin(site: TapnowSite): Promise<void> {
  if (site !== 'media' && site !== 'ai') return Promise.reject(new Error('请选择有效的 TapNow 站点。'))
  if (login) return login.site === site ? login.promise : Promise.reject(new Error('请先取消进行中的 TapNow 授权。'))
  const controller = new AbortController()
  const promise = authorize(site, controller).finally(() => { if (login?.controller === controller) login = undefined })
  login = { site, controller, promise }
  return promise
}

export function tapnowCancelLogin(): void {
  login?.controller.abort()
  login = undefined
}

export async function tapnowDisconnect(): Promise<void> {
  tapnowCancelLogin()
  changeAccount()
  let previous: TapnowSession | undefined
  try { previous = await detachTapnowSession() } catch { throw new Error('无法移除本机 TapNow 授权，请检查设置目录的权限。') }
  // Local disconnect must remain effective offline. A public client can also
  // revoke its refresh token (or access token) using the advertised endpoint.
  if (!previous?.revocationEndpoint || previous.client.client_secret) return
  try {
    const url = new URL(previous.revocationEndpoint)
    if (url.origin !== issuerFor(previous.site) || url.username || url.password) return
    const { refresh_token, access_token } = previous.tokens
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3_000),
      body: new URLSearchParams({ client_id: previous.client.client_id, token: refresh_token || access_token,
        token_type_hint: refresh_token ? 'refresh_token' : 'access_token' }),
    })
    await response.body?.cancel()
  } catch { /* The local encrypted session has already been removed. */ }
}

function expireIfCurrent(session: TapnowSession): never {
  if (clearTapnowSession(session)) changeAccount()
  throw new Error(EXPIRED)
}

async function tokenFor(identity: string, rejected?: string): Promise<string> {
  const { signal } = active
  const session = await requireSession(identity)
  signal.throwIfAborted()
  if (refresh?.identity === identity) return refresh.promise
  if (rejected !== session.tokens.access_token && (session.expiresAt === undefined || session.expiresAt > Date.now() + 45_000)) {
    return session.tokens.access_token
  }
  const promise = (async () => {
    if (!session.tokens.refresh_token) return expireIfCurrent(session)
    const { issuer, metadata, resource, fetchFn } = await discover(session.site, signal)
    const tokens = await refreshAuthorization(issuer, {
      metadata, clientInformation: session.client, refreshToken: session.tokens.refresh_token, resource, fetchFn,
    }).catch((error: unknown) => {
      const code = (error as { errorCode?: string })?.errorCode
      if (code === 'invalid_grant' || code === 'invalid_client' || code === 'unauthorized_client') return expireIfCurrent(session)
      throw error
    })
    signal.throwIfAborted()
    if (!tokens.access_token) throw new Error(CHANGED)
    await saveTapnowSession({ ...session, tokens, expiresAt: expiry(tokens) }, signal, session)
    return tokens.access_token
  })().finally(() => { if (refresh?.promise === promise) refresh = undefined })
  refresh = { identity, promise }
  return promise
}

async function connection(identity?: string) {
  const { signal } = active
  const session = await requireSession(identity, true)
  signal.throwIfAborted()
  return { identity: session.identity, resource: resourceFor(session.site), signal,
    token: (rejected?: string) => tokenFor(session.identity, rejected) }
}

export async function tapnowTools(force = false): Promise<Tool[]> {
  const current = await connection()
  const { identity } = current
  if (!force && catalog?.identity === identity && catalog.expires > Date.now()) return catalog.tools
  if (listing?.identity === identity) return listing.promise
  const promise = withTapnowClient(current, 'read', async client => {
    const tools: Tool[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await client.listTools(cursor ? { cursor } : {}, { timeout: 25_000, signal: current.signal })
      tools.push(...page.tools)
      cursor = page.nextCursor
      if (cursor) {
        if (seen.has(cursor) || seen.size >= 100) throw new Error('Duplicate cursor')
        seen.add(cursor)
      }
    } while (cursor)
    await requireSession(identity)
    catalog = { identity, tools, expires: Date.now() + 5 * 60_000 }
    return tools
  }).finally(() => { if (listing?.promise === promise) listing = undefined })
  listing = { identity, promise }
  return promise
}

type ReadName = 'list_models' | 'get_tapies_balance'
type ReadCall = (name: ReadName, args: Record<string, unknown>) => Promise<CallToolResult>
const isReader = (name: string): name is ReadName => name === 'list_models' || name === 'get_tapies_balance'
const otherQueries = new Set(['estimate_generation_cost', 'get_production_result', 'list_visual_projects', 'tapnow_status'])

/** A single authenticated MCP session for a batch of account/catalog reads. */
export async function withTapnowReader<T>(identity: string, read: (call: ReadCall) => Promise<T>): Promise<T> {
  const current = await connection(identity)
  return withTapnowClient(current, 'read', async client => read(async (name, args) => {
    if (!isReader(name)) throw new Error('无效的 TapNow 查询。')
    current.signal.throwIfAborted()
    return await client.callTool({ name, arguments: args }, undefined,
      { timeout: 30_000, signal: current.signal }) as CallToolResult
  }))
}

export async function tapnowCall(name: string, args: Record<string, unknown>, options?: { signal?: AbortSignal; identity?: string }): Promise<CallToolResult> {
  const current = await connection(options?.identity)
  if (options?.signal) current.signal = AbortSignal.any([current.signal, options.signal])
  const kind = isReader(name) || otherQueries.has(name) ? 'read' : name === 'upload_image' ? 'upload' : 'invoke'
  return withTapnowClient(current, kind, async client => {
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 5 * 60_000, signal: current.signal })
    return result as CallToolResult
  })
}
