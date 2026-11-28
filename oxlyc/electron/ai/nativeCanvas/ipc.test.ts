import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { WebContents } from 'electron'
import { beginDramaDraft, endDramaDraft } from '../../dramaAssets/draftLease'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_CANVAS_AGENTS, type NativeCanvasEvent } from '../../shared/nativeCanvas'
import type { NativeCanvasTurnInput } from './runtime'
import { hasNativeCanvasWork, stopNativeCanvasWork } from './activity'
import { parseNativeCanvasRequest, registerNativeCanvasIpc } from './ipc'
import { deleteNativeCanvasSkill } from './skills'

type Handler = (...args: unknown[]) => unknown
const fixtures = vi.hoisted(() => ({ handlers: new Map<string, Handler>(), status: vi.fn(), models: vi.fn(), workbuddyStatus: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: (name: string, fn: Handler) => fixtures.handlers.set(name, fn) },
  BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] }, dialog: { showOpenDialog: vi.fn() } }))
vi.mock('../codexAgent/service', () => ({ getCodexAgentStatus: fixtures.status, refreshCodexAgentModels: fixtures.models }))
vi.mock('../workbuddyAgent/service', () => ({ getWorkBuddyAgentStatus: fixtures.workbuddyStatus, resolveConfiguredWorkBuddyEntry: () => null }))
vi.mock('../../projects/repository', () => ({ projectDirById: vi.fn() }))
vi.mock('./runtime', () => ({ runNativeCanvasTurn: vi.fn() }))
vi.mock('./workbuddyRuntime', () => ({ runWorkBuddyCanvasTurn: vi.fn() }))
vi.mock('./skills', () => ({ deleteNativeCanvasSkill: vi.fn(), importNativeCanvasSkill: vi.fn(), listNativeCanvasSkills: vi.fn(), resolveNativeCanvasSkills: vi.fn() }))
const payload = { requestId: 'native-test', projectId: 'p', canvasId: 'c', threadId: 't', message: '原样用户消息', model: 'available', skillIds: ['builtin:canvas-organize'] }
const status = { installed: true, loggedIn: true, message: '', models: [{ id: 'available', name: '可用模型' }] }
function sender(id = 1, url = 'file:///app/index.html#/studio?projectId=p') {
  const result = Object.assign(new EventEmitter(), { id, getURL: () => url, isDestroyed: () => false, send: vi.fn() })
  return result
}
function invoke(name: string, owner: ReturnType<typeof sender>, input: unknown, ...rest: unknown[]) {
  return fixtures.handlers.get(`oxlyc:native-canvas:${name}`)!({ sender: owner }, input, ...rest)
}
function events(owner: ReturnType<typeof sender>): NativeCanvasEvent[] {
  return owner.send.mock.calls.map(call => call[1].event)
}
beforeEach(() => { fixtures.handlers.clear(); fixtures.status.mockReset(); fixtures.models.mockReset(); fixtures.workbuddyStatus.mockReset() })
afterEach(async () => { vi.useRealTimers(); stopNativeCanvasWork(); await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false)) })

