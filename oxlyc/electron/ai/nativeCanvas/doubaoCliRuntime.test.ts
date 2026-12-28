import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import type { RpcLaunch } from '../codexAgent/rpcClient'
import { AcpRpc, type AcpFrame } from './acpRpc'
import { runDoubaoCliCanvasTurn } from './doubaoCliRuntime'
import { runInterruptibleTurn } from './interruptibleTurn'
import { DoubaoCliLoginRequired } from '../doubaoCli/service'
import { createDoubaoCliCanvasModelInventory } from './doubaoCliModelInventory'
import { nativeCanvasSessionStore } from './sessionStore'
import type { NativeCanvasTurnInput } from './runtime'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
})

function setup() {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-doubao-cli-test-'))
  roots.push(projectRoot)
  const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'real_canvas_result' }] }))
  const beginTurn = vi.fn(() => vi.fn())
  const input: NativeCanvasTurnInput = { agent: 'doubaocli', threadId: 'thread', canvasId: 'canvas', projectId: 'project',
    projectRoot, message: 'read selected node', selectedNodeIds: ['node1'], model: 'verified-model', reasoningEffort: 'high',
    skills: [], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(),
    execution: { beginTurn, instructions: 'Use scoped tools', mcpClient: {
      listTools: async () => [{ name: 'read', inputSchema: { type: 'object' } }], callTool,
    } } }
  return { input, callTool, beginTurn }
}

function transport(replies: string[], loaded = 'native-1', onPrompt?: (send: (frame: AcpFrame) => unknown, request: AcpFrame) => unknown,
  session: Record<string, unknown> = {}) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), kill: vi.fn(), exitCode: null, signalCode: null })
  const write = (frame: AcpFrame) => child.stdout.write(JSON.stringify(frame) + '\n')
  const frames: AcpFrame[] = []
  child.stdin.on('data', bytes => {
    const frame: AcpFrame = JSON.parse(bytes.toString())
    frames.push(frame)
    if (!frame.method) return
    const result = frame.method === 'initialize' ? { protocolVersion: 1, agentInfo: { name: 'doubao' }, agentCapabilities: { loadSession: true } }
      : frame.method === 'session/load' ? { ...session, sessionId: loaded } : frame.method === 'session/new' ? { ...session, sessionId: 'native-1' } : { stopReason: 'end_turn' }
    queueMicrotask(() => {
      if (frame.method === 'session/prompt') {
        if (onPrompt?.(write, frame) === 'handled') return
        write({ method: 'session/update', params: { sessionId: 'stale', update: { sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'another conversation' } } } })
        write({ id: 'permission', method: 'session/request_permission', params: { sessionId: 'native-1' } })
        write({ method: 'session/update', params: { sessionId: 'native-1', update: { sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: replies.shift() } } } })
      }
      write({ id: frame.id, result })
    })
  })
  const launch = vi.fn(() => child)
  return { frames, launch, deps: { locate: () => 'official-cli', launch: launch as unknown as RpcLaunch } }
}

it('blocks unsupported context overrides and conflicting session effort before prompting', async () => {
  const { input } = setup()
  const cli = transport([], 'native-1', undefined, { configOptions: [{ id: 'effort', currentValue: 'low' }] })
  await expect(runDoubaoCliCanvasTurn({ ...input, contextWindow: 128000 }, cli.deps)).rejects.toThrow('上下文窗口')
  expect(cli.launch).not.toHaveBeenCalled()
  await expect(runDoubaoCliCanvasTurn(input, cli.deps)).rejects.toThrow('推理强度')
  expect(cli.frames.some(frame => frame.method === 'session/prompt')).toBe(false)
})

it('does not open a turn if cancelled during client discovery', async () => {
  const { input, beginTurn } = setup()
  const cli = transport(['完成']), controller = new AbortController()
  await expect(runDoubaoCliCanvasTurn({ ...input, signal: controller.signal }, { ...cli.deps,
    locate: () => { controller.abort(); return 'fixture' },
  })).rejects.toThrow()
  expect(beginTurn).not.toHaveBeenCalled()
  expect(cli.launch).not.toHaveBeenCalled()
})

it('accepts a poem outside an envelope without invoking or discovering host tools', async () => {
  const { input } = setup()
  delete input.execution
  const text = '晚风掠过青山。'
  const cli = transport([text])
  const createMcp = vi.fn(() => { throw new Error('Unexpected canvas discovery') })
  await expect(runDoubaoCliCanvasTurn({ ...input, message: '写首诗' }, { ...cli.deps, createMcp })).resolves.toEqual({ text })
  expect(createMcp).not.toHaveBeenCalled()
})

