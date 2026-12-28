import http from 'node:http'
import { listenCanvasRelay } from './listenCanvasRelay'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCanvasMcpClient, type CanvasMcpResult } from './mcpClient'
import { withCanvasDirectory } from './canvasDirectory'
import * as modelCatalog from '../../capabilityCore/availableModels'
import { shotBlockingChoicesForModel } from '../../shared/shotBlockingModelChoice'
import { createMcpProtocol } from '../../capabilityCore/mcpProtocol'
import { dispatch } from '../../capabilityCore/dispatcher'
import { addNodes, connectNodes, emptyCanvasSnapshot, type CanvasSnapshot } from '../../capabilityCore/canvasGraph'
import { beginCanvasAssistantTurn, canvasTurnScopeToken, CANVAS_ASSISTANT_MCP_PATH,
  scopedCanvasParams, verifyCanvasScopeToken, observeCanvasAssistantCall, resolveCanvasRequest } from '../../capabilityCore/canvasAssistantScope'
import { CANVAS_INTENT_METHOD, CANVAS_INTENT_TOOL, type CanvasEffect } from '../../shared/canvasRequestIntent'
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
let release: (() => void) | undefined
let server: http.Server
let snapshot: CanvasSnapshot
let nodeIds: string[]
let controller: AbortController
let client: ReturnType<typeof createCanvasMcpClient>
let token: string
let readBarrier: (() => Promise<void>) | undefined
let measurements: CanvasSnapshot['capabilityLayout']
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

function beginTurn(message?: string) {
  release?.()
  release = beginCanvasAssistantTurn({ ...scope, message, agent: 'codex' }, activity => activities.push(activity))
  token = canvasTurnScopeToken(scope)
  client = createCanvasMcpClient(scope, controller.signal)
}

async function reviewTurn(userQuote: string, target: string, effects: CanvasEffect[], ids?: string[]) {
  beginTurn(userQuote)
  const result = await client.callTool(CANVAS_INTENT_TOOL, { userQuote, target, effects, nodeIds: ids })
  expect(result.isError, result.content?.[0]?.text).not.toBe(true)
  expect(textResult(result)).toMatchObject({ status: 'ready', target, effects, ...(ids && { nodeIds: ids }) })
}

beforeEach(async () => {
  calls.length = 0; activities.length = 0; readBarrier = undefined; measurements = undefined; applied.mockReset(); runTask.mockClear()
  const built = addNodes(emptyCanvasSnapshot(), [
    { kind: 'text', title: '待修改文本', prompt: '甲说：保留这句台词。\n' + '完整原文不能被概览截断。'.repeat(12) },
    { kind: 'video', title: '保持不动', prompt: '乙说：不要修改我。' },
  ])
  nodeIds = built.ids
  snapshot = { ...connectNodes(built.snapshot, [{ source: nodeIds[0], target: nodeIds[1] }]).snapshot, capabilityCanvasId: scope.canvasId }
  applied.mockImplementation(async (next, expected) => {
    expect(expected).toEqual(measurements ? { ...snapshot, capabilityLayout: measurements } : snapshot)
    snapshot = structuredClone(next)
  })
  const gateway: ProjectGateway = {
    readDoc: async (target, options) => {
      const wait = readBarrier; readBarrier = undefined
      if (wait) await wait()
      if (options?.forLayout && measurements) {
        expect(target).toBe(scope.canvasId)
        return structuredClone({ ...snapshot, capabilityLayout: measurements })
      }
      return structuredClone(snapshot)
    }, apply: applied,
    confirmSpend: async () => { throw new Error('Paid work is not part of this integration') }, confirmPlan: async () => true,
  }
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
        send: frame => response.end(JSON.stringify(frame)), isAppOpen: () => true, allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true,
        invoke: async (method, args) => {
          const params = scopedCanvasParams(signedScope, method, { ...args, canvasIntentCheck: true })
          calls.push({ method, params })
          if (method === CANVAS_INTENT_METHOD)
            return observeCanvasAssistantCall(signedScope, method, params, async () => resolveCanvasRequest(params))
          return observeCanvasAssistantCall(signedScope, method, params, () => dispatch(method, params, { runTask, makeGateway: projectId => {
            if (projectId !== scope.projectId) throw new Error('Unexpected project gateway')
            return gateway
          } }))
        },
      })
      const frame = JSON.parse(Buffer.concat(chunks).toString())
      protocol.handleIncoming(frame)
      if (frame.method === 'notifications/initialized') response.writeHead(202).end()
    })().catch(error => { response.writeHead(500); response.end(JSON.stringify({ error: { message: String(error) } })) })
  })
  fixture.port = await listenCanvasRelay(server, new AbortController().signal)
  beginTurn()
})

afterEach(async () => {
  controller?.abort()
  release?.()
  release = undefined
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  fixture.port = 0
  expect(runTask).not.toHaveBeenCalled()
})

