import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, expect, it, vi } from 'vitest'
import { startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { startRpcServer, type RpcServerHandle } from './rpcServer'
import { ensureToken } from './security'
import { writeInstanceAdvertisement } from './lockfile'
import { MODERN_VERSION } from './mcpVersions'

vi.mock('electron', () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  session: { defaultSession: {} },
}))

let home: string
let mcp: McpHttpServerHandle | undefined
let rpc: RpcServerHandle | undefined
let client: Client | undefined
const runTask = vi.fn(async () => { throw new Error('No model calls allowed') })

afterEach(async () => {
  await client?.close()
  await mcp?.close()
  await rpc?.close()
  client = undefined
  mcp = undefined
  rpc = undefined
  vi.unstubAllEnvs()
  if (home) fs.rmSync(home, { recursive: true, force: true })
  expect(runTask).not.toHaveBeenCalled()
})

// Use the production v1 dependency. To test the modern wire format without
// bundling two SDKs, point DOPI_MCP_CLIENT_V2_ROOT to an isolated npm prefix
// containing @modelcontextprotocol/client v2 (not its node_modules directory).
const root = process.env.DOPI_MCP_CLIENT_V2_ROOT
const versions = root ? ['legacy', 'modern'] : ['legacy']

it.each(versions)('official MCP client (%s) uses desktop RPC for discovery, guarded edits and readback', async version => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-mcp-sdk-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(home, 'projects'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(home, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(home, 'caps'))
  const token = ensureToken()
  rpc = await startRpcServer({ runTask })
  writeInstanceAdvertisement({ pid: process.pid, port: rpc.port, token, startedAt: Date.now(), version: 'fixture' })
  mcp = await startMcpHttpServer()
  const url = new URL(`http://127.0.0.1:${mcp.port}/mcp`)
  const options = { requestInit: { headers: { authorization: 'Bearer ' + token } } }
  const identity = { name: 'dopi-test-' + version, version: '1' }
  let transport: StreamableHTTPClientTransport
  if (version === 'modern') {
    const sdk = createRequire(path.resolve(root!, 'package.json'))('@modelcontextprotocol/client')
    client = new sdk.Client(identity, { versionNegotiation: { mode: { pin: MODERN_VERSION } } })
    transport = new sdk.StreamableHTTPClientTransport(url, options)
  } else {
    client = new Client(identity)
    transport = new StreamableHTTPClientTransport(url, options)
  }
  await client!.connect(transport)
  const list = await client!.listTools()
  expect(list.tools.find(t => t.name === 'oxlyc_read_canvas')?.inputSchema.properties).toHaveProperty('context')
  expect(list.tools.find(t => t.name === 'oxlyc_edit_canvas')?.inputSchema.properties).toHaveProperty('dryRun')
  const [resources, templates, prompts] = await Promise.all([
    client!.listResources(), client!.listResourceTemplates(), client!.listPrompts(),
  ])
  expect(resources.resources.some(entry => entry.uri === 'dopi://projects')).toBe(true)
  expect(templates.resourceTemplates.some(entry => entry.uriTemplate === 'dopi://projects/{projectId}/canvas')).toBe(true)
  expect(prompts.prompts.some(entry => entry.name === 'dopi-review-canvas')).toBe(true)
  const invoke = async (name: string, args: Record<string, unknown>) => {
    const value = await client!.callTool({ name, arguments: args })
    expect(value.isError, JSON.stringify(value)).not.toBe(true)
    const result = JSON.parse((value.content as { text: string }[])[0].text)
    expect(value.structuredContent).toEqual(result)
    return result
  }
  const project = await invoke('oxlyc_create_project', { name: '多版本兼容' })
  const projectId = project.id
  expect(projectId).toBeTruthy()
  const { ids } = await invoke('oxlyc_add_nodes', { projectId, nodes: [
    { kind: 'text', title: '第一镜', prompt: '清晨' },
    { kind: 'text', title: '第二镜', prompt: '夜晚' },
  ] })
  const read = () => invoke('oxlyc_read_canvas', { projectId, context: {} })
  const before = await read()
  const operations = [{ type: 'update', nodeId: ids[0], title: '第一镜 · 已确认' }]
  const dry = await invoke('oxlyc_edit_canvas', { projectId, operations, dryRun: true })
  expect(dry).toMatchObject({ status: 'preview', performed: false, revision: before.revision })
  expect(await read()).toEqual(before)
  const args = { projectId, operations, ifRevision: dry.revision }
  const applied = await invoke('oxlyc_edit_canvas', args)
  expect(applied).toMatchObject({ status: 'applied', performed: true, verification: 'matched' })
  const replay = await client!.callTool({ name: 'oxlyc_edit_canvas', arguments: args })
  expect(replay).toMatchObject({ isError: true, structuredContent: {
    code: 'revision_changed', performed: false, retryable: false,
  } })
  const record = await client!.readResource({ uri: `dopi://projects/${projectId}/canvas` })
  expect(JSON.parse(String(record.contents[0].text))).toMatchObject({ revision: applied.revision,
    nodes: [{ id: ids[0], title: operations[0].title }, { id: ids[1], title: '第二镜' }] })
  const prompt = await client!.getPrompt({ name: 'dopi-review-canvas', arguments: { projectId } })
  expect(JSON.stringify(prompt.messages)).toContain(projectId)

  // Two independent clients may reuse request IDs. Exactly one may commit a
  // change against the same revision, and the loser must re-read, not replay.
  const peer = new Client({ name: 'dopi-test-peer', version: '1' })
  try {
    await peer.connect(new StreamableHTTPClientTransport(url, options))
    const titles = ['独立会话一', '独立会话二']
    const results = await Promise.all([client!, peer].map((sender, index) => sender.callTool({
      name: 'oxlyc_edit_canvas',
      arguments: { projectId, ifRevision: applied.revision,
        operations: [{ type: 'update', nodeId: ids[1], title: titles[index] }] },
    })))
    const winner = results.findIndex(result => !result.isError)
    expect(winner).toBeGreaterThanOrEqual(0)
    expect(results[winner].structuredContent).toMatchObject({ status: 'applied', verification: 'matched' })
    expect(results[1 - winner]).toMatchObject({ isError: true, structuredContent: { code: 'revision_changed' } })
    const after = await read()
    expect(after.nodes[1].title).toBe(titles[winner])
    const preview = await invoke('oxlyc_delete_nodes', { projectId, nodeIds: [ids[1]], dryRun: true })
    expect(preview).toMatchObject({ revision: after.revision, performed: false })
    expect((await read()).totalNodes).toBe(2)
  } finally {
    await peer.close()
  }
}, 30_000)