it('answers a plain canvas question without loading the backing catalog', async () => {
  const { input } = setup()
  delete input.execution
  input.message = '把这句话写短一点'
  const cli = transport([JSON.stringify({ content: '简写', tool_calls: [] })])
  const createMcp = vi.fn(() => { throw new Error('Unexpected canvas discovery') })
  await expect(runDoubaoCliCanvasTurn(input, { ...cli.deps, createMcp })).resolves.toEqual({ text: '简写' })
  const prompt = JSON.stringify(cli.frames.find(frame => frame.method === 'session/prompt')?.params)
  expect(prompt).toContain('oxlyc_canvas_directory')
  expect(prompt).toContain('oxlyc_canvas_run')
  expect(createMcp).not.toHaveBeenCalled()
})

it('never suggests a host counter or file command in inline tool-free writing', async () => {
  const { input } = setup()
  delete input.execution
  input.threadId = 'drama-draft-' + crypto.randomUUID()
  const cli = transport(['交付成品'])
  await expect(runDoubaoCliCanvasTurn(input, cli.deps)).resolves.toEqual({ text: '交付成品' })
  const sent = JSON.stringify(cli.frames.find(frame => frame.method === 'session/prompt')?.params)
  expect(sent).not.toMatch(/oxlyc_count_prompt_characters|oxlyc_read_draft_skill|tool_calls/)
})

it('sends real scoped receipts to the same session and loads only that ID on the next turn', async () => {
  const { input, callTool } = setup()
  const reply = JSON.stringify({ content: '完成', tool_calls: [] })
  const first = transport([JSON.stringify({ content: '', tool_calls: [{ name: 'read', arguments: {} }] }), reply])
  expect(await runDoubaoCliCanvasTurn(input, first.deps)).toEqual({ text: '完成' })
  expect(first.launch).toHaveBeenCalledWith('official-cli', ['acp', 'serve', '--permission-mode', 'plan', '--model', 'verified-model', '--effort', 'high'],
    expect.objectContaining({ cwd: nativeCanvasSessionStore(input).workspace, windowsHide: true }))
  expect(first.frames).toContainEqual(expect.objectContaining({ id: 'permission', result: { outcome: { outcome: 'cancelled' } } }))
  const prompts = first.frames.filter(frame => frame.method === 'session/prompt').map(frame => JSON.stringify(frame.params))
  expect(prompts[0]).toContain('node1')
  expect(prompts[0]).not.toContain('real_canvas_result')
  expect(prompts[1]).toContain('real_canvas_result')
  expect(callTool).toHaveBeenCalledOnce()
  const next = transport([reply])
  expect(await runDoubaoCliCanvasTurn(input, next.deps)).toEqual({ text: '完成' })
  expect(next.frames.find(frame => frame.method === 'session/load')?.params?.sessionId).toBe('native-1')
  const mismatch = transport([], 'other-session')
  await expect(runDoubaoCliCanvasTurn(input, mismatch.deps)).rejects.toThrow('其他会话')
  expect(mismatch.frames.some(frame => frame.method === 'session/prompt')).toBe(false)
  expect(nativeCanvasSessionStore(input).read()?.nativeThreadId).toBe('native-1')
})

it('validates the entire proposed tool batch before executing any scoped call', async () => {
  const { input, callTool } = setup()
  const cli = transport([JSON.stringify({ content: '', tool_calls: [
    { name: 'read', arguments: {} }, { name: 'read', arguments: { projectId: 'other' } },
  ] })])
  await expect(runDoubaoCliCanvasTurn(input, cli.deps)).rejects.toThrow('其他项目')
  expect(callTool).not.toHaveBeenCalled()
})

it('stops the exact active ACP session and never executes late tool proposals after cancellation', async () => {
  const { input, callTool } = setup()
  const controller = new AbortController()
  input.signal = controller.signal
  const cli = transport([JSON.stringify({ content: '', tool_calls: [{ name: 'read', arguments: {} }] })], 'native-1', () => controller.abort())
  await expect(runDoubaoCliCanvasTurn(input, cli.deps)).rejects.toThrow('已停止')
  expect(cli.frames).toContainEqual(expect.objectContaining({ method: 'session/cancel', params: { sessionId: 'native-1' } }))
  expect(callTool).not.toHaveBeenCalled()
})

