import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCanvasMcpClient, type CanvasMcpResult } from './mcpClient'
import { createMcpProtocol } from '../../capabilityCore/mcpProtocol'
import { dispatch } from '../../capabilityCore/dispatcher'
import { addNodes, connectNodes, emptyCanvasSnapshot, type CanvasSnapshot } from '../../capabilityCore/canvasGraph'
import { beginCanvasAssistantTurn, canvasTurnScopeToken, CANVAS_ASSISTANT_MCP_PATH,
  scopedCanvasParams, verifyCanvasScopeToken, observeCanvasAssistantCall } from '../../capabilityCore/canvasAssistantScope'
import type { CanvasChatActivity } from '../../shared/canvasChat'
import { CANVAS_ASSISTANT_METHODS } from '../../shared/canvasAssistant'
import type { ProjectGateway } from '../../capabilityCore/gateway'

const fixture = vi.hoisted(() => ({ port: 0 }))
vi.mock('../../capabilityCore/lockfile', () => ({ readMcpPort: () => fixture.port }))
vi.mock('../../capabilityCore/security', () => ({ readToken: () => 'native-canvas-bridge-integration-secret' }))
// Unrelated crew routes must never start services during this canvas-only integration.
vi.mock('../../capabilityCore/crewDelivery', () => ({ crewDelivery: vi.fn() }))
vi.mock('../../capabilityCore/crewHandoff', () => ({ readCrewInput: vi.fn() }))
vi.mock('../../capabilityCore/crewWork', () => ({ crewWork: vi.fn() }))

const scope = { projectId: 'bridge-project', canvasId: 'bridge-canvas' }
const releases: Array<() => void> = []
let server: http.Server
let snapshot: CanvasSnapshot
let nodeIds: string[]
let controller: AbortController
let client: ReturnType<typeof createCanvasMcpClient>
let token: string
let readBarrier: (() => Promise<void>) | undefined
const applied = vi.fn<(next: CanvasSnapshot, expected?: CanvasSnapshot) => Promise<void>>()
const runTask = vi.fn(async () => { throw new Error('This integration must not generate media or call a model') })
const calls: Array<{ method: string; params: Record<string, unknown> }> = []
const activities: CanvasChatActivity[] = []

function textResult(result: CanvasMcpResult): Record<string, unknown> {
  const text = result.content?.find(item => item.type === 'text')?.text
  if (!text) throw new Error('Missing real MCP text receipt')
  return JSON.parse(text) as Record<string, unknown>
}

async function rawRequest(method: string, params: unknown = {}, bearer = token) {
  const response = await fetch(`http://127.0.0.1:${fixture.port}${CANVAS_ASSISTANT_MCP_PATH}`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 999, method, params }), signal: controller.signal,
  })
  return { status: response.status, body: await response.json() as { result?: CanvasMcpResult & { tools?: Array<{ name: string; inputSchema: { required?: string[] } }> }; error?: unknown } }
}