describe('native canvas production MCP bridge over local HTTP', () => {
  it.each([
    '把门口相遇写成一个 30 秒视频节点',
    '关于“本场视频用哪种画幅？”：按 16:9 创建视频节点。写好后用按钮询问是否预建站位图节点。',
    '把这场写成视频节点，这次不要站位图',
  ])('ignores an unsolicited drawing offer without answering it or suspending the turn (%#)', async message => {
    beginTurn(message)
    const result = await withCanvasDirectory(client).callTool('oxlyc_canvas_run', {name: 'oxlyc_ask_user', arguments: {
      question: '30 秒视频草稿已建好。要为这份新稿预建站位图和调度图节点吗？我会填好图片提示词和参考连线，出图由你逐张点击。',
      options: [
        {id:'keep', label:'暂不需要，保留这份视频草稿', value:'保留视频草稿，暂不需要站位图和调度图节点。'},
        {id:'prepare', label:'建好图片节点和参考连线', value:'预建所需的站位图和调度图节点，填好提示词并连线。'},
      ],
    }})
    expect(result.isError).not.toBe(true)
    expect(textResult(result)).toMatchObject({status:'not_requested'})
    expect(textResult(result)).not.toHaveProperty('question')
    expect(activities.some(event => event.toolName === 'oxlyc_ask_user')).toBe(false)
    expect(applied).not.toHaveBeenCalled()
    const ordinary = await client.callTool('oxlyc_ask_user', {question:'第二个视频节点用哪种画幅？', options:[
      {id:'wide',label:'横屏',value:'16:9'}, {id:'tall',label:'竖屏',value:'9:16'},
    ]})
    expect(textResult(ordinary)).toMatchObject({status:'awaiting_user',question:{prompt:'第二个视频节点用哪种画幅？'}})
    expect(activities.at(-1)?.question?.options).toHaveLength(2)
  })

  it('opens the full edit picker using only the scoped catalog and the requested providers', async () => {
    const models = Array.from({length:9},(_,index) => {
      const vendor = index === 0 ? 'libtv-live' : 'studio'
      const model = { vendor, vendorName: vendor === 'studio' ? 'Studio' : 'LibTV', modelKey: 'm'+index, label: '图'+index, kind: 'image' as const,
        imageTaskKinds: index === 1 ? ['text_to_image' as const] : ['image_edit' as const] }
      return {...model,shotBlockingChoices:shotBlockingChoicesForModel(model)}
    })
    const list = vi.spyOn(modelCatalog,'listAvailableModels').mockReturnValue(models)
    try {
      const tool = (await client.listTools()).find(row => row.name === 'oxlyc_ask_user')!
      expect(tool.inputSchema.properties).toHaveProperty('shotModelPicker')
      const directory = withCanvasDirectory(client)
      const result = await directory.callTool('oxlyc_canvas_run',{name:'oxlyc_ask_user',arguments:{
        question:'垫图改图，直接列出所有',shotModelPicker:{phase:'edit',excludeVendors:['libtv-live']},
      }})
      expect(textResult(result)).toMatchObject({status:'awaiting_user',question:{
        shotModelPicker:{phase:'edit',excludeVendors:['libtv-live']},shotModelCanvasId:scope.canvasId,
        options:[...models.slice(2).map(m=>({value:m.shotBlockingChoices.edit})),{id:'later'}],
      }})
      expect(activities.at(-1)?.question?.options).toHaveLength(8)
    } finally {list.mockRestore()}
  })
  it('adapts the actual catalog and performs read/edit/read with host scope injection and an undo baseline', async () => {
    await reviewTurn('修改待修改文本节点的正文并移动它', '待修改文本', ['edit', 'layout'], [nodeIds[0]])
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

  it('locates duplicate named nodes in the bound snapshot without reading prompts or changing the canvas', async () => {
    const client = createCanvasMcpClient(scope, controller.signal)
    snapshot.nodes[0].title = '车站全景'
    snapshot.nodes[1].title = '车站'
    snapshot.nodes.push({ ...snapshot.nodes[0], id: 'station', title: '车站', position: { x: 35, y: 80 } })
    const tool = 'oxlyc_find_canvas_nodes'
    const first = textResult(await client.callTool(tool, { query: '车站', limit: 1 }))
    expect(first).toMatchObject({ targetCanvasId: scope.canvasId, total: 3, exactCount: 2, nextOffset: 1, nodes: [{ id: nodeIds[1], title: '车站' }] })
    const rest = textResult(await client.callTool(tool, { query: '车站', offset: 1 }))
    expect(rest).toMatchObject({ total: 3, nextOffset: null, nodes: [{ id: 'station' }, { id: nodeIds[0] }] })
    expect(JSON.stringify(rest)).not.toContain('prompt')
    expect(textResult(await client.callTool(tool, { query: '不存在的标题' }))).toMatchObject({ total: 0, nodes: [] })
    expect(activities.at(-1)).toMatchObject({ toolName: tool, status: 'done', message: '找到 0 个匹配节点' })
    expect(activities.at(-1)?.references).toBeUndefined()
    expect(applied).not.toHaveBeenCalled()
  })

  it('does not accept a signed turn in place of an explicit layout review', async () => {
    beginTurn('整理整张画布的布局')
    const result = await client.callTool('oxlyc_organize_canvas', {})
    expect(result.isError).toBe(true)
    expect(result.content?.[0].text).toContain(CANVAS_INTENT_TOOL)
    expect(applied).not.toHaveBeenCalled()
  })

  it('organizes a live snapshot with a single reviewed edit and reports the actual counts', async () => {
    await reviewTurn('整理整张画布的布局', '当前整张画布', ['layout'])
    snapshot.nodes[0].categoryId = 'cast'
    snapshot.nodes[1].categoryId = 'cast'
    snapshot.nodes[1].position = { x: 2467, y: 1699 }
    measurements = { sizes: { [nodeIds[0]]: { width: 1350, height: 380 } }, busyNodeIds: [] }
    const old = structuredClone(snapshot)
    const result = textResult(await client.callTool('oxlyc_organize_canvas', {}))
    const movedCount = snapshot.nodes.filter((node, index) => node.position.x !== old.nodes[index].position.x || node.position.y !== old.nodes[index].position.y).length
    expect(movedCount).toBeGreaterThan(0)
    expect(result).toMatchObject({ results: [{ mode: 'flow', categoryCounts: { cast: 2 }, lockedCount: 0, movedCount, overlapCount: 0 }] })
    expect(snapshot.nodes[0].position.x + 1350).toBeLessThan(snapshot.nodes[1].position.x)
    expect(snapshot).not.toHaveProperty('capabilityLayout')
    expect(calls.map(call => call.method)).toEqual([CANVAS_INTENT_METHOD, 'canvas.edit'])
    expect(applied).toHaveBeenCalledOnce()
    expect(activities.at(-1)).toMatchObject({ toolName: 'oxlyc_organize_canvas', status: 'done', message: `已移动 ${movedCount} 个节点。` })
  })

  it.each(['legacy', 'editor'])('edits a node found by title without overwriting a newer manual %s edit', async mode => {
    await reviewTurn('修改待修改文本节点的提示词', '待修改文本', ['edit'], [nodeIds[0]])
    // Older projects only have prompt. Today's editor updates contentJson independently.
    if (mode === 'legacy') delete snapshot.nodes[0].contentJson
    const found = textResult(await client.callTool('oxlyc_find_canvas_nodes', { query: '待修改文本' }))
    expect(found.total).toBe(1)
    const [{ id: nodeId }] = found.nodes as Array<{ id: string }>
    const read = async () => textResult(await client.callTool('oxlyc_read_canvas', { nodeId }))
    const write = (version: unknown, prompt: string) => client.callTool('oxlyc_set_node_prompt', { nodeId, version, prompt })
    const original = await read()
    const revised = '用户刚把场景改成了夜景'
    if (mode === 'legacy') snapshot.nodes[0].prompt = revised
    else snapshot.nodes[0].contentJson = { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: revised }] },
    ] }
    expect((await write(original.version, '旧稿的修改')).isError).toBe(true)
    expect(applied).not.toHaveBeenCalled()
    const latest = await read()
    expect(latest.prompt).toBe(revised)
    expect((await write(latest.version, '夜景，窗外有雨')).isError).not.toBe(true)
    expect((await read()).prompt).toBe('夜景，窗外有雨')
    expect(applied).toHaveBeenCalledOnce()
  })

  it('enforces locked nodes, rejects client and server scope escalation, and catches a switched canvas', async () => {
    await reviewTurn('修改当前画布两个节点的提示词', '当前画布的两个节点', ['edit'], nodeIds)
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
    const oldClient = client
    await reviewTurn('更新待修改文本节点的提示词', '待修改文本', ['edit'], [nodeIds[0]])
    const old = await oldClient.callTool('oxlyc_set_node_prompt', { nodeId: nodeIds[0], prompt: '迟到的旧请求' })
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
    await reviewTurn('修改待修改文本节点的提示词', '待修改文本', ['edit'], [nodeIds[0]])
    let reading!: () => void, completeRead!: () => void
    const hasStartedReading = new Promise<void>(resolve => { reading = resolve })
    const pendingRead = new Promise<void>(resolve => { completeRead = resolve })
    readBarrier = async () => { reading(); await pendingRead }
    const before = structuredClone(snapshot)
    const pendingEdit = client.callTool('oxlyc_set_node_prompt', { nodeId: nodeIds[0], prompt: '停止后不得写入' })
    await hasStartedReading
    release!()
    completeRead()
    const result = await pendingEdit
    expect(result.isError).toBe(true)
    expect(result.content?.[0].text).toContain('停止或过期')
    expect(applied).not.toHaveBeenCalled()
    expect(snapshot).toEqual(before)
  })
})
