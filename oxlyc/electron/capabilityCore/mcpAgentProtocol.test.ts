import { describe, expect, it, vi } from 'vitest'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'
import { MODERN_VERSION } from './mcpVersions'
import { toolFailure } from './mcpErrors'

const _meta = {
  'io.modelcontextprotocol/protocolVersion': MODERN_VERSION,
  'io.modelcontextprotocol/clientCapabilities': {},
}
type Frame = { id?: string | number; method?: string; result?: Record<string, unknown>; error?: { code: number } }
const generation = { name: 'oxlyc_generate', arguments: { projectId: 'p', intent: 'image', vendor: 'fixture', modelKey: 'fixture', prompt: '合成测试' } }

function harness(options: Partial<McpTransport> = {}) {
  const frames: Frame[] = []
  const invoke = vi.fn(options.invoke ?? (async () => ({ status: 'succeeded' })))
  const protocol = createMcpProtocol({ isAppOpen: () => false, ...options, send: data => frames.push(data as Frame), invoke })
  const send = (frame: Omit<Parameters<typeof protocol.handleIncoming>[0], 'jsonrpc'>) =>
    protocol.handleIncoming({ jsonrpc: '2.0', ...frame })
  let seq = 0
  const call = async (method: string, params: Record<string, unknown> = {}) => {
    const id = ++seq
    send({ id, method, params })
    await vi.waitFor(() => expect(frames.some(f => f.id === id)).toBe(true), { interval: 2 })
    return frames.find(f => f.id === id)!
  }
  const initialize = (elicitation: unknown = {}, protocolVersion = '2025-11-25') =>
    call('initialize', { protocolVersion, capabilities: { elicitation } })
  return { frames, invoke, send, call, initialize }
}

