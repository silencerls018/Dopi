import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installMcp } from './mcpConfig'
import { verifyMcp, verifyMcpTemplate } from './mcpVerify'
import { SERVER_INFO } from './mcpVersions'

let homeDir = ''
let trustedApp = ''
vi.mock('electron', () => ({
  app: { getAppPath: () => trustedApp, getPath: () => homeDir, isPackaged: false },
}))
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, default: { ...actual, homedir: () => homeDir }, homedir: () => homeDir }
})

beforeEach(() => {
  homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-mcpverify-'))
  trustedApp = path.join(homeDir, 'trusted Dopi.mjs')
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(homeDir, { recursive: true, force: true })
})

/** Node is the test executable. Only the fixture at the exact app path is trusted. */
function fixture(mode = 'normal') {
  fs.writeFileSync(trustedApp, [
    'import readline from "node:readline"',
    'const mode = ' + JSON.stringify(mode),
    'const serverInfo = ' + JSON.stringify(SERVER_INFO),
    'if (mode === "early") process.exit(3)',
    'if (process.env.OXLYC_MCP_STDIO !== "1") process.exit(4)',
    'const send = value => process.stdout.write(JSON.stringify(value) + "\\n")',
    'const rpc = (id, result) => send({ jsonrpc:"2.0", id, result })',
    'let initialized = false',
    'readline.createInterface({ input: process.stdin }).on("line", line => {',
    '  const m = JSON.parse(line)',
    '  if (m.method === "initialize") {',
    '    if (mode === "out-of-order") return rpc(2, { tools: [] })',
    '    if (mode === "malformed") return send(null)',
    '    if (mode === "wrong-server") serverInfo.name = "unknown"',
    '    if (mode === "error") return send({ jsonrpc:"2.0", id: 1, error: { code: -32602 } })',
    '    rpc(m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo })',
    '  } else if (m.method === "notifications/initialized") { initialized = true }',
    '  else if (m.method === "tools/list" && initialized) {',
    '    const tools = [{ name: "oxlyc_read_canvas", inputSchema: { type: "object" } }]',
    '    if (process.env.DOPI_MCP_PROFILE === "canvas") tools.push({ name: "oxlyc_list_models", inputSchema: { type: "object" } })',
    '    if (process.env.DOPI_MCP_READ_ONLY === "1" && mode !== "unsafe") for (const t of tools) t.annotations = { readOnlyHint: true }',
    '    if (mode === "duplicate") tools.push(tools[0])',
    '    rpc(m.id, mode === "missing-tools" ? {} : { tools })',
    '  }',
    '})',
  ].join('\n'))
}