it.each(['acknowledged', 'rejected', 'empty'])('checks the receipt for a replacement prompt in the same ACP session (%s)', async outcome => {
  const { input, callTool } = setup()
  const mcp = input.execution!.mcpClient
  delete input.execution
  const feedback = '请显示原图', ready = vi.fn<NonNullable<NativeCanvasTurnInput['onSteerReady']>>()
  let sent!: Promise<void>, respond!: () => void
  const delivered = vi.fn()
  const first = transport([JSON.stringify({ content: '', tool_calls: [{ name: 'read', arguments: {} }] })], 'native-1', send => {
    send({ method: 'session/update', params: { sessionId: 'native-1', update: { sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: 'unrelated previous prompt' } } } })
    send({ method: 'session/update', params: { sessionId: 'native-1', update: { sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: '' } } } })
    expect(ready.mock.calls.some(([handler]) => !!handler)).toBe(false)
    send({ method: 'session/update', params: { sessionId: 'native-1', update: { sessionUpdate: 'user_message_chunk',
      content: { type: 'text', text: input.message } } } })
    const action = ready.mock.calls.find(([, mode]) => mode === 'interrupt')?.[0]
    if (!action) throw new Error('The active CLI prompt did not advertise stop-and-send')
    sent = action('row', feedback).then(delivered)
  })
  const next = transport([], 'native-1', (send, request) => {
    send({ method: 'session/update', params: { sessionId: 'other', update: { sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'unrelated activity' } } } })
    respond = () => {
      if (outcome === 'rejected') return send({ id: request.id, error: { code: -32000, message: 'provider rejected prompt' } })
      if (outcome === 'acknowledged') send({ method: 'session/update', params: { sessionId: 'native-1', update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify({ content: '这是原图', tool_calls: [] }) } } } })
      send({ id: request.id, result: { stopReason: 'end_turn' } })
    }
    return 'handled'
  })
  const launches = [first, next]
  const result = runInterruptibleTurn(turn => {
    const cli = launches.shift()
    if (!cli) throw new Error('Unexpected additional launch')
    return runDoubaoCliCanvasTurn(turn, { ...cli.deps, createMcp: () => mcp })
  }, { ...input, onSteerReady: ready })
  await vi.waitFor(() => expect(respond).toBeTypeOf('function'))
  expect(delivered).not.toHaveBeenCalled()
  expect(ready.mock.calls.some(([handler, mode]) => !!handler && mode !== 'interrupt')).toBe(false)
  if (outcome === 'acknowledged') {
    respond()
    await sent
    expect(delivered).toHaveBeenCalledOnce()
    await expect(result).resolves.toEqual({ text: '这是原图' })
  } else {
    const error = outcome === 'rejected' ? /provider rejected prompt/ : /空回复|未返回有效的画布工具 JSON/
    const rejected = Promise.all([expect(result).rejects.toThrow(error), expect(sent).rejects.toThrow(error)])
    respond()
    await rejected
    expect(delivered).not.toHaveBeenCalled()
  }
  expect(first.frames.filter(f => f.method === 'session/cancel').map(f => f.params?.sessionId)).toEqual(['native-1'])
  expect(next.frames.filter(f => f.method === 'session/load' || f.method === 'session/new').map(f => [f.method, f.params?.sessionId])).toEqual([['session/load', 'native-1']])
  const prompts = next.frames.filter(f => f.method === 'session/prompt')
  expect(prompts).toHaveLength(1)
  expect(prompts[0].params?.sessionId).toBe('native-1')
  expect(JSON.stringify(prompts[0].params?.prompt)).toContain(feedback)
  expect(nativeCanvasSessionStore(input).read()?.nativeThreadId).toBe('native-1')
  expect(callTool).not.toHaveBeenCalled()
})

it('rejects direct native tool execution and media attachments', async () => {
  const { input, callTool } = setup()
  const cli = transport(['ignored'], 'native-1', send => send({ method: 'session/update', params: {
    sessionId: 'native-1', update: { sessionUpdate: 'tool_call_update', status: 'completed' },
  } }))
  await expect(runDoubaoCliCanvasTurn(input, cli.deps)).rejects.toThrow('自身工具执行')
  expect(callTool).not.toHaveBeenCalled()
  await expect(runDoubaoCliCanvasTurn({ ...input, attachments: [{ kind: 'image', id: 'id', fileName: 'x.png',
    contentType: 'image/png', url: 'oxlyc-local://asset/x' }] }, cli.deps)).rejects.toThrow('媒体附件')
  expect(cli.launch).toHaveBeenCalledOnce()
})

