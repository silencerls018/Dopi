import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runNativeCanvasTurn, nativeCanvasCodexArgs, type NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore } from './sessionStore';
import { type RpcChild, type RpcLaunch } from '../codexAgent/rpcClient';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { CREATIVE_SKILL_LOADER_TOOL } from './toolCatalogCompatibility';
import { LEGACY_FIVE_CREATIVE_SKILL_TOOL } from './legacyFiveCreativeSkillTool';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { createDraftExecution } from './draftExecution';
import { bindFixtureBreakdownTurn } from './fixtures/boundWriting';

vi.mock('../codexAgent/service', () => ({ resolveCodexAgentEntry: () => null }));

type Frame = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };
function fixture(onTurn: (send: (frame: Frame) => void) => void, onReply?: (frame: Frame, send: (frame: Frame) => void) => void,
  failResume = false, beforeThreadReply?: (request: Frame) => void | Promise<void>) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => { child.emit('close', 0); return true; }) }) as unknown as RpcChild;
  const requests: Frame[] = [];
  const send = (frame: Frame) => child.stdout.write(JSON.stringify(frame) + '\n');
  let buffer = '';
  child.stdin.on('data', chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const request = JSON.parse(buffer.slice(0, end)) as Frame; buffer = buffer.slice(end + 1); requests.push(request);
      queueMicrotask(async () => {
        if (request.method === 'initialize') send({ id: request.id, result: {} });
        else if (request.method === 'config/read') send({ id: request.id, result: { config: { mcp_servers: { unrelated: { enabled: true } } } } });
        else if (request.method === 'environment/status') send({ id: request.id, result: { status: 'ready' } });
        else if (request.method === 'thread/start' || request.method === 'thread/resume') {
          await beforeThreadReply?.(request);
          send(failResume && request.method === 'thread/resume'
            ? { id: request.id, error: { message: 'missing native history' } }
            : { id: request.id, result: { thread: { id: 'native-thread' } } });
        } else if (request.method === 'turn/start') {
          send({ id: request.id, result: { turn: { id: 'turn-1' } } });
          send({ method: 'turn/started', params: { threadId: 'native-thread', turn: { id: 'turn-1' } } });
          onTurn(send);
        } else onReply?.(request, send);
      });
    }
  });
  return { requests, child, send, launch: (() => child) as unknown as RpcLaunch };
}
const scope = { threadId: 'native-thread', turnId: 'turn-1' };
const completed = (): Frame => ({ method: 'turn/completed', params: { threadId: 'native-thread', turn: { id: 'turn-1', status: 'completed' } } });
const toolFrame = (tool = 'oxlyc_edit_canvas'): Frame => ({ id: 200, method: 'item/tool/call', params: { ...scope, callId: 'call-1', namespace: null, tool, arguments: { text: '真实修改' } } });
const directories: string[] = [];
function input(): NativeCanvasTurnInput {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-canvas-test-')); directories.push(projectRoot);
  return { projectId: projectRoot, canvasId: 'canvas-1', threadId: 'visible-1', projectRoot, message: '修改画布', model: 'selected-model',
    skills: [], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(async () => false) };
}
function dependencies(f: ReturnType<typeof fixture>, overrides = {}) {
  return { resolveEntry: () => ({ hostExe: 'fixture', installDir: 'fixture' }), launch: f.launch, timeoutMs: 1000,
    createMcpClient: () => ({ listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }],
      callTool: vi.fn(async () => ({ content: [{ type: 'text', text: '真实结果' }] })) }), ...overrides };
}

