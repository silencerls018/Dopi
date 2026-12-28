import { describe, expect, it } from 'vitest'
import type { McpInfo } from '../../desktop/mcpBridgeTypes'
import { connectionPlan, initialClient, mcpClients, singleServer } from './canvasMcpClients'

const full = { readOnly: false, canvasProfile: false }
const restricted = { readOnly: true, canvasProfile: true }
function fixture(): McpInfo {
  const client = (key: string) => ({
    installed: false,
    configPath: key,
    policy: full,
    snippet: 'legacy',
    snippets: { standard: key + '-full', canvas: key + '-canvas', readOnly: key + '-read', readOnlyCanvas: key + '-read-canvas' },
  })
  return {
    rpcRunning: true, tokenReady: true,
    server: { command: 'app', args: [] },
    clients: { codex: client('codex'), claude: client('claude'), cursor: client('cursor') },
  }
}

describe('Canvas MCP connections', () => {
  it.each(mcpClients)('uses the complete tool set by default for %s', key => {
    const result = connectionPlan(fixture(), key, null)
    expect(result.policy).toEqual(full)
    expect(result.snippet).toMatch(/-full$/)
    expect(result.format).toBe(key === 'codex' ? 'TOML' : 'JSON')
  })

  it('preserves restrictions on reconnect without inheriting them in a manual client', () => {
    const info = fixture()
    Object.assign(info.clients.claude, { installed: true, policy: restricted })
    expect(initialClient(info)).toBe('claude')
    expect(connectionPlan(info, 'claude', null)).toMatchObject({ policy: restricted, changed: false, snippet: 'claude-read-canvas' })
    expect(connectionPlan(info, 'claude', full)).toMatchObject({ changed: true, snippet: 'claude-full' })
    expect(connectionPlan(info, 'workbuddy', null)).toMatchObject({ installed: false, snippet: 'claude-full', path: undefined })
    expect(connectionPlan(info, 'claude', null).policy).toEqual(restricted)
  })

  it('does not offer a broader template if an older host lacks a policy or a variant', () => {
    const info = fixture()
    info.clients.codex.installed = true
    delete info.clients.codex.policy
    expect(connectionPlan(info, 'codex', null).snippet).toBeUndefined()
    delete info.clients.claude.snippets
    expect(connectionPlan(info, 'qoder', restricted).snippet).toBeUndefined()
  })

  it('blocks an ambiguous client without blocking unrelated manual connections', () => {
    const info = fixture()
    info.clients.claude.configIssue = 'unreadable'
    expect(connectionPlan(info, 'claude', null).snippet).toBeUndefined()
    expect(connectionPlan(info, 'workbuddy', null).snippet).toBe('claude-full')
  })

  it('exports only the requested server and preserves its environment and path', () => {
    const oxlyc = { command: 'C:/用户 1/Dopi.exe', args: [], env: { OXLYC_MCP_STDIO: '1', DOPI_MCP_READ_ONLY: '1' } }
    const config = JSON.stringify({ mcpServers: { other: { command: 'skip' }, oxlyc } })
    expect(singleServer(config)).toEqual(JSON.stringify(oxlyc, null, 2))
    expect(singleServer('not JSON')).toBeUndefined()
    expect(singleServer('{"mcpServers":{"oxlyc":{"command":"other"}}}')).toBeUndefined()
  })
})
