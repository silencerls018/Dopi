import { uiText } from '../i18n/uiText'
import { randomBytes } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { shell } from 'electron'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import {
  LIBTV_MCP_URL, clearLibtvMcpCredentials, libtvMcpEnabled, readLibtvMcpCredentials,
  saveLibtvMcpCredentials, setLibtvMcpEnabled, type LibtvMcpCredentials,
} from './libtvMcpStore'

const SCOPES = 'libtv:account:read libtv:project:read libtv:project:write libtv:media:write libtv:task:write libtv:export:write'
let epoch = 0
let cancelLogin: (() => void) | undefined
let loginPending: Promise<{ ok: boolean; message: string }> | undefined
let refreshPending: Promise<string> | undefined
let toolCache: { epoch: number; expiresAt: number; tools: Tool[] } | undefined
export function libtvMcpAuthorizationVersion(): number { return epoch }

/** Credentials may only be sent to the configured official MCP origin. */
export function assertLibtvMcpUrl(raw: string | URL): URL {
  const url = new URL(String(raw))
  if (url.origin !== 'https://mcp.liblib.tv' || url.username || url.password) throw new Error('Invalid LibTV MCP origin')
  return url
}

export const libtvMcpFetch: typeof fetch = async (input, init) => {
  assertLibtvMcpUrl(input instanceof Request ? input.url : input)
  return fetch(input, { ...init, redirect: 'error', signal: init?.signal ?? AbortSignal.timeout(30_000) })
}

function providerFor(data: LibtvMcpCredentials, options: {
  epoch: number; state?: string; signal?: AbortSignal; redirect?: (url: URL) => Promise<void>; persist?: boolean
}): OAuthClientProvider {
  let verifier = ''
  const check = () => { if (epoch !== options.epoch || options.signal?.aborted) throw new Error('LibTV authorization cancelled') }
  const save = () => { check(); if (options.persist) return saveLibtvMcpCredentials(data, check) }
  return {
    get redirectUrl() { return data.redirectUrl },
    get clientMetadata() { return {
      client_name: 'Dopi LibTV', redirect_uris: [data.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_post', scope: SCOPES,
    } },
    state: () => options.state ?? '',
    clientInformation: () => data.client,
    saveClientInformation: client => { check(); data.client = client; return save() },
    tokens: () => data.tokens,
    saveTokens: tokens => {
      check()
      data.tokens = { ...tokens, refresh_token: tokens.refresh_token ?? data.tokens?.refresh_token }
      data.expiresAt = typeof tokens.expires_in === 'number' ? Date.now() + tokens.expires_in * 1000 : undefined
      return save()
    },
    saveCodeVerifier: value => { check(); verifier = value },
    codeVerifier: () => { check(); if (!verifier) throw new Error('Missing PKCE verifier'); return verifier },
    redirectToAuthorization: async url => {
      check(); assertLibtvMcpUrl(url)
      if (!options.redirect) throw new Error('LibTV MCP requires sign-in')
      await options.redirect(url)
    },
    invalidateCredentials: scope => {
      check()
      if (scope === 'all' || scope === 'client') data.client = undefined
      if (scope === 'all' || scope === 'tokens') { data.tokens = undefined; data.expiresAt = undefined }
      if (scope === 'all' || scope === 'verifier') verifier = ''
      return save()
    },
  }
}

/** Refresh is serialized so concurrent Agent requests cannot rotate the same refresh token twice. */
export function getLibtvMcpAccessToken(force = false): Promise<string> {
  if (refreshPending) return refreshPending
  const data = readLibtvMcpCredentials()
  if (!data?.tokens?.access_token) return Promise.reject(new Error('LibTV MCP requires sign-in'))
  if (!force && (data.expiresAt === undefined || data.expiresAt > Date.now() + 60_000)) return Promise.resolve(data.tokens.access_token)
  const currentEpoch = epoch
  refreshPending = (async () => {
    const { auth } = await import('@modelcontextprotocol/sdk/client/auth.js')
    if (currentEpoch !== epoch) throw new Error('LibTV authorization changed')
    const result = await auth(providerFor(data, { epoch: currentEpoch, persist: true }), {
      serverUrl: LIBTV_MCP_URL, scope: SCOPES, fetchFn: libtvMcpFetch,
    })
    if (result !== 'AUTHORIZED' || !data.tokens?.access_token || epoch !== currentEpoch) throw new Error('LibTV MCP requires sign-in')
    return data.tokens.access_token
  })().finally(() => { refreshPending = undefined })
  return refreshPending
}

export type LibtvMcpStatus = {
  enabled: boolean; authorized: boolean; connected: boolean; pending: boolean; toolCount: number; message: string
}

export async function libtvMcpStatus(): Promise<LibtvMcpStatus> {
  const base: LibtvMcpStatus = { enabled: libtvMcpEnabled(), authorized: !!readLibtvMcpCredentials()?.tokens?.access_token, connected: false, pending: !!loginPending, toolCount: 0, message: '' }
  if (!base.authorized || !base.enabled) return { ...base,
    message: base.enabled && !base.authorized ? uiText('libtvMcpAuthorizationExpiredAuthorizeAgainRegularBot') : '' }
  try {
    const tools = await getLibtvMcpTools(true)
    return { ...base, connected: true, toolCount: tools.length }
  } catch {
    return { ...base, message: uiText('libtvMcpConnectionCheckFailedCheckYourConnection') }
  }
}

/** Fetch official schemas; only explicitly read-only tools are exempt from confirmation. */
export async function getLibtvMcpTools(force = false): Promise<Tool[]> {
  if (!force && toolCache?.epoch === epoch && toolCache.expiresAt > Date.now()) return toolCache.tools
  const currentEpoch = epoch
  const [{ Client }, { StreamableHTTPClientTransport: Transport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/streamableHttp.js'),
  ])
  if (currentEpoch !== epoch) throw new Error('LibTV authorization changed')
  const client = new Client({ name: 'oxlyc-libtv-check', version: '1.0.0' })
  let transport: StreamableHTTPClientTransport | undefined
  try {
    transport = new Transport(new URL(LIBTV_MCP_URL), {
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers)
        headers.set('Authorization', `Bearer ${await getLibtvMcpAccessToken()}`)
        let response = await libtvMcpFetch(input, { ...init, headers })
        if (response.status === 401) {
          await response.body?.cancel()
          headers.set('Authorization', `Bearer ${await getLibtvMcpAccessToken(true)}`)
          response = await libtvMcpFetch(input, { ...init, headers })
        }
        return response
      },
    })
    await client.connect(transport, { timeout: 20_000 })
    const tools: Tool[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await client.listTools(cursor ? { cursor } : {}, { timeout: 20_000 })
      tools.push(...page.tools)
      cursor = page.nextCursor
      if (cursor) {
        if (seen.has(cursor) || seen.size >= 100) throw new Error('Invalid LibTV tool pagination')
        seen.add(cursor)
      }
    } while (cursor)
    if (currentEpoch !== epoch) throw new Error('LibTV authorization changed')
    toolCache = { epoch, expiresAt: Date.now() + 5 * 60_000, tools }
    return tools
  } finally {
    await transport?.terminateSession().catch(() => undefined)
    await client.close().catch(() => undefined)
  }
}