it('preserves a saved session when a different host tool catalog is supplied', async () => {
  const { input } = setup()
  const cli = transport([JSON.stringify({ content: 'a', tool_calls: [] })])
  await runDoubaoCliCanvasTurn(input, cli.deps)
  const original = nativeCanvasSessionStore(input).read()
  input.execution!.mcpClient.listTools = async () => []
  await expect(runDoubaoCliCanvasTurn(input, cli.deps)).rejects.toThrow('画布工具已更新')
  expect(nativeCanvasSessionStore(input).read()).toEqual(original)
  expect(cli.launch).toHaveBeenCalledOnce()
})

it('distinguishes a later sign-out from an empty model catalog or a network error', async () => {
  const probe = vi.fn().mockResolvedValue({ installed: true, authenticated: true, message: '已登录' })
  const list = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('网络故障'))
    .mockRejectedValueOnce(new DoubaoCliLoginRequired())
  const inventory = createDoubaoCliCanvasModelInventory(probe, list)
  expect(await inventory(false)).toMatchObject({ loggedIn: true, models: [], message: expect.stringContaining('模型') })
  expect(await inventory(true)).toMatchObject({ loggedIn: true, models: [], message: '网络故障' })
  expect(await inventory(true)).toMatchObject({ loggedIn: false, models: [], message: expect.stringContaining('尚未登录') })
})

it('requires a verified login and uses only the model and effort options the CLI returned', async () => {
  const probe = vi.fn().mockResolvedValueOnce({ installed: true, authenticated: false, message: '需要登录' })
    .mockResolvedValue({ installed: true, authenticated: true, message: '已登录' })
  const list = vi.fn(async () => [{ id: 'x', name: 'X', isDefault: true, efforts: ['high'], defaultEffort: 'high' }])
  const inventory = createDoubaoCliCanvasModelInventory(probe, list)
  expect(await inventory(false)).toMatchObject({ loggedIn: false, models: [] })
  expect(list).not.toHaveBeenCalled()
  expect((await inventory(true)).models).toEqual([{ id: 'x', name: 'X', isDefault: true,
    reasoningEfforts: ['high'], defaultReasoningEffort: 'high' }])
  list.mockResolvedValueOnce([{ id: 'x', name: 'X', isDefault: true, efforts: ['low', 'low', ''], defaultEffort: 'high' }])
  expect((await inventory(true)).models).toEqual([{ id: 'x', name: 'X', isDefault: true, reasoningEfforts: ['low'] }])
})

it.skipIf(!process.env.OXLYC_DOUBAO_ACP_AUDIT_BIN)('verifies the official CLI handshake and the signed-out new-session response without sending a prompt', async () => {
  const { input } = setup()
  const root = input.projectRoot
  const appData = path.join(root, 'AppData', 'Roaming'), localAppData = path.join(root, 'AppData', 'Local')
  for (const directory of [appData, localAppData]) fs.mkdirSync(directory, { recursive: true })
  const rpc = new AcpRpc(process.env.OXLYC_DOUBAO_ACP_AUDIT_BIN!, root, ['acp', 'serve', '--permission-mode', 'plan'],
    { ...process.env, HOME: root, USERPROFILE: root, LOCALAPPDATA: localAppData, APPDATA: appData }, '豆包 CLI', value => new Error(String(value)))
  const timer = setTimeout(() => rpc.close(new Error('豆包 ACP 握手超时')), 15000)
  try {
    expect(await rpc.request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'oxlyc-native-canvas', version: '1.0.0' } })).toMatchObject({
      protocolVersion: 1, agentInfo: { name: 'doubao' }, agentCapabilities: { loadSession: true },
    })
    await expect(rpc.request('session/new', { cwd: root, mcpServers: [] })).rejects.toThrow(/authentication required|doubao login/i)
  } finally {
    // The real native client shuts down its logging/crash-reporting workers on EOF.
    if (rpc.child.exitCode === null && rpc.child.signalCode === null) {
      const exited = new Promise<void>(resolve => rpc.child.once('close', () => resolve()))
      rpc.child.stdin.end()
      await exited
    }
    clearTimeout(timer)
    rpc.close()
    await rpc.stopped
  }
}, 25000)
