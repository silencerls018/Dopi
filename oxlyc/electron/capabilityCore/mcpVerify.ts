// Opening the connection panel triggers this check automatically. Client files are
// untrusted, so probe only the exact launcher generated for this Dopi installation.
import { spawn } from 'node:child_process'
import { mcpProbeEntry, mcpTemplateEntry, type McpClientKey, type McpServerEntry } from './mcpConfig'
import { isRecord, LEGACY_VERSIONS, SERVER_INFO } from './mcpVersions'

export type McpVerifyReason = 'ok' | 'not-installed' | 'command-missing' | 'spawn-failed' | 'timeout' | 'handshake-failed'
export type McpVerifyResult = {
  ok: boolean
  reason: McpVerifyReason
  latencyMs: number | null
  toolCount: number | null
  stale: boolean
  detail: string
}

const HANDSHAKE_TIMEOUT_MS = 15_000
const MAX_PROBE_OUTPUT = 2 * 1024 * 1024
const PROBE_PROTOCOL_VERSION = LEGACY_VERSIONS[0]

function fail(reason: McpVerifyReason, stale = false, detail = ''): McpVerifyResult {
  return { ok: false, reason, latencyMs: null, toolCount: null, stale, detail: detail.slice(0, 400) }
}

function probeEnvironment(policy: Record<string, string> = {}) {
  // Preserve the desktop's own profile and OS variables. Never inherit a switch
  // that could change the launcher, override the requested mode or grant spend.
  const omit = new Set(['NODE_OPTIONS', 'NODE_PATH', 'ELECTRON_RUN_AS_NODE', 'OXLYC_LOOP_SPEND_OK',
    'OXLYC_MCP_STDIO', 'DOPI_MCP_READ_ONLY', 'DOPI_MCP_PROFILE'])
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !omit.has(key.toUpperCase()))),
    ...policy,
  }
}

function validTools(tools: unknown, readOnly: boolean): tools is unknown[] {
  if (!Array.isArray(tools) || !tools.length) return false
  const names = new Set<string>()
  for (const tool of tools) {
    if (!isRecord(tool) || typeof tool.name !== 'string' || !tool.name.startsWith('oxlyc_') ||
        names.has(tool.name) || !isRecord(tool.inputSchema) || tool.inputSchema.type !== 'object') return false
    if (readOnly && (!isRecord(tool.annotations) || tool.annotations.readOnlyHint !== true)) return false
    names.add(tool.name)
  }
  return names.has('oxlyc_read_canvas')
}

export async function verifyMcp(client?: string): Promise<McpVerifyResult> {
  const entry = mcpProbeEntry(client)
  if (!entry) return fail('not-installed')
  if (entry === 'stale') return fail('spawn-failed', true, 'Launcher does not match the current Dopi configuration.')
  return probeLauncher(entry)
}

/** Verifies the built-in stdio server. This never reads or installs a client's configuration. */
export async function verifyMcpTemplate(policy: unknown): Promise<McpVerifyResult> {
  return probeLauncher(mcpTemplateEntry(policy))
}

function probeLauncher(entry: McpServerEntry): Promise<McpVerifyResult> {
  return new Promise<McpVerifyResult>(resolve => {
    const started = Date.now()
    let settled = false
    let stdout = ''
    let outputSize = 0
    let expectedId = 1
    let child: ReturnType<typeof spawn>
    const done = (result: McpVerifyResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { child?.kill() } catch { /* Already exited. */ }
      resolve(result)
    }
    const timer = setTimeout(() => done(fail('timeout')), HANDSHAKE_TIMEOUT_MS)
    const invalid = () => done(fail('handshake-failed'))
    try {
      child = spawn(entry.command, entry.args, {
        env: probeEnvironment(entry.env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch {
      done(fail('spawn-failed'))
      return
    }
    child.on('error', error => done(fail((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'command-missing' : 'spawn-failed')))
    child.on('close', invalid)
    // A child exiting before accepting initialize may emit an asynchronous EPIPE
    // even after settlement. Keep the error listeners for the stream lifetime.
    child.stdin?.on('error', invalid)
    child.stdout?.on('error', invalid)
    child.stderr?.on('error', invalid)
    child.stderr?.resume()

    const send = (message: unknown) => {
      if (settled) return
      try {
        if (!child.stdin?.writable) return invalid()
        child.stdin.write(JSON.stringify(message) + '\n')
      } catch { invalid() }
    }
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      if (settled) return
      outputSize += Buffer.byteLength(chunk)
      if (outputSize > MAX_PROBE_OUTPUT) return invalid()
      const lines = (stdout + chunk).split('\n')
      stdout = lines.pop() ?? ''
      for (const line of lines) {
        if (settled) return
        if (!line.trim()) continue
        let message: unknown
        try { message = JSON.parse(line) } catch { return invalid() }
        if (!isRecord(message) || message.jsonrpc !== '2.0' || message.id !== expectedId ||
            'error' in message || 'method' in message || !isRecord(message.result)) return invalid()
        const result = message.result
        if (expectedId === 1) {
          if (result.protocolVersion !== PROBE_PROTOCOL_VERSION || !isRecord(result.serverInfo) ||
              result.serverInfo.name !== SERVER_INFO.name || typeof result.serverInfo.version !== 'string' ||
              !isRecord(result.capabilities) || !isRecord(result.capabilities.tools)) return invalid()
          expectedId = 2
          send({ jsonrpc: '2.0', method: 'notifications/initialized' })
          send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
        } else {
          if (!validTools(result.tools, entry.env?.DOPI_MCP_READ_ONLY === '1')) return invalid()
          done({ ok: true, reason: 'ok', latencyMs: Date.now() - started, toolCount: result.tools.length, stale: false, detail: '' })
        }
      }
    })
    send({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: PROBE_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'oxlyc-verify', version: '1.0' } },
    })
  })
}

export type { McpClientKey }
