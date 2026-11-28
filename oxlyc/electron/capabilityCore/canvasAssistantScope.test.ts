import { afterEach, expect, it, vi } from 'vitest'
vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))
import { canvasScopeToken, canvasTurnScopeToken, verifyCanvasScopeToken, scopedCanvasParams, beginCanvasAssistantTurn, assertCanvasAssistantTurn, observeCanvasAssistantCall, askCanvasUser, assertCanvasAssistantAction } from './canvasAssistantScope'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { createMcpProtocol } from './mcpProtocol'

afterEach(() => vi.clearAllMocks())
it.each(['directions', 'prompt', 'inspect'] as const)('keeps asset feedback %s read-only before the first tool call', assetFeedback => {
  const scope = { projectId: 'aesthetic', canvasId: 'scene', assetFeedback }
  const release = beginCanvasAssistantTurn(scope)
  try {
    const params = scopedCanvasParams(scope, 'canvas.read', {})
    for (const method of ['canvas.read', 'canvas.videoAssetCatalog', 'canvas.ask']) expect(() => assertCanvasAssistantAction(params, method)).not.toThrow()
    for (const method of ['generate', 'canvas.addNodes', 'canvas.setPrompt', 'canvas.edit']) expect(() => assertCanvasAssistantAction(params, method)).toThrow('仅咨询')
    expect(askCanvasUser({ ...params, question: '哪种气质？', options: [
      { id: 'a', label: '沉静', value: '沉静的眼神' }, { id: 'b', label: '灵动', value: '灵动的眼神' },
    ] }).question.directionCanvasId).toBe('scene')
  } finally { release() }
})
it('limits a drama breakdown turn to reading and leaves regular canvas turns unchanged', () => {
  const scope = { projectId: 'draft-only', canvasId: 'c', threadId: 'drama-draft-12345678-1234-1234-1234-123456789abc' }
  const release = beginCanvasAssistantTurn(scope)
  try {
    const params = scopedCanvasParams(scope, 'canvas.read', {})
    expect(() => assertCanvasAssistantAction(params, 'canvas.skill')).not.toThrow()
    expect(() => assertCanvasAssistantAction(params, 'canvas.attachment')).not.toThrow()
    for (const method of ['generate', 'canvas.edit', 'canvas.addAssetGroups', 'canvas.installSkill']) {
      expect(() => assertCanvasAssistantAction(params, method)).toThrow('工作稿')
    }
  } finally { release() }
  const regular = beginCanvasAssistantTurn({ ...scope, threadId: 'ordinary-chat' })
  try { expect(() => assertCanvasAssistantAction(scopedCanvasParams(scope, 'generate', {}), 'generate')).not.toThrow() }
  finally { regular() }
})
it('shows a persisted choice question and blocks further mutations until the next user turn', async () => {
  const scope = { projectId: 'question-project', canvasId: 'c' }, events = vi.fn()
  const release = beginCanvasAssistantTurn(scope, events)
  try {
    const params = scopedCanvasParams(scope, 'canvas.ask', { question: '使用 V8.2 吗？', options: [
      { id: 'yes', label: '是，V8.2', value: '使用 libtv-live / mj-v8.2' }, { id: 'no', label: '不是', value: '不是，我会补充' },
    ] })
    const result = await observeCanvasAssistantCall(scope, 'canvas.ask', params, async () => askCanvasUser(params))
    expect(result.status).toBe('awaiting_user')
    expect(events.mock.calls.at(-1)?.[0]).toMatchObject({ kind: 'question', status: 'done', question: { prompt: '使用 V8.2 吗？', options: expect.any(Array) } })
    for (const method of ['generate', 'canvas.edit', 'canvas.deleteNodes']) expect(() => assertCanvasAssistantAction(params, method)).toThrow('等待用户回答')
    expect(() => assertCanvasAssistantAction(params, 'canvas.read')).not.toThrow()
  } finally { release() }
  const next = beginCanvasAssistantTurn(scope)
  try { expect(() => assertCanvasAssistantAction(scopedCanvasParams(scope, 'generate', {}), 'generate')).not.toThrow() } finally { next() }
})
it('records actual scoped results and isolates display errors from the original transaction', async () => {
  const scope = { projectId: 'observed-project', canvasId: 'c' }, events = vi.fn()
  const release = beginCanvasAssistantTurn(scope, events)
  try {
    const params = scopedCanvasParams(scope, 'canvas.addNodes', { nodes: [{ title: '角色.md' }] })
    const result = { ids: ['actual-id'] }
    expect(await observeCanvasAssistantCall(scope, 'canvas.addNodes', params, async () => result)).toBe(result)
    const [start, done] = events.mock.calls.map(([event]) => event)
    expect(start).toMatchObject({ status: 'running', toolName: 'oxlyc_add_nodes' })
    expect(done).toMatchObject({ id: start.id, status: 'done', references: [{ ...scope, id: 'actual-id', kind: 'node', label: '角色.md' }] })
    events.mockImplementation(() => { throw new Error('renderer closed') })
    expect(await observeCanvasAssistantCall(scope, 'canvas.addNodes', params, async () => result)).toBe(result)
  } finally { release() }
})
it('cancels pending display steps when a lease ends and discards late replies across turns', async () => {
  const scope = { projectId: 'late-project', canvasId: 'c' }, previous = vi.fn(), next = vi.fn()
  const release = beginCanvasAssistantTurn(scope, previous)
  let finish!: (result: { ids: string[] }) => void
  const work = observeCanvasAssistantCall(scope, 'canvas.addNodes', scopedCanvasParams(scope, 'canvas.addNodes', {}),
    () => new Promise<{ ids: string[] }>(resolve => { finish = resolve }))
  release()
  const releaseNext = beginCanvasAssistantTurn(scope, next)
  try {
    finish({ ids: ['late-node'] })
    await work
    expect(previous.mock.calls.map(([activity]) => activity.status)).toEqual(['running', 'cancelled'])
    expect(next).not.toHaveBeenCalled()
  } finally { releaseNext() }
})
it('reports thrown operation failures without retaining command arguments or error payloads', async () => {
  const scope = { projectId: 'failed-project', canvasId: 'c' }, events = vi.fn(), failure = new Error('SECRET URL AND CONTENT')
  const release = beginCanvasAssistantTurn(scope, events)
  try {
    await expect(observeCanvasAssistantCall(scope, 'canvas.edit', scopedCanvasParams(scope, 'canvas.edit', { secret: 'sensitive args' }),
      async () => { throw failure })).rejects.toBe(failure)
    expect(events.mock.calls.map(([activity]) => activity.status)).toEqual(['running', 'error'])
    expect(JSON.stringify(events.mock.calls)).not.toMatch(/SECRET|sensitive/)
  } finally { release() }
})
it('cannot revive a queued native request after its lease ends and a new turn starts', () => {
  const scope = { projectId: 'native-project', canvasId: 'native-canvas' }
  const release = beginCanvasAssistantTurn(scope)
  const token = canvasTurnScopeToken(scope)
  const signedScope = verifyCanvasScopeToken(token)!
  expect(signedScope.turnLease).toBeTruthy()
  expect(scopedCanvasParams(signedScope, 'canvas.read', {})).toMatchObject({ projectId: scope.projectId })
  release()
  const nextRelease = beginCanvasAssistantTurn(scope)
  try {
    expect(() => scopedCanvasParams(signedScope, 'canvas.read', {})).toThrow('过期')
    expect(canvasTurnScopeToken(scope)).not.toBe(token)
  } finally { nextRelease() }
})
it('binds credentials to the project and canvas; tampering or full capability tokens fail', () => {
  const scope = { projectId: 'project-a', canvasId: 'canvas-one' }, token = canvasScopeToken(scope)
  const release = beginCanvasAssistantTurn(scope)
  expect(verifyCanvasScopeToken(token)).toEqual(scope)
  expect(verifyCanvasScopeToken(token + 'x')).toBeNull()
  expect(verifyCanvasScopeToken('test-only-secret')).toBeNull()
  expect(() => scopedCanvasParams(scope, 'project.create', {})).toThrow('只能')
  expect(() => scopedCanvasParams(scope, 'canvas.edit', { projectId: 'project-b' })).toThrow('其他项目')
  expect(scopedCanvasParams(scope, 'canvas.edit', { expectedCanvasId: 'wrong' })).toMatchObject({ projectId: 'project-a', expectedCanvasId: 'canvas-one' })
  const pending = scopedCanvasParams(scope, 'generate', {})
  release()
  expect(() => assertCanvasAssistantTurn(pending)).toThrow('停止')
  const nextRelease = beginCanvasAssistantTurn(scope)
  expect(() => assertCanvasAssistantTurn(pending)).toThrow('过期')
  nextRelease()
})
it('hides and rejects noncanvas tools and skill resources at the actual MCP protocol', async () => {
  const invoke = vi.fn(async () => ({ ok: true }))
  const protocol = createMcpProtocol({ send: () => {}, invoke, isAppOpen: () => true, allowedMethods: CANVAS_ASSISTANT_METHODS })
  type Response = { result: { tools: Array<{ name: string }>; resources: unknown[] }; error?: unknown }
  const call = (method: string, params = {}): Promise<Response> => new Promise(resolve => {
    protocol.collectResponse(frame => resolve(frame as Response)); protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method, params })
  })
  const listed = await call('tools/list')
  expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toContain('oxlyc_edit_canvas')
  expect(listed.result.tools.map((tool: { name: string }) => tool.name)).not.toContain('oxlyc_crew_work')
  expect((await call('tools/call', { name: 'oxlyc_create_project', arguments: {} })).error).toBeTruthy()
  expect((await call('resources/list')).result.resources).toEqual([])
  expect(invoke).not.toHaveBeenCalled()
})
