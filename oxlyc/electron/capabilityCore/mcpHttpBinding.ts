import type { IncomingMessage, ServerResponse } from 'node:http'
import { LEGACY_VERSIONS, MODERN_VERSION, isMcpId, isModernRequest, unsupportedVersion, validateMcpMessage, type ProtocolProblem } from './mcpVersions'

export type HttpMcpMessage = {
  jsonrpc: '2.0'
  id?: string | number
  method: string
  params?: Record<string, unknown>
}

export function httpError(res: ServerResponse, status: number, error: ProtocolProblem, id?: unknown) {
  if (res.destroyed || res.headersSent) return
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({
    jsonrpc: '2.0',
    ...(isMcpId(id) ? { id } : {}),
    error,
  }))
}

function mismatch(header: string): ProtocolProblem {
  return { code: -32020, message: `Missing or mismatched MCP header: ${header}` }
}

// The sentinel is case-sensitive. Reject non-canonical Base64 and invalid UTF-8
// instead of letting Buffer silently ignore malformed bytes or replace characters.
function validName(header: unknown, value: unknown): boolean {
  if (typeof header !== 'string' || typeof value !== 'string') return false
  if (!header.startsWith('=?base64?') || !header.endsWith('?='))
    return /^[\t -~]*$/.test(header) && header === value
  const encoded = header.slice(9, -2)
  const bytes = Buffer.from(encoded, 'base64')
  return bytes.toString('base64') === encoded && bytes.toString('utf8') === value && Buffer.from(value).equals(bytes)
}

// 2026-07-28 Streamable HTTP, before any dispatch (including the Hermes directory).
// Legacy clients may omit the version and do not mirror names or method headers.
export function validateHttpFrame(req: IncomingMessage, input: unknown): ProtocolProblem | undefined {
  const msg = input as HttpMcpMessage
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.method !== 'string')
    return { code: -32600, message: 'Expected one JSON-RPC request or notification' }
  const version = req.headers['mcp-protocol-version']
  const bodyVersion = (msg.params?._meta as Record<string, unknown> | undefined)?.['io.modelcontextprotocol/protocolVersion']
  if (version !== undefined && (typeof version !== 'string' || req.headersDistinct['mcp-protocol-version']?.length !== 1))
    return mismatch('MCP-Protocol-Version')
  if (typeof version === 'string' && version !== MODERN_VERSION && !LEGACY_VERSIONS.includes(version)) {
    if (bodyVersion !== undefined && version !== bodyVersion) return mismatch('MCP-Protocol-Version')
    return unsupportedVersion(version)
  }
  if (version === MODERN_VERSION || isModernRequest(msg)) {
    if (version === undefined || version !== bodyVersion) return mismatch('MCP-Protocol-Version')
    if (req.headers['mcp-method'] !== msg.method || req.headersDistinct['mcp-method']?.length !== 1 || !/^[!-~]+$/.test(msg.method))
      return mismatch('Mcp-Method')
    const field = msg.method === 'resources/read' ? 'uri'
      : msg.method === 'tools/call' || msg.method === 'prompts/get' ? 'name' : undefined
    if (field && (req.headersDistinct['mcp-name']?.length !== 1 || !validName(req.headers['mcp-name'], msg.params?.[field])))
      return mismatch('Mcp-Name')
    if (!field && req.headers['mcp-name'] !== undefined) return mismatch('Mcp-Name')
  }
  return validateMcpMessage(input)
}

export function httpFrameStatus(code: number | undefined, modern: boolean): number {
  if (!modern || !code) return 200
  if (code === -32601) return 404
  return [-32020, -32021, -32022].includes(code) ? 400 : 200
}
