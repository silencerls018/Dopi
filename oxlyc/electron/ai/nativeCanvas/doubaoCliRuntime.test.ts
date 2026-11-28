import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import type { RpcLaunch } from '../codexAgent/rpcClient'
import { AcpRpc, type AcpFrame } from './acpRpc'
import { runDoubaoCliCanvasTurn } from './doubaoCliRuntime'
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

function transport(replies: string[], loaded = 'native-1', onPrompt?: (send: (frame: AcpFrame) => unknown) => void) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), kill: vi.fn(), exitCode: null, signalCode: null })
  const write = (frame: AcpFrame) => child.stdout.write(JSON.stringify(frame) + '\n')
  const frames: AcpFrame[] = []
  child.stdin.on('data', bytes => {
    const frame: AcpFrame = JSON.parse(bytes.toString())
    frames.push(frame)
    if (!frame.method) return
    const result = frame.method === 'initialize' ? { protocolVersion: 1, agentInfo: { name: 'doubao' }, agentCapabilities: { loadSession: true } }
      : frame.method === 'session/load' ? { sessionId: loaded } : frame.method === 'session/new' ? { sessionId: 'native-1' } : { stopReason: 'end_turn' }
    queueMicrotask(() => {
      if (frame.method === 'session/prompt') {
        onPrompt?.(write)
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

it('requires a verified login and uses only the model and effort options the CLI returned', async () => {
  const probe = vi.fn().mockResolvedValueOnce({ installed: true, authenticated: false, message: '需要登录' })
    .mockResolvedValue({ installed: true, authenticated: true, message: '已登录' })
  const list = vi.fn(async () => [{ id: 'x', name: 'X', isDefault: true, efforts: ['high'], defaultEffort: 'high' }])
  const inventory = createDoubaoCliCanvasModelInventory(probe, list)
  expect(await inventory(false)).toMatchObject({ loggedIn: false, models: [] })
  expect(list).not.toHaveBeenCalled()
  expect((await inventory(true)).models).toEqual([{ id: 'x', name: 'X', isDefault: true,
    reasoningEfforts: ['high'], defaultReasoningEffort: 'high' }])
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