export function libtvMcpLoginStart(): Promise<{ ok: boolean; message: string }> {
  if (loginPending) return loginPending
  loginPending = login().finally(() => { loginPending = undefined; cancelLogin = undefined })
  return loginPending
}

async function login(): Promise<{ ok: boolean; message: string }> {
  const currentEpoch = ++epoch
  const controller = new AbortController()
  const state = randomBytes(32).toString('base64url')
  let resolveCode: (code: string) => void = () => undefined
  let rejectCode: (error: Error) => void = () => undefined
  const code = new Promise<string>((resolve, reject) => { resolveCode = resolve; rejectCode = reject })
  // Attach immediately: cancelling while discovery is in flight must not create an unhandled rejection.
  void code.catch(() => undefined)
  let consumed = false
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (req.method !== 'GET' || url.pathname !== '/callback' || url.searchParams.get('state') !== state || consumed) {
      res.writeHead(400); res.end('Invalid authorization callback'); return
    }
    const value = url.searchParams.get('code')
    if (!value && !url.searchParams.has('error')) { res.writeHead(400); res.end('Missing code'); return }
    consumed = true
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'" })
    res.end('<p>授权响应已收到，请返回 Dopi 查看连接结果。</p>')
    if (value) resolveCode(value)
    else rejectCode(new Error('Authorization declined'))
  })
  const stop = () => { controller.abort(); rejectCode(new Error('Authorization cancelled')); server.closeAllConnections(); server.close() }
  cancelLogin = stop
  const timer = setTimeout(stop, 5 * 60_000)
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    const data: LibtvMcpCredentials = { redirectUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback` }
    const provider = providerFor(data, { epoch: currentEpoch, state, signal: controller.signal, redirect: async url => { await shell.openExternal(url.toString()) } })
    const fetchFn: typeof fetch = (input, init) => libtvMcpFetch(input, { ...init, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]) })
    const { auth } = await import('@modelcontextprotocol/sdk/client/auth.js')
    controller.signal.throwIfAborted()
    const result = await auth(provider, { serverUrl: LIBTV_MCP_URL, scope: SCOPES, fetchFn })
    if (result === 'REDIRECT') {
      await auth(provider, { serverUrl: LIBTV_MCP_URL, authorizationCode: await code, scope: SCOPES, fetchFn })
    }
    if (!data.tokens?.access_token || epoch !== currentEpoch || controller.signal.aborted) throw new Error('Authorization cancelled')
    const check = () => {
      if (epoch !== currentEpoch || controller.signal.aborted) throw new Error('Authorization cancelled')
    }
    await saveLibtvMcpCredentials(data, check)
    check()
    setLibtvMcpEnabled(true)
    return { ok: true, message: uiText('libtvMcpAuthorizedCliSignInIsUnchanged') }
  } catch {
    return { ok: false, message: controller.signal.aborted ? uiText('libtvMcpAuthorizationWasCancelledOrTimedOut') : uiText('libtvMcpAuthorizationIsIncompleteTryAgain') }
  } finally {
    clearTimeout(timer); server.closeAllConnections(); server.close()
  }
}

export function libtvMcpCancelLogin(): void { cancelLogin?.() }
export function libtvMcpLogout(): void {
  epoch++
  cancelLogin?.()
  clearLibtvMcpCredentials()
}
