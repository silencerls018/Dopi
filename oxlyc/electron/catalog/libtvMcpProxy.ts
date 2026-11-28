import type { IncomingMessage, ServerResponse } from 'node:http'
import { once } from 'node:events'
import { verifyToken } from '../capabilityCore/security'
import { getLibtvMcpAccessToken, libtvMcpFetch, libtvMcpAuthorizationVersion } from './libtvMcpAuth'
import { LIBTV_MCP_URL, libtvMcpEnabled, readLibtvMcpCredentials } from './libtvMcpStore'
import { confirmLibtvMcpToolCall } from './libtvMcpConfirmation'

export const LIBTV_MCP_LOCAL_PATH = '/libtv-mcp'

function error(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) { res.destroy(); return }
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message } }))
}

/** Transparent MCP relay: preserve upstream tools, schemas, instructions, sessions and SSE. */
export async function handleLibtvMcpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const localToken = /^Bearer (.+)$/.exec(String(req.headers.authorization || ''))?.[1] || ''
  if (!verifyToken(localToken) || req.headers.origin) { error(res, 401, 'Unauthorized'); return }
  if (!['POST', 'GET', 'DELETE'].includes(req.method || '')) { error(res, 405, 'Method not allowed'); return }
  if (!libtvMcpEnabled()) { error(res, 503, 'LibTV MCP is disabled. Connect it in Dopi model settings.'); return }
  // Report authorization separately from transport failures. Startup also excludes
  // unauthenticated registrations: some MCP SDKs discard HTTP status in RPC errors.
  if (!readLibtvMcpCredentials()) { error(res, 403, 'LibTV MCP requires sign-in. Reconnect it in Dopi model settings.'); return }
  const controller = new AbortController()
  const authorizationVersion = libtvMcpAuthorizationVersion()
  const abort = () => controller.abort()
  res.once('close', abort)
  const timer = setTimeout(abort, 20 * 60_000)
  try {
    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of req) {
      bytes += chunk.length
      if (bytes > 16 * 1024 * 1024) { error(res, 413, 'MCP request too large'); return }
      chunks.push(Buffer.from(chunk))
    }
    const body = req.method === 'POST' ? Buffer.concat(chunks).toString('utf8') : undefined
    if (body) {
      let rpc: { id?: unknown; method?: string; params?: { name?: string; arguments?: unknown } }
      try { rpc = JSON.parse(body) } catch { error(res, 400, 'Invalid JSON-RPC'); return }
      if (!rpc || Array.isArray(rpc) || typeof rpc !== 'object') { error(res, 400, 'Expected one MCP message'); return }
      if (rpc.method === 'tools/call') {
        if (!rpc.params?.name || !await confirmLibtvMcpToolCall(rpc.params.name, rpc.params.arguments, controller.signal)) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id ?? null, result: { isError: true, content: [{ type: 'text', text: 'LibTV operation was not approved. No task was submitted. Do not retry through CLI or another tool.' }] } }))
          return
        }
      }
    }
    const headers = new Headers({ Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' })
    for (const name of ['mcp-session-id', 'mcp-protocol-version', 'last-event-id']) {
      const value = req.headers[name]
      if (typeof value === 'string') headers.set(name, value)
    }
    const send = async (refresh: boolean) => {
      const token = await getLibtvMcpAccessToken(refresh)
      if (!libtvMcpEnabled() || authorizationVersion !== libtvMcpAuthorizationVersion()) throw new Error('LibTV MCP authorization changed')
      headers.set('Authorization', `Bearer ${token}`)
      return libtvMcpFetch(LIBTV_MCP_URL, { method: req.method, headers, body, signal: controller.signal })
    }
    let upstream = await send(false)
    // Only an explicit authentication rejection permits a retry. A timeout must never resubmit a generation.
    if (upstream.status === 401) {
      await upstream.body?.cancel()
      upstream = await send(true)
    }
    if (upstream.status === 401) {
      await upstream.body?.cancel()
      error(res, 403, 'LibTV MCP authorization expired. Reconnect it in Dopi model settings.'); return
    }
    for (const name of ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'retry-after']) {
      const value = upstream.headers.get(name)
      if (value) res.setHeader(name, value)
    }
    res.setHeader('cache-control', 'no-store')
    res.writeHead(upstream.status)
    if (upstream.body) {
      const reader = upstream.body.getReader()
      try {
        while (true) {
          const part = await reader.read()
          if (part.done) break
          if (!res.write(part.value)) await once(res, 'drain', { signal: controller.signal })
        }
      } finally { reader.releaseLock() }
    }
    res.end()
  } catch {
    if (!readLibtvMcpCredentials()) error(res, 403, 'LibTV MCP requires sign-in. Reconnect it in Dopi model settings.')
    else error(res, 503, 'LibTV MCP connection failed. Check its connection in Dopi; do not resubmit a generation until its task status is known.')
  } finally { clearTimeout(timer); res.off('close', abort) }
}