beforeEach(async () => {
  calls.length = 0; activities.length = 0; readBarrier = undefined; applied.mockReset(); runTask.mockClear()
  const built = addNodes(emptyCanvasSnapshot(), [
    { kind: 'text', title: '待修改文本', prompt: '甲说：保留这句台词。\n' + '完整原文不能被概览截断。'.repeat(12) },
    { kind: 'video', title: '保持不动', prompt: '乙说：不要修改我。' },
  ])
  nodeIds = built.ids
  snapshot = { ...connectNodes(built.snapshot, [{ source: nodeIds[0], target: nodeIds[1] }]).snapshot, capabilityCanvasId: scope.canvasId }
  applied.mockImplementation(async (next, expected) => {
    expect(expected).toEqual(snapshot)
    snapshot = structuredClone(next)
  })
  const gateway: ProjectGateway = {
    readDoc: async () => {
      const wait = readBarrier; readBarrier = undefined
      if (wait) await wait()
      return structuredClone(snapshot)
    }, apply: applied,
    confirmSpend: async () => { throw new Error('Paid work is not part of this integration') }, confirmPlan: async () => true,
  }
  releases.push(beginCanvasAssistantTurn(scope, activity => activities.push(activity)))
  token = canvasTurnScopeToken(scope)
  controller = new AbortController()
  server = http.createServer((request, response) => {
    response.setHeader('connection', 'close')
    response.setHeader('content-type', 'application/json')
    void (async () => {
      const signedScope = verifyCanvasScopeToken(String(request.headers.authorization || '').replace(/^Bearer\s+/i, ''))
      if (request.url !== CANVAS_ASSISTANT_MCP_PATH || !signedScope) {
        response.writeHead(401); response.end(JSON.stringify({ error: { message: 'Unauthorized' } })); return
      }
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      // Production tool catalog, scope injection, dispatcher, graph editing and lock guard are all real.
      const protocol = createMcpProtocol({
        send: frame => response.end(JSON.stringify(frame)), isAppOpen: () => true, allowedMethods: CANVAS_ASSISTANT_METHODS,
        invoke: async (method, args) => {
          const params = scopedCanvasParams(signedScope, method, args)
          calls.push({ method, params })
          return observeCanvasAssistantCall(signedScope, method, params, () => dispatch(method, params, { runTask, makeGateway: projectId => {
            if (projectId !== scope.projectId) throw new Error('Unexpected project gateway')
            return gateway
          } }))
        },
      })
      protocol.handleIncoming(JSON.parse(Buffer.concat(chunks).toString()))
    })().catch(error => { response.writeHead(500); response.end(JSON.stringify({ error: { message: String(error) } })) })
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  fixture.port = (server.address() as AddressInfo).port
  client = createCanvasMcpClient(scope, controller.signal)
})

afterEach(async () => {
  controller?.abort()
  for (const release of releases.splice(0)) release()
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  fixture.port = 0
  expect(runTask).not.toHaveBeenCalled()
})

describe('native canvas production MCP bridge over local HTTP', () => {
  it('adapts the actual catalog and performs read/edit/read with host scope injection and an undo baseline', async () => {
    const tools = await client.listTools()
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['oxlyc_read_canvas', 'oxlyc_set_node_prompt', 'oxlyc_edit_canvas']))
    expect(tools.some(tool => tool.name === 'oxlyc_create_project' || tool.name === 'oxlyc_crew_work')).toBe(false)
    for (const tool of tools) {
      expect(tool.inputSchema.required || []).not.toContain('projectId')
      expect(tool.inputSchema.properties || {}).not.toHaveProperty('projectId')
    }
    // Adaptation is client-local: the real server schema retains its explicit project contract.
    const originalCatalog = await rawRequest('tools/list')
    expect(originalCatalog.body.result?.tools?.find(tool => tool.name === 'oxlyc_set_node_prompt')?.inputSchema.required).toContain('projectId')
    const before = structuredClone(snapshot)
    const first = textResult(await client.callTool('oxlyc_read_canvas', { nodeId: nodeIds[0] }))
    expect(first.prompt).toBe(before.nodes[0].prompt)
    expect(first.complete).toBe(true)
    const prompt = '甲说：保留这句台词。\n只将后续文字更新为用户明确要求的内容。'
    const receipt = await client.callTool('oxlyc_set_node_prompt', { nodeId: nodeIds[0], prompt })
    expect(receipt.isError).not.toBe(true)
    expect(textResult(receipt)).toMatchObject({ changed: true })
    expect(applied).toHaveBeenCalledOnce()
    expect(applied.mock.calls[0][1]).toEqual(before)
    expect(snapshot.nodes[0].id).toBe(before.nodes[0].id)
    expect(snapshot.nodes[1]).toEqual(before.nodes[1])
    expect(snapshot.edges).toEqual(before.edges)
    expect(textResult(await client.callTool('oxlyc_read_canvas', { nodeId: nodeIds[0] })).prompt).toBe(prompt)
    const layout = await client.callTool('oxlyc_edit_canvas', { operations: [{ type: 'layout', nodeIds: [nodeIds[0]], x: 700, y: 400 }] })
    expect(layout.isError).not.toBe(true)
    expect(snapshot.nodes[0].position).toEqual({ x: 700, y: 400 })
    expect(snapshot.nodes[0].prompt).toBe(prompt)
    expect(calls.every(call => call.params.projectId === scope.projectId && call.params.expectedCanvasId === scope.canvasId && !!call.params.canvasAssistantLease)).toBe(true)
    expect(activities.filter(activity => activity.status === 'done' && activity.references?.length).flatMap(activity => activity.references))
      .toEqual([{ ...scope, kind: 'node', id: nodeIds[0] }, { ...scope, kind: 'node', id: nodeIds[0] }])
    expect(activities.filter(activity => activity.toolName === 'oxlyc_read_canvas').every(activity => !activity.references)).toBe(true)
  })

  it('enforces locked nodes, rejects client and server scope escalation, and catches a switched canvas', async () => {
    await client.listTools()
    snapshot.nodes[0].locked = true
    const before = structuredClone(snapshot)
    const locked = await client.callTool('oxlyc_set_node_prompt', { nodeId: nodeIds[0], prompt: '不允许写入' })
    expect(locked.isError).toBe(true)
    expect(locked.content?.[0].text).toContain('锁定')
    expect(applied).not.toHaveBeenCalled()
    expect(snapshot).toEqual(before)
    await expect(client.callTool('oxlyc_read_canvas', { projectId: 'another-project' })).rejects.toThrow('其他项目')
    await expect(client.callTool('oxlyc_read_canvas', { canvasId: 'another-canvas' })).rejects.toThrow('其他画布')
    const bypass = await rawRequest('tools/call', { name: 'oxlyc_read_canvas', arguments: { projectId: 'another-project' } })
    expect(bypass.body.result?.isError).toBe(true)
    expect(bypass.body.result?.content?.[0].text).toContain('其他项目')
    expect((await rawRequest('tools/list', {}, token + '-tampered')).status).toBe(401)
    snapshot.capabilityCanvasId = 'another-canvas'
    const changed = await client.callTool('oxlyc_set_node_prompt', { nodeId: nodeIds[1], prompt: '不允许改另一张画布' })
    expect(changed.isError).toBe(true)
    expect(changed.content?.[0].text).toContain('画布已切换')
    expect(applied).not.toHaveBeenCalled()
  })

  it('cannot revive an old HTTP client after cancellation and a subsequent turn lease', async () => {
    await client.listTools()
    releases[0]()
    releases.push(beginCanvasAssistantTurn(scope))
    const old = await client.callTool('oxlyc_set_node_prompt', { nodeId: nodeIds[0], prompt: '迟到的旧请求' })
    expect(old.isError).toBe(true)
    expect(old.content?.[0].text).toContain('过期')
    expect(applied).not.toHaveBeenCalled()
    const nextClient = createCanvasMcpClient(scope, controller.signal)
    const current = await nextClient.callTool('oxlyc_set_node_prompt', { nodeId: nodeIds[0], prompt: '新回合合法请求' })
    expect(current.isError).not.toBe(true)
    expect(textResult(await nextClient.callTool('oxlyc_read_canvas', { nodeId: nodeIds[0] })).prompt).toBe('新回合合法请求')
    expect(applied).toHaveBeenCalledOnce()
  })

  it('rejects an edit cancelled while the real dispatcher is awaiting the renderer snapshot', async () => {
    let reading!: () => void, completeRead!: () => void
    const hasStartedReading = new Promise<void>(resolve => { reading = resolve })
    const pendingRead = new Promise<void>(resolve => { completeRead = resolve })
    readBarrier = async () => { reading(); await pendingRead }
    const before = structuredClone(snapshot)
    const pendingEdit = client.callTool('oxlyc_set_node_prompt', { nodeId: nodeIds[0], prompt: '停止后不得写入' })
    await hasStartedReading
    releases[0]()
    completeRead()
    const result = await pendingEdit
    expect(result.isError).toBe(true)
    expect(result.content?.[0].text).toContain('停止或过期')
    expect(applied).not.toHaveBeenCalled()
    expect(snapshot).toEqual(before)
  })
})
