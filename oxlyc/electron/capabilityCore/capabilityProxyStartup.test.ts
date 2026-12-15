import { afterEach, expect, it, vi } from 'vitest'
import { applySystemProxy } from '../systemProxy'
import { readProxyPrefs } from '../proxySettings'
import { startMcpHttpServer } from './mcpHttpServer'

const desktop = vi.hoisted(() => ({
  session: { defaultSession: {} },
  app: { whenReady: () => Promise.resolve(), exit: vi.fn() },
}))
vi.mock('electron', () => desktop)
vi.mock('../systemProxy', () => ({ applySystemProxy: vi.fn() }))
vi.mock('../proxySettings', () => ({ readProxyPrefs: vi.fn() }))
vi.mock('../runtime', () => ({}))
vi.mock('../catalog/catalogStore', () => ({ ensureBuiltinModelSeeds: vi.fn(), initializeCatalogKeys: vi.fn() }))
vi.mock('./dispatcher', () => ({}))
vi.mock('./gateway', () => ({}))
vi.mock('./lockfile', () => ({ writeMcpPort: vi.fn() }))
vi.mock('./security', () => ({ verifyToken: () => false }))
vi.mock('./mcpProtocol', () => ({ createMcpProtocol: vi.fn() }))
vi.mock('node:readline', () => ({ default: { createInterface: () => ({ on: vi.fn() }) } }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

it('keeps the current desktop route when starting the embedded MCP HTTP listener', async () => {
  const listener = await startMcpHttpServer()
  try {
    expect(applySystemProxy).not.toHaveBeenCalled()
  } finally {
    await listener.close()
  }
})

it.each(['host', 'stdio'])('initializes the standalone %s process once with saved preferences', async mode => {
  const prefs = mode === 'host'
    ? { mode: 'custom' as const, customUrl: 'http://127.0.0.1:8111' }
    : { mode: 'off' as const, customUrl: '' }
  vi.mocked(readProxyPrefs).mockReturnValue(prefs)
  // No real CLI arguments, stdio streams, or user profile in these entry points.
  vi.stubGlobal('console', { ...console })
  vi.stubGlobal('process', { ...process, argv: [], stdin: { fd: 0, on: vi.fn() }, stdout: { write: vi.fn() } })
  vi.stubEnv('OXLYC_APP_NAME', '')
  if (mode === 'host') {
    await import('./host')
    await vi.waitFor(() => expect(desktop.app.exit).toHaveBeenCalled())
  } else {
    const { startMcpStdioServer } = await import('./mcpStdioServer')
    await startMcpStdioServer()
  }
  expect(applySystemProxy).toHaveBeenCalledTimes(1)
  expect(applySystemProxy).toHaveBeenCalledWith(desktop.session.defaultSession, prefs)
})