it('steers the exact active Codex turn without interrupting or starting a second turn', async () => {
  const f = fixture(() => {}, (request, send) => {
    if (request.method === 'turn/steer') send({ id: request.id, result: { turnId: 'turn-1' } });
  });
  const ready = vi.fn(), data = { ...input(), onSteerReady: ready };
  const run = runNativeCanvasTurn(data, dependencies(f));
  await vi.waitFor(() => expect(ready.mock.calls.some(([handler]) => typeof handler === 'function')).toBe(true));
  const steer = ready.mock.calls.find(([handler]) => typeof handler === 'function')![0];
  await steer('message-2', '保持原台词');
  expect(f.requests.find(request => request.method === 'turn/steer')?.params).toEqual({
    threadId: 'native-thread', expectedTurnId: 'turn-1', clientUserMessageId: 'message-2', input: [{ type: 'text', text: '保持原台词', text_elements: [] }],
  });
  expect(f.requests.filter(request => request.method === 'turn/start')).toHaveLength(1);
  expect(f.requests.some(request => request.method === 'turn/interrupt')).toBe(false);
  f.send(completed()); await run;
  await expect(steer('later', '过期补充')).rejects.toThrow('本轮已结束');
  expect(ready).toHaveBeenLastCalledWith(null);
});
afterEach(() => {
  for (const root of directories.splice(0)) {
    if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('oxlyc-native-canvas-test-')) fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('native Codex canvas sessions', () => {
  it.each([
    { preview: true, phase: 'final_answer', expected: '夜雨。' },
    { preview: true, phase: undefined, expected: '夜雨。' },
    { preview: true, phase: 'commentary', expected: '' },
    { preview: false, phase: 'final_answer', expected: '先读写作规则。夜雨' },
    { preview: false, breakdown: true, phase: 'final_answer', expected: '夜雨。' },
  ])('keeps Codex writing output separate from tool commentary (preview=$preview, phase=$phase)', async ({ preview, breakdown, phase, expected }) => {
    const data = input();
    if (preview) data.threadId = 'drama-draft-12345678-1234-1234-1234-123456789abc';
    if (breakdown) bindFixtureBreakdownTurn(data);
    const f = fixture(send => {
      const item = (method: string, data: Record<string, unknown>) => send({ method, params: { ...scope, item: data } });
      item('item/completed', { type: 'agentMessage', id: 'before', phase: 'commentary', text: '先读写作规则。' });
      item('item/started', { type: 'commandExecution', id: 'read-skill' });
      item('item/completed', { type: 'commandExecution', id: 'read-skill' });
      item('item/started', { type: 'agentMessage', id: 'after', phase });
      send({ method: 'item/agentMessage/delta', params: { ...scope, itemId: 'after', delta: '夜雨' } });
      item('item/completed', { type: 'agentMessage', id: 'after', text: '夜雨。' });
      send(completed());
    });
    const result = await runNativeCanvasTurn(data, dependencies(f));
    expect(result.text).toBe(expected);
    const deltas = vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'content-delta' ? [event.delta] : []);
    expect(deltas.join('')).toBe(expected);
  });
  it('uses an independent read-only Codex thread while the original canvas turn is still replying', async () => {
    const data = input(), canvas = fixture(() => {}), draft = fixture(send => send(completed()));
    const running = runNativeCanvasTurn(data, dependencies(canvas, { timeoutMs: 10_000 }));
    try {
      await vi.waitFor(() => expect(canvas.requests.some(frame => frame.method === 'turn/start')).toBe(true));
      const dedicated: NativeCanvasTurnInput = { ...data, scope: 'drama', threadId: 'drama-draft-' + crypto.randomUUID(),
        execution: createDraftExecution(data) };
      await runNativeCanvasTurn(dedicated, dependencies(draft));
      expect(draft.requests.find(frame => frame.method === 'thread/start')?.params).toMatchObject({
        sandbox: 'read-only', environments: [], approvalPolicy: 'never', dynamicTools: [{ name: 'oxlyc_read_draft_skill' }],
      });
      expect(draft.requests.find(frame => frame.method === 'turn/start')?.params).toMatchObject({ environments: [], approvalPolicy: 'never' });
      expect(canvas.requests.find(frame => frame.method === 'thread/start')?.params).toMatchObject({ sandbox: 'workspace-write' });
      expect(canvas.requests.some(frame => frame.method === 'turn/interrupt')).toBe(false);
      expect(nativeCanvasSessionStore(dedicated).workspace).not.toBe(nativeCanvasSessionStore(data).workspace);
    } finally {
      canvas.send(completed());
      await running;
    }
  });
  it.each([
    ['absent', false], ['five-name-enum', false], ['absent', true], ['five-name-enum', true], ['stable-loader', true],
  ] as const)('keeps %s legacy tools/history on successive resumes, attachments=%s, relaying only missing tools', async (legacy, attachments) => {
    const data = input(), first = fixture(send => send(completed()));
    const loader = { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } };
    const attachment = { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: { type: 'object' } };
    const added = [loader, ...(attachments ? [attachment] : [])];
    const relayTools = legacy === 'stable-loader' ? [attachment] : added;
    const result = { content: [{ type: 'text', text: 'LOADED_ONLY_ON_REQUEST' },
      ...(attachments ? [{ type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }] : [])] };
    await runNativeCanvasTurn(data, dependencies(first, { createMcpClient: () => ({
      listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } },
        ...(legacy === 'five-name-enum' ? [LEGACY_FIVE_CREATIVE_SKILL_TOOL] : legacy === 'stable-loader' ? [loader] : [])],
      callTool: vi.fn(),
    }) }));
    const original = nativeCanvasSessionStore(data).read();
    const mcp = { listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }, ...added],
      callTool: vi.fn(async () => result) };
    for (let turn = 0; turn < 2; turn++) {
      let server!: { url: string; http_headers: Record<string, string> };
      const request = async (method: string, params?: unknown) => {
        const response = await fetch(server.url, { method: 'POST', headers: { ...server.http_headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
        return response.json();
      };
      const next = fixture(async send => {
        for (const tool of relayTools) expect((await request('tools/call', { name: tool.name,
          arguments: tool.name === loader.name ? { name: 'quick-video-prompts' } : { attachmentId: 'attached-1' } })).result).toEqual(result);
        expect((await request('tools/call', { name: 'oxlyc_edit_canvas', arguments: {} })).error).toBeDefined();
        if (legacy === 'stable-loader') expect((await request('tools/call', { name: loader.name, arguments: {} })).error).toBeDefined();
        send(completed());
      }, undefined, false, async frame => {
        const config = frame.params?.config as { mcp_servers: Record<string, typeof server> };
        server = config.mcp_servers.oxlyc_creative_skills;
        expect(config.mcp_servers.unrelated).toEqual({ enabled: false });
        expect(server).toMatchObject({ enabled: true, required: true, enabled_tools: relayTools.map(tool => tool.name) });
        expect((await request('tools/list')).result.tools).toEqual(relayTools);
      });
      const close = vi.fn();
      await runNativeCanvasTurn(data, dependencies(next, { createMcpClient: () => mcp,
        createSkillRelay: async (...args: Parameters<typeof createWorkBuddyMcpRelay>) => {
          const relay = await createWorkBuddyMcpRelay(...args);
          return { ...relay, close: () => { close(); relay.close(); } };
        } }));
      expect(next.requests.some(frame => frame.method === 'thread/start')).toBe(false);
      expect(next.requests.find(frame => frame.method === 'thread/resume')?.params).not.toHaveProperty('dynamicTools');
      const instructions = String(next.requests.find(frame => frame.method === 'thread/resume')?.params?.developerInstructions);
      expect(instructions).toContain('oxlyc_creative_skills');
      expect(instructions.includes('outdated name enum')).toBe(legacy !== 'stable-loader');
      expect(instructions).not.toContain('LOADED_ONLY_ON_REQUEST');
      expect(instructions).not.toContain(server.http_headers.Authorization);
      expect(nativeCanvasSessionStore(data).read()).toEqual(original);
      expect(close).toHaveBeenCalledOnce();
      await expect(request('tools/list')).rejects.toThrow();
    }
    expect(mcp.callTool).toHaveBeenCalledTimes(2 * relayTools.length);
    if (legacy !== 'stable-loader') expect(mcp.callTool).toHaveBeenCalledWith(CREATIVE_SKILL_LOADER_TOOL, { name: 'quick-video-prompts' });
    if (attachments) expect(mcp.callTool).toHaveBeenCalledWith(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: 'attached-1' });
  });

  it.each(['resume-error', 'cancel', 'not-discovered'] as const)('closes the legacy attachment relay and preserves history on %s before inference', async failure => {
    const data = input(), first = fixture(send => send(completed()));
    const priorTools = [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } },
      { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } }];
    await runNativeCanvasTurn(data, dependencies(first, { createMcpClient: () => ({ listTools: async () => priorTools, callTool: vi.fn() }) }));
    const original = nativeCanvasSessionStore(data).read(), controller = new AbortController(); data.signal = controller.signal;
    let serverUrl = '';
    const close = vi.fn();
    const next = fixture(() => undefined, undefined, failure === 'resume-error', () => {
      if (failure === 'cancel') controller.abort();
    });
    await expect(runNativeCanvasTurn(data, dependencies(next, { timeoutMs: 80,
      createMcpClient: () => ({ listTools: async () => [...priorTools,
        { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: { type: 'object' } }], callTool: vi.fn() }),
      createSkillRelay: async (...args: Parameters<typeof createWorkBuddyMcpRelay>) => {
        const relay = await createWorkBuddyMcpRelay(...args); serverUrl = relay.server.url;
        return { ...relay, close: () => { close(); relay.close(); } };
      } }))).rejects.toThrow();
    expect(next.requests.some(frame => frame.method === 'turn/start' || frame.method === 'thread/start')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()).toEqual(original);
    expect(close).toHaveBeenCalledOnce();
    await expect(fetch(serverUrl)).rejects.toThrow();
    const release = beginCanvasAssistantTurn(data); release();
  });

  it.each(['other-change', 'execution-extension', 'music'] as const)('rejects Skill compatibility outside the exact canvas-only addition: %s', async variation => {
    const data = input();
    if (variation === 'music') {
      data.scope = 'music';
      const blocked = fixture(() => undefined);
      await expect(runNativeCanvasTurn(data, dependencies(blocked))).rejects.toThrow('非画布任务');
      expect(blocked.requests).toEqual([]);
      return;
    }
    await runNativeCanvasTurn(data, dependencies(fixture(send => send(completed()))));
    const original = nativeCanvasSessionStore(data).read();
    const mcp = { listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' },
      ...(variation === 'other-change' ? { description: 'changed' } : {}) }, { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: {} }], callTool: vi.fn() };
    if (variation === 'execution-extension') data.execution = { instructions: 'music', mcpClient: mcp, beginTurn: () => () => undefined };
    const next = fixture(() => undefined), createSkillRelay = vi.fn();
    await expect(runNativeCanvasTurn(data, dependencies(next, { createMcpClient: () => mcp, createSkillRelay }))).rejects.toThrow('画布工具已更新');
    expect(next.requests).toEqual([]); expect(createSkillRelay).not.toHaveBeenCalled();
    expect(nativeCanvasSessionStore(data).read()).toEqual(original);
  });

  it('applies explicit reasoning to new threads, resumed threads, and every turn without falling back to medium', async () => {
    const data = input(); data.reasoningEffort = 'low';
    const first = fixture(send => send(completed())); await runNativeCanvasTurn(data, dependencies(first));
    data.reasoningEffort = 'high'; const second = fixture(send => send(completed())); await runNativeCanvasTurn(data, dependencies(second));
    expect(first.requests.find(r => r.method === 'thread/start')?.params?.config).toMatchObject({ model_reasoning_effort: 'low' });
    expect(first.requests.find(r => r.method === 'turn/start')?.params?.effort).toBe('low');
    expect(second.requests.find(r => r.method === 'thread/resume')?.params?.config).toMatchObject({ model_reasoning_effort: 'high' });
    expect(second.requests.find(r => r.method === 'turn/start')?.params?.effort).toBe('high');
    expect(nativeCanvasCodexArgs('low')).toContain('model_reasoning_effort="low"');
  });
  it('returns real MCP receipts to the native agent and keeps its loop running to completion', async () => {
    const data = input();
    data.selectedNodeIds = ['selected-1'];
    const mcp = { listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }],
      callTool: vi.fn(async () => ({ content: [{ type: 'text', text: '真实结果' }] })) };
    const f = fixture(send => send(toolFrame()), (frame, send) => {
      if (frame.id !== 200) return;
      expect(frame.result).toEqual({ contentItems: [{ type: 'inputText', text: '真实结果' }], success: true });
      send({ method: 'item/agentMessage/delta', params: { ...scope, itemId: 'a', delta: '完成' } });
      send({ method: 'item/completed', params: { ...scope, item: { type: 'agentMessage', id: 'a', text: '完成' } } });
      send({ method: 'thread/tokenUsage/updated', params: { ...scope, tokenUsage: { last: { inputTokens: 11, outputTokens: 2, totalTokens: 13 } } } });
      send(completed());
    });
    expect(await runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => mcp }))).toEqual({ text: '完成', usage: { promptTokens: 11, completionTokens: 2, totalTokens: 13 } });
    expect(mcp.callTool).toHaveBeenCalledExactlyOnceWith('oxlyc_edit_canvas', { text: '真实修改' });
    expect(f.requests.find(r => r.method === 'thread/start')?.params).toMatchObject({ ephemeral: false, approvalPolicy: 'on-request', sandbox: 'workspace-write', model: 'selected-model' });
    expect(f.requests.find(r => r.method === 'thread/start')?.params?.developerInstructions).toContain('["selected-1"]');
    expect(f.requests.find(r => r.method === 'thread/start')?.params?.config).toMatchObject({ mcp_servers: { unrelated: { enabled: false } }, model_reasoning_effort: 'medium' });
    expect(f.requests.find(r => r.method === 'turn/start')?.params?.effort).toBe('medium');
    expect(f.requests.find(r => r.method === 'thread/start')?.params?.environments).toEqual([
      { environmentId: 'local', cwd: expect.any(String), runtimeWorkspaceRoots: [expect.any(String)] },
    ]);
    expect((f.requests.find(r => r.method === 'turn/start')?.params?.input as Array<{ text: string }>)[0].text).toBe(data.message);
    expect(nativeCanvasCodexArgs()).toContain('image_generation');
    expect(nativeCanvasCodexArgs()).not.toContain('shell_tool');
    const mapping = nativeCanvasSessionStore(data);
    expect(mapping.read()?.nativeThreadId).toBe('native-thread');
    expect(mapping.workspace).toContain(`${path.sep}.oxlyc${path.sep}native-canvas${path.sep}`);
    expect(f.child.kill).toHaveBeenCalled();
    const release = beginCanvasAssistantTurn(data); release();
  });

  it('resumes only the mapped native thread and passes selected Skills as native input', async () => {
    const data = input(), first = fixture(send => send(completed()));
    await runNativeCanvasTurn(data, dependencies(first));
    const skill = path.join(data.projectRoot, 'SKILL.md'); fs.writeFileSync(skill, '# My Skill');
    data.skills = [{ id: 'skill-1', name: 'my-skill', path: skill }];
    const second = fixture(send => send(completed()));
    await runNativeCanvasTurn(data, dependencies(second));
    expect(second.requests.some(r => r.method === 'thread/start')).toBe(false);
    expect(second.requests.find(r => r.method === 'thread/resume')?.params).toMatchObject({ threadId: 'native-thread' });
    const nativeSkills = (second.requests.find(r => r.method === 'turn/start')?.params?.input as Array<Record<string, unknown>>).filter(item => item.type === 'skill');
    expect(nativeSkills).toHaveLength(1);
    expect(String(nativeSkills[0].path)).toContain(`${path.sep}.agents${path.sep}skills${path.sep}oxlyc-native-`);
    expect(fs.readFileSync(String(nativeSkills[0].path), 'utf8')).toContain('# My Skill');
    expect(vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'skill-loaded' ? [event.skillId] : [])).toEqual(['skill-1']);
    expect(second.requests.find(r => r.method === 'turn/start')?.params?.environments).toEqual([
      { environmentId: 'local', cwd: expect.any(String), runtimeWorkspaceRoots: [expect.any(String)] },
    ]);
    expect(nativeCanvasSessionStore({ ...data, threadId: 'other-chat' }).read()).toBeNull();
    expect(nativeCanvasSessionStore({ ...data, canvasId: 'other-canvas' }).read()).toBeNull();
  });

  it('preserves history and fails explicitly when resume fails instead of silently starting over', async () => {
    const data = input(), first = fixture(send => send(completed()));
    await runNativeCanvasTurn(data, dependencies(first));
    const second = fixture(() => undefined, undefined, true);
    await expect(runNativeCanvasTurn(data, dependencies(second))).rejects.toThrow('原记录已保留');
    expect(second.requests.some(r => r.method === 'thread/start' || r.method === 'turn/start')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()?.nativeThreadId).toBe('native-thread');
  });

  it('waits for user approval and returns a one-time decline without granting session access', async () => {
    const data = input();
    let answer!: (value: boolean) => void;
    data.onApproval = vi.fn(() => new Promise(resolve => { answer = resolve; }));
    const f = fixture(send => send({ id: 201, method: 'item/commandExecution/requestApproval', params: { ...scope, itemId: 'command-1', command: 'python create.py', cwd: 'isolated', reason: 'Run selected Skill' } }),
      (frame, send) => { if (frame.id === 201) send(completed()); });
    const run = runNativeCanvasTurn(data, dependencies(f));
    await vi.waitFor(() => expect(data.onApproval).toHaveBeenCalled());
    expect(f.requests.some(r => r.id === 201)).toBe(false);
    answer(false);
    await run;
    expect(f.requests.find(r => r.id === 201)?.result).toEqual({ decision: 'decline' });
    expect(data.onApproval).toHaveBeenCalledWith(expect.objectContaining({ kind: 'command', description: expect.stringContaining('python create.py') }));
  });

  it.each([true, false])('handles extra permissions with an explicit turn-only grant: %s', async approved => {
    const data = input(); data.onApproval = vi.fn(async () => approved);
    const permissions = { network: { enabled: true }, fileSystem: { read: ['C:/reference'], write: null } };
    const f = fixture(send => send({ id: 203, method: 'item/permissions/requestApproval', params: { ...scope, permissions,
      itemId: 'permission-1', cwd: 'isolated', reason: 'Read a Skill reference' } }), (frame, send) => { if (frame.id === 203) send(completed()); });
    await runNativeCanvasTurn(data, dependencies(f));
    expect(f.requests.find(r => r.id === 203)?.result).toEqual({ permissions: approved ? permissions : {}, scope: 'turn' });
    expect(data.onApproval).toHaveBeenCalledWith(expect.objectContaining({ kind: 'file', description: expect.stringContaining('C:/reference') }));
  });

  it('returns an unanswered native question to ordinary conversation without hanging or inventing consent', async () => {
    const data = input(), f = fixture(send => send({ id: 204, method: 'item/tool/requestUserInput', params: { ...scope,
      itemId: 'question-1', questions: [{ id: 'q', question: '希望用哪种风格？' }] } }), (frame, send) => { if (frame.id === 204) send(completed()); });
    expect((await runNativeCanvasTurn(data, dependencies(f))).text).toContain('希望用哪种风格？');
    expect(f.requests.find(r => r.id === 204)?.result).toEqual({ answers: {} });
    expect(data.onApproval).not.toHaveBeenCalled();
  });

  it('cancels during approval, interrupts the native turn, releases the lease, and ignores a late approval', async () => {
    const data = input(), abort = new AbortController(); data.signal = abort.signal;
    let answer!: (value: boolean) => void;
    data.onApproval = vi.fn(() => new Promise(resolve => { answer = resolve; }));
    const f = fixture(send => send({ id: 202, method: 'item/fileChange/requestApproval', params: { ...scope, itemId: 'file-1', reason: 'Edit output' } }));
    const run = runNativeCanvasTurn(data, dependencies(f));
    const checked = expect(run).rejects.toThrow('已停止');
    await vi.waitFor(() => expect(data.onApproval).toHaveBeenCalled());
    abort.abort(); await checked;
    expect(f.requests.find(r => r.method === 'turn/interrupt')?.params).toEqual(scope);
    answer(true); await Promise.resolve();
    expect(f.requests.some(r => r.id === 202)).toBe(false);
    const release = beginCanvasAssistantTurn(data); release();
  });

  it('rejects unadvertised tools before executing anything', async () => {
    const data = input(), f = fixture(send => send(toolFrame('oxlyc_delete_project')));
    const callTool = vi.fn();
    await expect(runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => ({ listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: {} }], callTool }) }))).rejects.toThrow('未授权');
    expect(callTool).not.toHaveBeenCalled();
  });

  it('returns tool errors as failed receipts so the native agent can explain or recover', async () => {
    const data = input(), f = fixture(send => send(toolFrame()), (frame, send) => {
      if (frame.id === 200) { expect(frame.result).toMatchObject({ success: false }); send(completed()); }
    });
    await runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => ({ listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: {} }],
      callTool: async () => ({ isError: true, content: [{ type: 'text', text: '用户取消了生成确认' }] }) }) }));
  });

  it('releases the canvas lease when setup fails', async () => {
    const data = input(), f = fixture(() => undefined);
    await expect(runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => { throw new Error('setup failed'); } }))).rejects.toThrow('setup failed');
    const release = beginCanvasAssistantTurn(data); release();
    expect(f.requests).toEqual([]);
  });

  it('does not save or start a turn when cancelled while thread/start is pending', async () => {
    const data = input(), abort = new AbortController(); data.signal = abort.signal;
    const f = fixture(() => undefined, undefined, false, () => abort.abort());
    await expect(runNativeCanvasTurn(data, dependencies(f))).rejects.toThrow('已停止');
    expect(f.requests.some(r => r.method === 'turn/start')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()).toBeNull();
    const release = beginCanvasAssistantTurn(data); release();
  });

  it('releases immediately during MCP discovery and never starts inference after a late response', async () => {
    const data = input(), abort = new AbortController(); data.signal = abort.signal;
    let discovered!: (tools: Array<{ name: string; inputSchema: object }>) => void;
    const listTools = vi.fn(() => new Promise(resolve => { discovered = resolve; }));
    const f = fixture(() => undefined);
    const run = runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => ({ listTools, callTool: vi.fn() }) }));
    const checked = expect(run).rejects.toThrow('已停止');
    await vi.waitFor(() => expect(listTools).toHaveBeenCalled());
    abort.abort(); await checked;
    const release = beginCanvasAssistantTurn(data); release();
    discovered([{ name: 'oxlyc_edit_canvas', inputSchema: {} }]); await Promise.resolve();
    expect(f.requests).toEqual([]);
  });

  it('keeps the tool identity stable across tool order and schema object key order', async () => {
    const data = input();
    const listA = [{ name: 'tool_b', inputSchema: { type: 'object', properties: { z: { type: 'string' }, a: { type: 'number' } } } },
      { name: 'tool_a', inputSchema: { type: 'object' } }];
    const listB = [{ name: 'tool_a', inputSchema: { type: 'object' } },
      { name: 'tool_b', inputSchema: { properties: { a: { type: 'number' }, z: { type: 'string' } }, type: 'object' } }];
    for (const list of [listA, listB]) {
      const f = fixture(send => send(completed()));
      await runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => ({ listTools: async () => list, callTool: vi.fn() }) }));
      if (list === listB) expect(f.requests.some(r => r.method === 'thread/resume')).toBe(true);
    }
  });

  it('shows unscoped connection retries and reasoning activity without revealing reasoning content', async () => {
    const data = input(), f = fixture(send => {
      send({ method: 'error', params: { willRetry: true, error: { message: 'stream disconnected' } } });
      send({ method: 'item/reasoning/textDelta', params: { ...scope, delta: 'private reasoning content' } });
      send({ method: 'item/agentMessage/delta', params: { ...scope, itemId: 'answer', delta: '完成' } });
      send(completed());
    });
    await expect(runNativeCanvasTurn(data, dependencies(f))).resolves.toMatchObject({ text: '完成' });
    expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('正在重试') });
    expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: 'Codex 正在思考' });
    expect(JSON.stringify(vi.mocked(data.onEvent).mock.calls)).not.toContain('private reasoning content');
  });

  it('ends on an unscoped fatal error instead of silently waiting for the deadline', async () => {
    const data = input(), f = fixture(send => send({ method: 'error', params: { error: { message: 'connection refused' } } }));
    await expect(runNativeCanvasTurn(data, dependencies(f))).rejects.toThrow('connection refused');
  });

  it('ignores errors from another turn and waits for a retry to finish after the wait notice', async () => {
    const data = input(), f = fixture(send => {
      send({ method: 'error', params: { threadId: 'foreign-thread', error: { message: 'foreign failure' } } });
      send({ method: 'error', params: { ...scope, willRetry: true, error: { message: 'stream disconnected' } } });
    });
    const pending = runNativeCanvasTurn(data, dependencies(f, { timeoutMs: 250 }));
    await vi.waitFor(() => expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 Codex') }));
    expect(f.requests.some(frame => frame.method === 'turn/interrupt')).toBe(false);
    f.send(completed());
    await expect(pending).resolves.toMatchObject({ text: '' });
  });
});