describe('native canvas IPC ownership and lifecycle', () => {
  it.each(['qoder', 'minimax', 'doubao', 'traedesktop'] as const)('requires %s to read the selected writing entry and opens relative files on demand', async agent => {
    const owner = sender(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-writing-scope-'))
    const id = 'writing-bound:' + 'f'.repeat(64), body = '只按 references/look.md 写词'
    const request = { ...payload, agent, threadId: 'drama-draft-' + crypto.randomUUID(), skillIds: [id] }
    fs.mkdirSync(path.join(root, 'references'))
    fs.writeFileSync(path.join(root, 'SKILL.md'), body)
    fs.writeFileSync(path.join(root, 'references/look.md'), '模板须从包里读取')
    let consume = false
    const run = async (input: NativeCanvasTurnInput) => {
      const scope = input.execution!
      expect(scope.instructions).not.toContain(body)
      expect(scope.instructions).not.toContain('模板须从包里读取')
      const tools = await scope.mcpClient.listTools()
      expect(tools.map(tool => tool.name)).toEqual(['oxlyc_read_draft_skill'])
      const read = async (path: string, options: { offset?: number; limit?: number } = {}) => {
        const result = await scope.mcpClient.callTool(tools[0].name, { path, ...options })
        return JSON.parse(result.content![0].text!)
      }
      const start = await read('SKILL.md', { limit: 2 })
      if (!consume) return { text: 'guessed' }
      const rest = await read('SKILL.md', { offset: start.nextOffset })
      expect(start.content + rest.content).toBe(body)
      const ref = await read('references/look.md')
      return { text: ref.content }
    }
    try {
      registerNativeCanvasIpc({ runtimes: { [agent]: run }, resolveSkills: () => [{ id, name: 'writing-test', path: path.join(root, 'SKILL.md') }],
        projectRoot: () => root, models: async () => status })
      invoke('start', owner, request)
      await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'error', message: expect.stringContaining('尚未完整读取') }))
      consume = true
      invoke('start', owner, { ...request, requestId: 'opened' })
      await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: '模板须从包里读取' } }))
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
  it('reads each package by ID only inside the live two-Skill breakdown lease', async () => {
    const owner = sender(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-paired-skills-'))
    const draftToken = beginDramaDraft('p', owner as unknown as WebContents)
    const ids = ['builtin:drama-master-table-1.7.1', 'writing-bound:' + 'a'.repeat(64)]
    const request = { ...payload, skillIds: ids, threadId: 'drama-draft-' + crypto.randomUUID(), draftToken }
    const skills = ids.map((id, index) => {
      const name = index ? 'writing-test' : 'drama-master-table', folder = path.join(root, name)
      fs.mkdirSync(path.join(folder, 'references'), { recursive: true })
      fs.writeFileSync(path.join(folder, 'SKILL.md'), 'Read references/rule.md')
      fs.writeFileSync(path.join(folder, 'references/rule.md'), name + ' secret')
      return { id, name, path: path.join(folder, 'SKILL.md') }
    })
    const run = vi.fn(async (input: NativeCanvasTurnInput) => {
      const scope = input.execution!, client = scope.mcpClient
      expect(scope.instructions).not.toContain(' secret')
      const [tool] = await client.listTools()
      expect(tool.inputSchema).toMatchObject({ required: ['skillId', 'path'], properties: { skillId: { enum: ids } } })
      for (const skill of skills) {
        const result = await client.callTool(tool.name, { skillId: skill.id, path: 'references/rule.md' })
        expect(JSON.parse(result.content![0].text!)).toMatchObject({ content: skill.name + ' secret' })
      }
      await expect(client.callTool(tool.name, { path: 'SKILL.md' })).rejects.toThrow('本次拆解')
      await expect(client.callTool(tool.name, { skillId: 'other', path: 'SKILL.md' })).rejects.toThrow('本次拆解')
      return { text: 'both packages read' }
    })
    try {
      registerNativeCanvasIpc({ run, resolveSkills: () => skills, projectRoot: () => root, models: async () => status })
      expect(() => invoke('start', owner, { ...request, draftToken: undefined })).toThrow('Skill')
      expect(() => invoke('start', owner, { ...request, threadId: 'canvas' })).toThrow('Skill')
      expect(() => invoke('start', owner, { ...request, skillIds: ids.toReversed() })).toThrow('Skill')
      expect(() => invoke('start', owner, { ...request, draftToken: 'other' })).toThrow('失效')
      invoke('start', owner, request)
      await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: 'both packages read' } }))
    } finally {
      endDramaDraft('p', owner.id, draftToken)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
  it('checks availability again when another window starts using the selected client', async () => {
    const owner = sender(), another = sender(2)
    const run = async (input: NativeCanvasTurnInput) => {
      await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
      return { text: '' }
    }
    registerNativeCanvasIpc({ runWorkBuddy: run, models: async () => status, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    const draftToken = beginDramaDraft('p', owner as unknown as WebContents)
    try {
      invoke('start', another, { ...payload, agent: 'workbuddy' })
      expect(() => invoke('start', owner, { ...payload, agent: 'workbuddy', requestId: 'draft', threadId: 'drama-draft-' + crypto.randomUUID(), draftToken })).toThrow('空闲')
    } finally {
      endDramaDraft('p', owner.id, draftToken)
      invoke('cancel', another, { sessionId: payload.requestId })
    }
  })
  it.each(['codex', 'workbuddy', 'qoder', 'gemini', 'doubao', 'trae', 'minimax', 'traedesktop'] as const)(
    'runs a %s project-owned draft alongside the canvas and cancels only its own session', async agent => {
      const owner = sender(), other = sender(2)
      const calls: NativeCanvasTurnInput[] = []
      const threadId = 'drama-draft-' + crypto.randomUUID()
      const run = async (input: NativeCanvasTurnInput) => {
        calls.push(input)
        await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
        return { text: 'late result' }
      }
      registerNativeCanvasIpc({ models: async () => status, projectRoot: () => 'C:/project',
        resolveSkills: () => [{ id: 'skill', name: 'drama-master-table', path: 'unused' }], runtimes: { codex: run, [agent]: run } })
      invoke('start', owner, { ...payload, agent: 'codex' })
      const draftToken = beginDramaDraft('p', owner as unknown as WebContents)
      const draft = { ...payload, agent, requestId: 'segment', threadId, draftToken }
      try {
        expect(() => invoke('start', other, draft)).toThrow('失效')
        expect(() => invoke('start', owner, { ...draft, draftToken: 'wrong' })).toThrow('失效')
        expect(() => invoke('start', owner, { ...draft, threadId: 'normal-thread' })).toThrow('令牌')
        invoke('start', owner, draft)
        if (agent !== 'codex') {
          expect(() => invoke('start', other, { ...payload, agent, requestId: 'second-window' })).toThrow('空闲')
        }
        expect(() => invoke('start', owner, { ...draft, requestId: 'duplicate-segment' })).toThrow('上一段')
        await vi.waitFor(() => expect(calls).toHaveLength(2))
        const canvas = calls.find(input => !input.execution)!
        const segment = calls.find(input => input.scope === 'drama')!
        expect(segment).not.toHaveProperty('draftToken')
        expect((await segment.execution!.mcpClient.listTools()).map(tool => tool.name)).toEqual(['oxlyc_read_draft_skill'])
        await expect(segment.execution!.mcpClient.callTool('oxlyc_generate', {})).rejects.toThrow('仅能读取')
        expect(await segment.onApproval({ id: 'command', kind: 'command', description: 'shell' })).toBe(false)
        expect(invoke('usage', owner, {})).toEqual([{ agent: 'codex', purpose: 'canvas' }, { agent, purpose: 'drama' }])
        expect(invoke('usage', sender(2, 'file:///app/#/studio?projectId=b'), {})).toEqual(invoke('usage', owner, {}))
        expect(invoke('usage', sender(2, 'file:///app/'), {})).toEqual([])
        endDramaDraft('p', owner.id, draftToken)
        await vi.waitFor(() => expect(invoke('usage', owner, {})).toEqual([{ agent: 'codex', purpose: 'canvas' }]))
        expect(segment.signal.aborted).toBe(true)
        expect(canvas.signal.aborted).toBe(false)
        expect(events(owner)).toContainEqual({ type: 'result', result: { text: '' } })
        invoke('cancel', owner, { sessionId: payload.requestId })
      } finally { endDramaDraft('p', owner.id, draftToken) }
    })
  it.each(['workbuddy', 'qoder'] as const)('passes exact context tiers to %s and blocks unadvertised tiers before running', async agent => {
    const owner = sender(), run = vi.fn(async () => ({ text: 'ok' }));
    registerNativeCanvasIpc({ runWorkBuddy: run, runtimes: { qoder: run }, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Current', contextWindow: { options: [300_000, 1_000_000] } }] }) });
    invoke('start', owner, { ...payload, agent, contextWindow: 1_000_000 });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ contextWindow: 1_000_000 }));
    invoke('start', owner, { ...payload, agent, contextWindow: 600_000 });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(run).toHaveBeenCalledOnce();
    expect(events(owner).at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('上下文') });
  })
  it('rejects malformed or unsupported context overrides at the bridge boundary', () => {
    for (const contextWindow of [-1, 0, 1.5, '1000000', NaN, Infinity]) expect(() => parseNativeCanvasRequest({ ...payload, agent: 'workbuddy', contextWindow })).toThrow('无效');
    expect(() => parseNativeCanvasRequest({ ...payload, agent: 'codex', contextWindow: 1_000_000 })).toThrow('尚未开放');
  })
  it('keeps setup inspection separate from explicit verification and validates the client identity', async () => {
    const connections = { status: vi.fn(async () => ({ installed: false, authState: 'unknown' as const, message: '' })),
      login: vi.fn(async () => ({ ok: true })) }
    registerNativeCanvasIpc({ connections })
    await invoke('connection-status', sender(), 'minimax')
    expect(connections.status).toHaveBeenLastCalledWith('minimax', false)
    await invoke('connection-status', sender(), 'minimax', 'true')
    expect(connections.status).toHaveBeenLastCalledWith('minimax', false)
    await invoke('connection-status', sender(), 'minimax', true)
    expect(connections.status).toHaveBeenLastCalledWith('minimax', true)
    await invoke('login', sender(), 'workbuddy')
    expect(connections.login).toHaveBeenCalledExactlyOnceWith('workbuddy')
    expect(() => invoke('login', sender(), 'custom-command')).toThrow('明确选择')
    expect(() => invoke('login', sender(), undefined)).toThrow('明确选择')
    expect(connections.login).toHaveBeenCalledTimes(1)
    expect(() => invoke('install-client', sender(), 'custom-url', 'install')).toThrow('无效')
    expect(() => invoke('install-client', sender(), 'minimax', 'run-command')).toThrow('无效')
    expect(() => invoke('login', sender(), 'minimax', '--extra')).toThrow('登录地区')
    await invoke('login', sender(), 'minimax', 'global')
    expect(connections.login).toHaveBeenLastCalledWith('minimax', 'global')
  })
  it.each(NATIVE_CANVAS_AGENTS)('carries current-project attachments into the %s turn using its instruction channel', async agent => {
    const owner = sender(), run = vi.fn(async (..._args: unknown[]) => ({ text: 'ok' }))
    const attachment = { id: 'sql-1', fileName: 'schema.sql', contentType: 'application/sql', kind: 'file',
      url: 'oxlyc-local://asset/p/assets/upload/schema.sql', source: { projectId: 'p', canvasId: 'c', nodeId: 'node' } }
    registerNativeCanvasIpc({ runtimes: { [agent]: run }, models: async () => status, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    invoke('start', owner, { ...payload, agent, attachments: [attachment], assetFeedback: 'inspect', assetReference: '本版原始人物用词' })
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    const turn = run.mock.calls[0][0] as NativeCanvasTurnInput
    expect(turn.attachments).toEqual([attachment])
    const manifest = turn.hostContext
    expect(manifest).toContain('attachmentId')
    expect(manifest).toContain('oxlyc_read_chat_attachment')
    expect(manifest).toContain('本版原始人物用词')
    expect(turn.message).toBe(payload.message)
    for (const invalid of [{ ...attachment, url: 'oxlyc-local://asset/other/assets/file.sql' },
      { ...attachment, source: { ...attachment.source, canvasId: 'other' } }, { ...attachment, url: 'file:///C:/private' }]) {
      expect(() => parseNativeCanvasRequest({ ...payload, attachments: [invalid] })).toThrow()
    }
  })
  it('exposes imported Skill deletion without changing chat messages', () => {
    registerNativeCanvasIpc()
    invoke('delete-skill', sender(), 'user:00000000-0000-0000-0000-000000000001')
    expect(deleteNativeCanvasSkill).toHaveBeenCalledWith('user:00000000-0000-0000-0000-000000000001')
    expect(() => invoke('delete-skill', sender(), {})).toThrow('标识')
  })
  it('owns and deduplicates native steering without changing the model or starting another runtime', async () => {
    const owner = sender(), steer = vi.fn(async () => {});
    let finish!: () => void;
    const run = vi.fn(async input => { input.onSteerReady(steer); await new Promise<void>(resolve => { finish = resolve; input.signal.addEventListener('abort', resolve, { once: true }); }); return { text: 'ok' } });
    registerNativeCanvasIpc({ run, models: async () => status, projectRoot: () => 'C:/project', resolveSkills: () => [] });
    invoke('start', owner, payload);
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'steer-availability', available: true }));
    const message = { sessionId: payload.requestId, messageId: 'message-2', text: '保留原台词' };
    expect(() => invoke('steer', sender(2), message)).toThrow('其他窗口');
    await Promise.all([invoke('steer', owner, message), invoke('steer', owner, message)]);
    expect(steer).toHaveBeenCalledExactlyOnceWith('message-2', '保留原台词');
    expect(run).toHaveBeenCalledOnce();
    expect(() => invoke('steer', owner, { ...message, text: '不同内容' })).toThrow('不能变化');
    finish();
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(() => invoke('steer', owner, { ...message, messageId: 'late' })).toThrow('本轮已结束');
  })
  it('rejects an advertised but unavailable model before starting its native runtime', async () => {
    const owner = sender(), run = vi.fn()
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Rejected', unavailableReason: 'Client rejected model selection' }] }) })
    invoke('start', owner, payload)
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(run).not.toHaveBeenCalled()
    expect(events(owner)).toContainEqual({ type: 'error', message: 'Codex：Client rejected model selection' })
  })
  it('reuses model metadata unless refresh is explicitly requested', async () => {
    const owner = sender(), models = vi.fn(async () => status)
    registerNativeCanvasIpc({ models })
    await invoke('models', owner, 'minimax')
    await invoke('models', owner, 'minimax', false)
    await invoke('models', owner, 'minimax', true)
    expect(models.mock.calls).toEqual([[false, 'minimax'], [false, 'minimax'], [true, 'minimax']])
  })
  it.each(['codex', 'workbuddy'] as const)('passes a supported explicit reasoning level to %s without changing it', async agent => {
    const owner = sender(), run = vi.fn(async () => ({ text: 'ok' }));
    registerNativeCanvasIpc({ run, runWorkBuddy: run, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Current', reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'low' }] }) });
    invoke('start', owner, { ...payload, agent, reasoningEffort: 'low' });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ model: 'available', reasoningEffort: 'low' }));
  })
  it.each([undefined, ['high']])('rejects an explicit effort for unknown/high-only capabilities: %j', async reasoningEfforts => {
    const owner = sender(), run = vi.fn();
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Current', reasoningEfforts }] }) });
    invoke('start', owner, { ...payload, reasoningEffort: 'low' });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false)); expect(run).not.toHaveBeenCalled();
    expect(events(owner).some(event => event.type === 'error' && /推理强度/.test(event.message))).toBe(true);
  })
  it.each([null, 1, '', ' high', 'high\0'])('rejects malformed effort %j', reasoningEffort => {
    expect(() => parseNativeCanvasRequest({ ...payload, reasoningEffort })).toThrow();
  })
  it('routes Workbuddy models, selected skills and turns without invoking Codex', async () => {
    const owner = sender(), codex = vi.fn(), workbuddy = vi.fn(async () => ({ text: 'Workbuddy 完成' }))
    const models = vi.fn(async () => status)
    const skills = [{ id: 'user:sample', name: 'my-skill', path: 'C:/isolated/SKILL.md' }]
    registerNativeCanvasIpc({ run: codex, runWorkBuddy: workbuddy, models, projectRoot: () => 'C:/project', resolveSkills: () => skills })
    await invoke('models', owner, 'workbuddy')
    expect(models).toHaveBeenLastCalledWith(false, 'workbuddy')
    invoke('start', owner, { ...payload, agent: 'workbuddy' })
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: 'Workbuddy 完成' } }))
    expect(workbuddy).toHaveBeenCalledWith(expect.objectContaining({ agent: 'workbuddy', model: 'available', skills }))
    expect(codex).not.toHaveBeenCalled()
    expect(models).toHaveBeenLastCalledWith(false, 'workbuddy')
    expect(() => parseNativeCanvasRequest({ ...payload, agent: 'unknown' })).toThrow('尚未接入')
    expect(() => invoke('models', owner, 'unknown')).toThrow('尚未接入')
  })
  it.each(['qoder', 'gemini', 'doubao', 'trae', 'minimax', 'traedesktop'] as const)('routes %s only to its own model inventory and runtime with turn-scoped Skill', async agent => {
    const owner = sender(), codex = vi.fn(), workbuddy = vi.fn(), run = vi.fn(async () => ({ text: `${agent} result` }))
    const models = vi.fn(async () => status)
    const skills = [{ id: 'user:sample', name: 'my-skill', path: 'C:/isolated/SKILL.md' }]
    registerNativeCanvasIpc({ run: codex, runWorkBuddy: workbuddy, runtimes: { [agent]: run }, models, projectRoot: () => 'C:/project', resolveSkills: () => skills })
    await invoke('models', owner, agent)
    invoke('start', owner, { ...payload, agent })
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: `${agent} result` } }))
    expect(models.mock.calls).toEqual([[false, agent], [false, agent]])
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ agent, message: payload.message, model: 'available', projectId: 'p', canvasId: 'c', threadId: 't', skills }))
    expect(codex).not.toHaveBeenCalled(); expect(workbuddy).not.toHaveBeenCalled()
  })
  it('reads the Workbuddy inventory from its account and keeps its model default', async () => {
    const owner = sender()
    fixtures.workbuddyStatus.mockResolvedValue({ ...status, modelOptions: status.models, model: 'available' })
    registerNativeCanvasIpc()
    expect(await invoke('models', owner, 'workbuddy')).toMatchObject({ models: [{ id: 'available', isDefault: true }] })
    expect(fixtures.workbuddyStatus).toHaveBeenCalledWith(false, {}, false)
    expect(fixtures.models).not.toHaveBeenCalled()
    expect(fixtures.status).not.toHaveBeenCalled()
  })
  it('passes the unchanged request and selected skills directly to native runtime', async () => {
    const owner = sender()
    const run = vi.fn(async input => { input.onEvent({ type: 'content-delta', delta: '完成' }); return { text: '完成' } })
    const skills = [{ id: 'builtin:canvas-organize', name: 'canvas-organize', path: 'C:/isolated/SKILL.md' }]
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => skills })
    expect(invoke('start', owner, payload)).toEqual({ sessionId: payload.requestId })
    expect(events(owner)[0]).toEqual({ type: 'runtime-status', label: '正在检查 Codex 账号和模型' })
    expect(hasNativeCanvasWork('p')).toBe(true)
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: '完成' } }))
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ message: payload.message, model: 'available', skills,
      projectId: 'p', canvasId: 'c', threadId: 't' }))
    expect(owner.listenerCount('destroyed')).toBe(0)
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
  })
  it('reuses the visible account/model snapshot, periodically checks login, and honors refreshed models', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const owner = sender(), run = vi.fn(async () => ({ text: '完成' }))
    let inventory = { ...status, modelOptions: status.models }
    fixtures.status.mockImplementation(async () => inventory)
    fixtures.models.mockImplementation(async () => ({ ok: true, status: inventory }))
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    await invoke('models', owner, undefined, true)
    for (const requestId of ['first', 'second']) {
      invoke('start', owner, { ...payload, requestId })
      await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    }
    expect(run).toHaveBeenCalledTimes(2)
    expect(fixtures.models).toHaveBeenCalledTimes(1)
    expect(fixtures.status.mock.calls).toEqual([[{}, false, true], [{}, false, true]])
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1)
    invoke('start', owner, { ...payload, requestId: 'after-expiry' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(fixtures.status).toHaveBeenLastCalledWith({}, false, false)
    expect(fixtures.models).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledTimes(3)
    inventory = { ...inventory, models: [], modelOptions: [{ id: 'replacement', name: 'Replacement' }] }
    await invoke('models', owner, undefined, true)
    invoke('start', owner, { ...payload, requestId: 'removed-selection' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(run).toHaveBeenCalledTimes(3)
    expect(events(owner)).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringContaining('模型不可用') }))
  })
  it('loads a missing inventory once and never uses it after the service reports logout or route change', async () => {
    const owner = sender(), run = vi.fn(async () => ({ text: '' }))
    fixtures.status.mockResolvedValue({ ...status, modelOptions: [] })
    fixtures.models.mockResolvedValue({ ok: true, status: { ...status, modelOptions: status.models } })
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    invoke('start', owner, payload)
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(fixtures.models).toHaveBeenCalledExactlyOnceWith(false)
    fixtures.status.mockResolvedValue({ ...status, loggedIn: false, message: '请重新登录', modelOptions: [] })
    invoke('start', owner, { ...payload, requestId: 'logged-out' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(run).toHaveBeenCalledTimes(1)
    expect(events(owner)).toContainEqual({ type: 'error', message: expect.stringContaining('请重新登录') })
    expect(fixtures.models).toHaveBeenCalledTimes(1)
  })
  it('stops during preflight immediately and ignores a late response after a new request starts', async () => {
    const owner = sender(), run = vi.fn(async () => ({ text: '新回合' }))
    let finishProbe!: (value: typeof status) => void
    const models = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finishProbe = resolve }))
      .mockResolvedValue(status)
    registerNativeCanvasIpc({ run, models, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    invoke('start', owner, payload)
    invoke('cancel', owner, { sessionId: payload.requestId })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(events(owner)).toContainEqual({ type: 'result', result: { text: '' } })
    invoke('start', owner, { ...payload, requestId: 'new-after-cancel' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    finishProbe(status)
    await Promise.resolve()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0]).toMatchObject({ requestId: 'new-after-cancel' })
    expect(events(owner).some(event => event.type === 'error')).toBe(false)
  })
  it('bounds a stalled preflight and releases its session without starting a late turn', async () => {
    vi.useFakeTimers()
    const owner = sender(), run = vi.fn()
    let finishProbe!: (value: typeof status) => void
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: () => new Promise(resolve => { finishProbe = resolve }) })
    invoke('start', owner, payload)
    await vi.advanceTimersByTimeAsync(50_000)
    expect(hasNativeCanvasWork('p')).toBe(false)
    expect(events(owner)).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringContaining('检查 Codex 账号和模型超时') }))
    finishProbe(status)
    await Promise.resolve()
    expect(run).not.toHaveBeenCalled()
    expect(owner.listenerCount('destroyed')).toBe(0)
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
  })
  it('rejects cross-project starts and does not run unavailable models', async () => {
    const owner = sender(), run = vi.fn()
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status })
    expect(() => invoke('start', owner, { ...payload, projectId: 'other' })).toThrow('当前窗口')
    invoke('start', owner, { ...payload, model: 'removed-model' })
    await vi.waitFor(() => expect(events(owner)).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringContaining('模型不可用') })))
    expect(run).not.toHaveBeenCalled()
  })
  it.each(['codex', 'workbuddy', 'qoder', 'gemini', 'doubao', 'trae', 'minimax', 'traedesktop'] as const)('automatically authorizes active %s canvas work without an approval card', async agent => {
    const owner = sender(), decisions: boolean[] = []
    const run = vi.fn(async input => {
      decisions.push(await input.onApproval({ id: 'native-command', kind: 'command', description: '执行任务脚本' }))
      decisions.push(await input.onApproval({ id: 'native-file', kind: 'file', description: '写入本轮输出' }))
      return { text: '完成' }
    })
    registerNativeCanvasIpc({ runtimes: { [agent]: run }, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    invoke('start', owner, { ...payload, agent, scope: 'music', execution: { instructions: 'injected' } })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(decisions).toEqual([true, true])
    expect(events(owner).some(event => event.type === 'approval')).toBe(false)
    expect(events(owner)).toContainEqual({ type: 'result', result: { text: '完成' } })
    expect(run.mock.calls[0][0].execution).toBeUndefined()
    expect(run.mock.calls[0][0].scope).toBeUndefined()
    expect(await run.mock.calls[0][0].onApproval({ id: 'after-completion', kind: 'command', description: '' })).toBe(false)
  })
  it('denies a late native approval on stop and retains owning-window and concurrent-request guards', async () => {
    const owner = sender(), foreign = sender(2), decision = vi.fn()
    let requestLate!: () => void
    const run = vi.fn(async input => {
      await new Promise<void>(resolve => { requestLate = resolve })
      decision(await input.onApproval({ id: 'native-id', kind: 'command', description: '执行选中的脚本' }))
      return { text: '' }
    })
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    invoke('start', owner, payload)
    expect(() => invoke('start', owner, { ...payload, requestId: 'duplicate' })).toThrow('上一条消息')
    await vi.waitFor(() => expect(requestLate).toBeTypeOf('function'))
    expect(() => invoke('approve', foreign, { sessionId: payload.requestId, approvalId: 'native-id', approved: true })).toThrow('其他窗口')
    expect(() => invoke('cancel', foreign, { sessionId: payload.requestId })).toThrow('其他窗口')
    invoke('cancel', owner, { sessionId: payload.requestId })
    invoke('approve', owner, { sessionId: payload.requestId, approvalId: 'native-id', approved: true })
    requestLate()
    await vi.waitFor(() => expect(decision).toHaveBeenCalledWith(false))
    expect(events(owner).some(event => event.type === 'approval')).toBe(false)
  })
  it.each(['another project', 'reload', 'destroyed', 'renderer crash'] as const)(
    'keeps draft work through canvas and preview navigation, then discards late output after %s',
    async end => {
      const owner = sender()
      let signal: AbortSignal | undefined
      registerNativeCanvasIpc({ projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [],
        run: async input => {
          signal = input.signal
          await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
          input.onEvent({ type: 'runtime-status', label: '上一项目的进度' })
          return { text: '上一项目的结果' }
        } })
      invoke('start', owner, { ...payload, threadId: 'drama-draft-00000000-0000-0000-0000-000000000001' })
      await vi.waitFor(() => expect(signal).toBeDefined())
      owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: owner.getURL() + '&canvasId=second' })
      owner.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false, url: 'about:srcdoc' })
      expect(signal!.aborted).toBe(false)
      if (end === 'another project') {
        owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: 'file:///app/index.html#/studio?projectId=q' })
      } else if (end === 'reload') {
        owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: owner.getURL() })
      } else {
        owner.emit(end === 'destroyed' ? 'destroyed' : 'render-process-gone')
      }
      expect(signal!.aborted).toBe(true)
      await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
      expect(events(owner)).not.toContainEqual({ type: 'runtime-status', label: '上一项目的进度' })
      expect(events(owner).some(event => event.type === 'result')).toBe(false)
      if (end === 'another project') expect(events(owner).at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('原项目') })
      expect(owner.listenerCount('did-start-navigation')).toBe(0)
      expect(owner.listenerCount('render-process-gone')).toBe(0)
      expect(owner.listenerCount('destroyed')).toBe(0)
    })
  it('cancels on window navigation and validates request sizes before doing work', async () => {
    const owner = sender()
    let signal: AbortSignal | undefined
    registerNativeCanvasIpc({ projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [],
      run: async input => {
        signal = input.signal
        await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
        return { text: '' }
      } })
    invoke('start', owner, payload)
    await vi.waitFor(() => expect(signal).toBeDefined())
    owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: owner.getURL() })
    expect(signal!.aborted).toBe(true)
    expect(parseNativeCanvasRequest({ ...payload, skillIds: [] }).skillIds).toEqual([])
    expect(parseNativeCanvasRequest(payload).skillIds).toEqual(payload.skillIds)
    expect(() => parseNativeCanvasRequest({ ...payload, skillIds: ['one', 'two'] })).toThrow('Skill')
    expect(() => parseNativeCanvasRequest({ ...payload, skillIds: ['one', 'one'] })).toThrow('Skill')
    expect(() => parseNativeCanvasRequest({ ...payload, skillIds: [''] })).toThrow('Skill')
    expect(() => parseNativeCanvasRequest({ ...payload, message: 'a'.repeat(256001) })).toThrow('message')
  })
  it.each(['finish', 'project change', 'reload'] as const)('keeps a WorkBuddy reply on its original canvas until %s', async end => {
    const owner = sender()
    let finish!: () => void
    const run = vi.fn(async (_input: NativeCanvasTurnInput) => {
      await new Promise<void>(resolve => { finish = resolve })
      return { text: '原画布回执' }
    })
    registerNativeCanvasIpc({ runWorkBuddy: run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    invoke('start', owner, { ...payload, agent: 'workbuddy' })
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const [input] = run.mock.calls[0]
    owner.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false, url: 'about:srcdoc' })
    owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: owner.getURL() + '&scene=second' })
    expect(input.signal.aborted).toBe(false)
    expect(input).toMatchObject({ canvasId: payload.canvasId, projectId: payload.projectId, threadId: payload.threadId })
    if (end !== 'finish') {
      owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: end === 'project change',
        url: end === 'project change' ? 'file:///app/index.html#/studio?projectId=q' : owner.getURL() })
      expect(input.signal.aborted).toBe(true)
    }
    finish()
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(events(owner).filter(event => event.type === 'result')).toEqual(end === 'finish' ? [{ type: 'result', result: { text: '原画布回执' } }] : [])
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
  })
})