describe('per-request MCP capabilities', () => {
  it('keeps a legacy version boundary and never reuses legacy consent for modern requests', async () => {
    const h = harness({ projectCanvasTools: true })
    expect((await h.initialize({}, '2099-01-01')).result?.protocolVersion).toBe('2025-11-25')
    await h.initialize()
    const discovery = await h.call('server/discover', { _meta })
    expect(discovery.result).toMatchObject({ resultType: 'complete', ttlMs: 0, cacheScope: 'private',
      supportedVersions: expect.arrayContaining([MODERN_VERSION]), capabilities: { tools: {}, resources: {}, prompts: {} } })
    expect((await h.call('server/discover')).error?.code).toBe(-32602)
    expect((await h.call('tools/list', { _meta: { ..._meta, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } })).error)
      .toMatchObject({ code: -32022, data: { supported: expect.arrayContaining([MODERN_VERSION]) } })
    expect((await h.call('tools/call', { ...generation, _meta })).result)
      .toMatchObject({ resultType: 'complete', isError: true, structuredContent: { code: 'confirmation_required', performed: false } })
    expect(h.frames.some(f => f.method === 'elicitation/create')).toBe(false)
    expect(h.invoke).not.toHaveBeenCalled()
  })

  it.each([{}, { confirm: 'true' }, { confirm: 1 }, { confirm: false }, { confirm: true }])(
    'accept requires explicit boolean consent %j', async content => {
      const h = harness()
      await h.initialize({ form: {} })
      const result = h.call('tools/call', generation)
      const question = h.frames.find(f => f.method === 'elicitation/create')!
      expect(question?.id).toBeTruthy()
      h.send({ id: question.id, result: { action: 'accept', content } })
      const final = await result
      if ('confirm' in content && content.confirm === true) {
        expect(h.invoke).toHaveBeenCalledExactlyOnceWith('generate', expect.objectContaining({ projectId: 'p' }), { spendConfirmed: true })
        expect(final.result?.isError).toBeUndefined()
      } else {
        expect(h.invoke).not.toHaveBeenCalled()
        expect(final.result?.isError).toBe(true)
      }
    })

  it('does not spend on a URL-only client, or on malformed input even with support for forms', async () => {
    const h = harness()
    await h.initialize({ url: {} })
    expect((await h.call('tools/call', generation)).result?.isError).toBe(true)
    await h.initialize()
    expect((await h.call('tools/call', { ...generation, arguments: { ...generation.arguments, prompt: 7 } })).result)
      .toMatchObject({ isError: true, structuredContent: { phase: 'validate', code: 'invalid_arguments' } })
    expect(h.frames.some(f => f.method)).toBe(false)
    expect(h.invoke).not.toHaveBeenCalled()
  })

  it('stops outstanding consent, ignores late replies and accepts a new request with the released id', async () => {
    const h = harness()
    await h.initialize()
    h.send({ id: 7, method: 'tools/call', params: generation })
    const request = h.frames.at(-1)!
    h.send({ method: 'notifications/cancelled', params: { requestId: 7 } })
    h.send({ id: request.id, result: { action: 'accept', content: { confirm: true } } })
    h.send({ method: 'ping', id: 7 })
    await new Promise(resolve => setImmediate(resolve))
    expect(h.frames.filter(f => f.id === 7)).toEqual([{ id: 7, jsonrpc: '2.0', result: {} }])
    expect(h.invoke).not.toHaveBeenCalled()
  })

  it('reports only actual request phases, including a progress token of zero', async () => {
    const h = harness({ supportsProgress: true })
    await h.call('tools/call', { name: 'oxlyc_list_models', _meta: { ..._meta, progressToken: 0 } })
    expect(h.frames.slice(0, 3)).toMatchObject([1, 2, 3].map(progress => ({
      method: 'notifications/progress', params: { progressToken: 0, progress, total: 3 },
    })))
    expect(h.frames[3]).toMatchObject({ id: 1, result: { resultType: 'complete' } })
    await h.call('tools/call', { name: 'oxlyc_list_models' })
    expect(h.frames).toHaveLength(5)
  })

  it('rejects duplicate live IDs, ignores late results after cancellation and never repeats a mutation', async () => {
    let finish!: () => void
    const h = harness({ invoke: () => new Promise<void>(resolve => { finish = resolve }) })
    const request = { id: 'live', method: 'tools/call', params: { name: 'oxlyc_create_project' } }
    h.send(request)
    h.send(request)
    expect(h.frames).toMatchObject([{ error: { code: -32600 } }])
    h.send({ method: 'notifications/cancelled', params: { requestId: 'live' } })
    finish()
    await new Promise(resolve => setImmediate(resolve))
    expect(h.invoke).toHaveBeenCalledOnce()
    expect(h.frames).toHaveLength(1)
  })
})

