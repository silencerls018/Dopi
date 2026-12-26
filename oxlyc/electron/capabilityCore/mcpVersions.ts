// The desktop, HTTP adapters and test harness share the wire contract. A modern
// request never inherits an earlier client's capabilities or consent.
export const MODERN_VERSION = '2026-07-28'
export const LEGACY_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
export const SERVER_INFO = { name: 'oxlyc-capability-core', version: '0.2.0' }
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion'
const CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities'
const CLIENT_KEY = 'io.modelcontextprotocol/clientInfo'
export type ProtocolProblem = { code: number; message: string; data?: unknown }

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isMcpId(value: unknown): value is string | number {
  return typeof value === 'string' || Number.isSafeInteger(value)
}

export function isModernRequest(message: unknown): boolean {
  if (!isRecord(message)) return false
  if (message.method === 'server/discover') return true
  const meta = isRecord(message.params) && message.params._meta
  return isRecord(meta) && (VERSION_KEY in meta || CAPABILITIES_KEY in meta || CLIENT_KEY in meta)
}

export function unsupportedVersion(requested: string): ProtocolProblem {
  return { code: -32022, message: 'Unsupported protocol version',
    data: { supported: [MODERN_VERSION, ...LEGACY_VERSIONS], requested } }
}

export function validateMcpMessage(message: unknown): ProtocolProblem | undefined {
  if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || !message.method
    || 'result' in message || 'error' in message || (message.id !== undefined && !isMcpId(message.id))
    || (message.id === undefined && !message.method.startsWith('notifications/'))) {
    return { code: -32600, message: 'Invalid JSON-RPC request' }
  }
  const invalid = (message: string) => ({ code: -32602, message })
  if (message.params !== undefined && !isRecord(message.params)) return invalid('params 必须是对象。')
  const params = message.params ?? {}
  if (params._meta !== undefined && !isRecord(params._meta)) return invalid('_meta 必须是对象。')
  const meta = params._meta ?? {}
  if (isModernRequest(message)) {
    const version = meta[VERSION_KEY]
    if (typeof version !== 'string') return invalid('缺少 _meta.' + VERSION_KEY)
    if (version !== MODERN_VERSION) return unsupportedVersion(version)
    if (!isRecord(meta[CAPABILITIES_KEY])) return invalid('缺少 _meta.' + CAPABILITIES_KEY)
    const client = meta[CLIENT_KEY]
    if (client !== undefined && (!isRecord(client) || typeof client.name !== 'string' || typeof client.version !== 'string'))
      return invalid('clientInfo 需要 name 和 version。')
    if (message.method === 'initialize') return { code: -32601, message: '请使用 server/discover。' }
  }
  if (meta.progressToken !== undefined && !isMcpId(meta.progressToken)) return invalid('progressToken 必须是字符串或整数。')
  if (params.inputResponses !== undefined || params.requestState !== undefined || params.task !== undefined)
    return invalid('此服务没有待恢复的协议请求。请先核对原任务状态，勿重复提交。')
  if (message.method === 'tools/call' && (typeof params.name !== 'string' || !params.name))
    return invalid('缺少工具名称 name。')
  if (message.method === 'tools/call' && params.arguments !== undefined && !isRecord(params.arguments))
    return invalid('工具 arguments 必须是对象。')
  if (message.method === 'notifications/cancelled' && !isMcpId(params.requestId))
    return invalid('取消请求需要 requestId。')
  if (params.cursor !== undefined && message.method.endsWith('/list'))
    return invalid('无效的分页游标。请从第一页重新获取。')
}

export function modernResult(method: string, result: Record<string, unknown>): Record<string, unknown> {
  const cacheable = method === 'server/discover' || method === 'resources/read' || method.endsWith('/list')
  return {
    ...result,
    resultType: 'complete',
    // A local client can change project or turn without changing endpoint.
    ...(cacheable && { ttlMs: 0, cacheScope: 'private' }),
    _meta: { ...(isRecord(result._meta) && result._meta), 'io.modelcontextprotocol/serverInfo': SERVER_INFO },
  }
}