describe('capabilityCore/mcpVerify', () => {
  it('probes the built-in template before installation and ignores inherited policy flags', async () => {
    fixture()
    vi.stubEnv('DOPI_MCP_PROFILE', 'canvas')
    vi.stubEnv('DOPI_MCP_READ_ONLY', '1')
    expect(await verifyMcpTemplate({ readOnly: false, canvasProfile: false }))
      .toMatchObject({ ok: true, toolCount: 1, stale: false })
    expect(await verifyMcpTemplate({ readOnly: true, canvasProfile: true }))
      .toMatchObject({ ok: true, toolCount: 2, stale: false })
    expect(fs.readdirSync(homeDir)).toEqual([path.basename(trustedApp)])
  })

  it('uses the requested template policy even if an unrelated client has a different registration', async () => {
    fixture('unsafe')
    const target = path.join(homeDir, '.claude.json')
    const original = JSON.stringify({ mcpServers: { oxlyc: { command: 'obsolete' } } })
    fs.writeFileSync(target, original)
    vi.stubEnv('DOPI_MCP_READ_ONLY', '1')
    expect(await verifyMcpTemplate({ readOnly: false, canvasProfile: true })).toMatchObject({ ok: true, toolCount: 2 })
    expect(await verifyMcpTemplate({ readOnly: true, canvasProfile: false }))
      .toMatchObject({ ok: false, reason: 'handshake-failed', stale: false })
    expect(fs.readFileSync(target, 'utf8')).toBe(original)
    expect(fs.existsSync(target + '.oxlyc-backup')).toBe(false)
  })

  it('rejects missing flags, non-booleans and launcher overrides before spawning a template', async () => {
    const policy = { readOnly: true, canvasProfile: true }
    const marker = path.join(homeDir, 'started')
    fs.writeFileSync(trustedApp, 'import fs from "node:fs";fs.writeFileSync(' + JSON.stringify(marker) + ', "started")')
    for (const invalid of [null, undefined, [], 'codex', {}, { readOnly: false }, { canvasProfile: false },
      { ...policy, readOnly: '1' }, { ...policy, canvasProfile: 1 },
      { ...policy, command: 'node' }, { ...policy, args: [] }, { ...policy, env: {} }]) {
      await expect(verifyMcpTemplate(invalid)).rejects.toThrow('布尔值')
    }
    expect(fs.existsSync(marker)).toBe(false)
  })

  it('does not start a process when the client has no registration', async () => {
    expect(await verifyMcp()).toMatchObject({ ok: false, reason: 'not-installed' })
  })

  it.each(['claude', 'cursor', 'codex'] as const)('only probes the trusted %s launcher and requested policy', async client => {
    fixture()
    vi.stubEnv('DOPI_MCP_PROFILE', 'canvas')
    installMcp(client)
    expect(await verifyMcp(client)).toMatchObject({ ok: true, reason: 'ok', toolCount: 1, stale: false })
    installMcp(client, { readOnly: true, canvasProfile: true })
    expect(await verifyMcp(client)).toMatchObject({ ok: true, reason: 'ok', toolCount: 2, stale: false })
  })

  it.each(['command', 'args', 'arg-type', 'extra-env', 'profile', 'stdio', 'malformed-env'])(
    'refuses stale or untrusted JSON %s without executing anything or modifying the file', async mode => {
      const marker = path.join(homeDir, 'started')
      const other = path.join(homeDir, 'old.mjs')
      for (const file of [trustedApp, other])
        fs.writeFileSync(file, 'import fs from "node:fs";fs.writeFileSync(' + JSON.stringify(marker) + ', "started")')
      const target = installMcp().configPath
      const config = JSON.parse(fs.readFileSync(target, 'utf8'))
      const entry = config.mcpServers.oxlyc
      if (mode === 'command') entry.command = 'node'
      if (mode === 'args') entry.args = [other]
      if (mode === 'arg-type') entry.args.push(false)
      if (mode === 'extra-env') entry.env.EXTRA = 'old'
      if (mode === 'profile') entry.env.DOPI_MCP_PROFILE = 'unknown'
      if (mode === 'stdio') delete entry.env.OXLYC_MCP_STDIO
      if (mode === 'malformed-env') entry.env.BAD = false
      const previous = JSON.stringify(config)
      fs.writeFileSync(target, previous)
      expect(await verifyMcp()).toMatchObject({ ok: false, reason: 'spawn-failed', stale: true })
      expect(fs.existsSync(marker)).toBe(false)
      expect(fs.readFileSync(target, 'utf8')).toBe(previous)
    })

  it('does not treat a partially parsed TOML argument list as an exact match', async () => {
    fixture()
    const target = installMcp('codex').configPath
    const text = fs.readFileSync(target, 'utf8').replace(/^args = (.*)\]$/m, "$1, '--other']")
    fs.writeFileSync(target, text)
    expect(await verifyMcp('codex')).toMatchObject({ ok: false, stale: true })
  })

  it.each(['early', 'out-of-order', 'malformed', 'wrong-server', 'missing-tools', 'error', 'duplicate', 'unsafe'])(
    'handles invalid probe results and closed pipes (%s)', async mode => {
      fixture(mode)
      installMcp('claude', { readOnly: true, canvasProfile: false })
      expect(await verifyMcp()).toMatchObject({ ok: false, reason: 'handshake-failed', stale: false })
    })
})
