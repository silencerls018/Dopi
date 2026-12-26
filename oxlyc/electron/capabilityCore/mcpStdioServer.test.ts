import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { startMcpStdioServer } from './mcpStdioServer'
import { MODERN_VERSION } from './mcpVersions'

const dispatch = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ app: { exit: vi.fn() }, session: { defaultSession: {} } }))
vi.mock('./dispatcher', () => ({ dispatch }))
vi.mock('./gateway', () => ({ createDiskGateway: vi.fn() }))
vi.mock('./lockfile', () => ({ readLiveInstance: () => null }))
vi.mock('../runtime', () => ({ runTask: vi.fn(), fetchTaskResult: vi.fn() }))
vi.mock('../spendGrant', () => ({ mintSpendGrant: vi.fn() }))
vi.mock('../systemProxy', () => ({ applySystemProxy: vi.fn() }))
vi.mock('../proxySettings', () => ({ readProxyPrefs: vi.fn() }))
vi.mock('../catalog/catalogStore', () => ({ initializeCatalogKeys: vi.fn() }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it.each(['0', '1'])('frames stdio errors and scopes discovery and calls to DOPI_MCP_READ_ONLY=%s', async flag => {
  const input = Object.assign(new PassThrough(), { fd: 0 })
  const lines: string[] = []
  vi.stubEnv('DOPI_MCP_READ_ONLY', flag)
  vi.stubGlobal('process', { ...process, stdin: input, stdout: { write: (line: string) => lines.push(line) } })
  vi.stubGlobal('console', { ...console })
  await startMcpStdioServer()
  const send = (id: number, method: string, params = {}) =>
    input.write(JSON.stringify({ jsonrpc: '2.0', method, id, params }) + '\n')
  input.write('bad-json\r\n')
  send(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {} })
  send(2, 'tools/list')
  send(3, 'server/discover', { _meta: {
    'io.modelcontextprotocol/protocolVersion': MODERN_VERSION,
    'io.modelcontextprotocol/clientCapabilities': {},
    'io.modelcontextprotocol/clientInfo': { name: 'stdio-test', version: '1' },
  } })
  if (flag === '1') send(4, 'tools/call', { name: 'oxlyc_create_project', arguments: { name: '禁止写入' } })
  await vi.waitFor(() => expect(lines).toHaveLength(flag === '1' ? 5 : 4))
  input.end()
  expect(lines.every(line => line.endsWith('\n') && !line.trim().includes('\n'))).toBe(true)
  const replies = lines.map(line => JSON.parse(line))
  expect(replies[0]).toMatchObject({ jsonrpc: '2.0', error: { code: -32700 } })
  const tools = replies.find(r => r.id === 2).result.tools.map((t: { name: string }) => t.name)
  expect(tools).toContain('oxlyc_find_canvas_nodes')
  expect(tools.includes('oxlyc_organize_canvas')).toBe(flag === '0')
  expect(tools.includes('oxlyc_create_project')).toBe(flag === '0')
  expect(replies.find(r => r.id === 3).result.resultType).toBe('complete')
  if (flag === '1') {
    const denied = replies.find(r => r.id === 4)
    expect(denied.error || denied.result?.isError).toBeTruthy()
    expect(dispatch).not.toHaveBeenCalled()
  }
})