describe('catalog, routing and recovery', () => {
  it('advises only the recovery actions in this exact catalog, including old delivery-only receipts', async () => {
    for (const [options, next] of [
      [{ projectCanvasTools: true }, 'oxlyc_generation_status'],
      [{ boundProjectId: 'p', projectCanvasTools: true, allowedMethods: ['generate', 'canvas.read'] }, 'hasGenerationTask'],
      [{ canvasTaskAuthorization: true, allowedMethods: ['generate', 'generation.task'] }, 'oxlyc_generation_task'],
      [{ canvasTaskAuthorization: true, allowedMethods: ['generate'] }, '原画布'],
    ] as const) {
      const h = harness({ ...options, isAppOpen: () => true, invoke: async () => ({
        status: 'delivery_pending', nodeId: 'n', delivery: { id: 'generation-old', status: 'pending' }, assets: [],
      }) })
      const response = (await h.call('tools/call', generation)).result!
      expect(response.structuredContent).toMatchObject({ taskId: 'generation-old', instruction: expect.stringContaining(next) })
      expect(response.content).toMatchObject([{ text: expect.stringContaining(next) }])
      if (!next.startsWith('oxlyc_')) expect(JSON.stringify(response)).not.toContain('oxlyc_generation_')
      if ('boundProjectId' in options) {
        const discovery = await h.initialize()
        expect(discovery.result?.instructions).toContain('hasGenerationTask')
        const list = JSON.stringify((await h.call('tools/list')).result)
        expect(list).toContain('hasGenerationTask')
        expect(list).not.toMatch(/oxlyc_generation_|已出图|原参数重试/)
        expect((await h.call('tools/call', { name: 'oxlyc_generation_status', arguments: {} })).error?.code).toBe(-32602)
      }
      expect(h.invoke).toHaveBeenCalledOnce()
    }
  })

  it('opts internal edits and deletions into read-back without changing public requests or previews', async () => {
    for (const options of [{ canvasTaskAuthorization: true }, { boundProjectId: 'p' }, { projectCanvasTools: true }]) {
      const h = harness(options)
      for (const [name, input] of [
        ['oxlyc_edit_canvas', { operations: [{ type: 'update', nodeId: 'a', title: 'b' }] }],
        ['oxlyc_delete_nodes', { nodeIds: ['a'] }],
      ] as const) {
        for (const flags of [{}, { dryRun: true }, { ifRevision: 'a'.repeat(64) }]) {
          const args = { projectId: 'p', ...input, ...flags }
          const result = await h.call('tools/call', { name, arguments: args })
          expect(result.result?.isError).not.toBe(true)
          const expected = options.projectCanvasTools || Object.keys(flags).length ? args : { ...args, dryRun: false }
          expect(h.invoke.mock.lastCall?.[1]).toEqual(expected)
        }
      }
    }
  })

  it('suggests only the available recovery tool for a pending order', async () => {
    const invoke = async () => ({
      nodeId: 'n', taskId: 't', assets: [], status: 'generation_unknown', instruction: '用 oxlyc_generation_task 查询',
    })
    for (const [options, next] of [
      [{ projectCanvasTools: true }, 'oxlyc_generation_status'],
      [{ allowedMethods: ['generate'] }, '原画布'],
      [{ canvasTaskAuthorization: true }, 'oxlyc_generation_task'],
    ] as const) {
      const h = harness({ ...options, invoke, isAppOpen: () => true })
      const response = (await h.call('tools/call', generation)).result!
      expect(response.structuredContent).toMatchObject({ taskId: 't', instruction: expect.stringContaining(next) })
      expect(response.content).toMatchObject([{ text: expect.stringContaining(next) }])
    }
  })

  it('keeps execution and discovery symmetric across restricted tools, resources and profiles', async () => {
    for (const options of [{ canvasProfile: true }, { readOnly: true }, { allowedMethods: ['canvas.read'] }]) {
      const h = harness({ projectCanvasTools: true, ...options })
      const tools = (await h.call('tools/list')).result!.tools as { name: string }[]
      expect(tools.find(tool => tool.name === 'oxlyc_crew_work')).toBeUndefined()
      expect((await h.call('tools/call', { name: 'oxlyc_crew_work' })).error?.code).toBe(-32602)
      if (options.allowedMethods) {
        expect((await h.call('resources/templates/list')).result?.resourceTemplates).toEqual([])
        expect((await h.call('resources/read', { uri: 'dopi://projects/p/canvas' })).error?.code).toBe(-32602)
      }
      expect(h.invoke).not.toHaveBeenCalled()
    }
  })

  it('resolves only an explicit unique project or a live foreground project on public reads', async () => {
    const projects = [{ id: 'one', name: '蓝' }, { id: 'two', name: '蓝' }, { id: 'three', name: '蓝天' }]
    const h = harness({ projectCanvasTools: true, invoke: async method => method === 'project.list'
      ? { activeProjectId: 'two', projects } : { nodes: [], edges: [], groups: [] } })
    const read = (args = {}) => h.call('tools/call', { name: 'oxlyc_read_canvas', arguments: args })
    expect((await read({ projectName: '蓝' })).result).toMatchObject({ isError: true, structuredContent: { code: 'ambiguous_target' } })
    expect((await read({ projectName: '天' })).result).toMatchObject({ isError: true, structuredContent: { code: 'not_found' } })
    expect(h.invoke.mock.calls.every(([name]) => name === 'project.list')).toBe(true)
    expect((await read({ projectName: '蓝天' })).result?.structuredContent).toMatchObject({ projectId: 'three' })
    expect((await read()).result?.structuredContent).toMatchObject({ projectId: 'two' })
    expect((await h.call('tools/call', { name: 'oxlyc_delete_nodes', arguments: { projectName: '蓝天', nodeIds: ['n'] } })).result?.isError).toBe(true)
    expect(h.invoke.mock.calls.some(([name]) => name === 'canvas.deleteNodes')).toBe(false)
  })

  it('filters models with a query-bound cursor, preserves duplicates and rejects stale pages', async () => {
    const models = ['C-lite', 'C', 'C', 'C-film'].map((modelKey, i) => ({ vendor: 'v', modelKey, kind: i === 3 ? 'video' : 'image' }))
    const h = harness({ invoke: async () => ({ models }) })
    const read = async (args = {}) => (await h.call('tools/call', { name: 'oxlyc_list_models',
      arguments: { kind: 'image', vendor: 'v', query: 'c', limit: 2, ...args } })).result!
    const page = (await read()).structuredContent as Record<string, unknown>
    expect(page).toMatchObject({ exactMatches: 2, total: 3, models: [{ modelKey: 'C' }, { modelKey: 'C' }] })
    expect((await read({ cursor: page.nextCursor })).structuredContent).toMatchObject({ models: [{ modelKey: 'C-lite' }], nextCursor: null })
    models.shift()
    expect((await read({ cursor: page.nextCursor })).isError).toBe(true)
  })

  it('does not fallback to a generic write for misspelled previews or advertise unsupported extensions', async () => {
    const h = harness()
    for (const args of [{ dry_run: true }, { dryRun: 'true' }, { ifRevision: '' }, { canvasAssistantLease: 'x' }]) {
      const result = await h.call('tools/call', { name: 'oxlyc_delete_nodes', arguments: { projectId: 'p', nodeIds: ['n'], ...args } })
      expect(result.result).toMatchObject({ isError: true, structuredContent: { phase: 'validate', performed: false } })
    }
    expect((await h.call('tools/call', { name: 'oxlyc_create_project', requestState: 'x' })).error?.code).toBe(-32602)
    expect((await h.call('tasks/get', { _meta })).error?.code).toBe(-32601)
    expect(h.invoke).not.toHaveBeenCalled()
  })

  it('rejects unsupported or misspelled conditions and unexpected edge modes before dispatch', async () => {
    const h = harness({ projectCanvasTools: true })
    for (const [name, args] of [
      ['oxlyc_manage_canvas_scenes', { action: 'rename', canvasId: 'c', name: 'new', dry_run: true }],
      ['oxlyc_manage_canvas_scenes', { action: 'delete', canvasId: 'c', preview: true }],
      ['oxlyc_crew_work', { action: 'submit', 'if-revision': 'v' }],
      ['oxlyc_connect_nodes', { connections: [{ source: 'a', target: 'b', mode: 'unknown' }] }],
    ] as const) {
      const reply = await h.call('tools/call', { name, arguments: { projectId: 'p', ...args } })
      expect(reply.result?.structuredContent).toMatchObject({ code: 'invalid_arguments', performed: false })
    }
    expect((await h.call('tools/call', { name: 'oxlyc_ask_user' })).error?.code).toBe(-32602)
    expect(h.invoke).not.toHaveBeenCalled()
  })

  it('reports the failing batch step and removes sensitive diagnostic values', () => {
    const e = new Error('operations[1]（第 2 步）未通过，本批未执行。\n找不到节点 Bearer private?key=value')
    const failed = toolFailure(e, 'execute', false)
    expect(failed.structuredContent).toMatchObject({ code: 'not_found', performed: false, step: 2, fields: ['operations[1]'] })
    expect(JSON.stringify(failed)).not.toContain('private')
  })
})
