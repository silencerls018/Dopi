import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runNativeCanvasTurn, nativeCanvasCodexArgs, type NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore, readExistingNativeCanvasSession } from './sessionStore';
import { type RpcChild, type RpcLaunch } from '../codexAgent/rpcClient';
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import { createWorkBuddyMcpRelay } from './workbuddyMcpRelay';
import { CREATIVE_SKILL_LOADER_TOOL, nativeCanvasToolsHash } from './toolCatalogCompatibility';
import { canvasDirectoryTools } from './canvasDirectory';
import { canvasGuideInstructions } from './canvasGuide';
import { LEGACY_FIVE_CREATIVE_SKILL_TOOL } from './legacyFiveCreativeSkillTool';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { canvasAssistantReplyGuidance } from '../../shared/canvasOperatingGuidance';
import { createDraftExecution } from './draftExecution';
import { bindFixtureBreakdownTurn, bindFixtureWritingSkill, entryMarker, referenceMarker, writingReadTool } from './fixtures/boundWriting';
import { countWritingCharacters } from './workbuddyWritingTools';
import { feedbackToolInstructions } from './canvasToolPolicy';

vi.mock('../codexAgent/service', () => ({ resolveCodexAgentEntry: () => null }));

type Frame = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };
function fixture(onTurn: (send: (frame: Frame) => void) => void, onReply?: (frame: Frame, send: (frame: Frame) => void) => void,
  failResume: boolean | string = false, beforeThreadReply?: (request: Frame) => void | Promise<void>) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => { child.emit('close', 0); return true; }) }) as unknown as RpcChild;
  const requests: Frame[] = [];
  const receipt: Record<string, unknown> = {};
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
            ? { id: request.id, error: { message: typeof failResume === 'string' ? failResume : 'missing native history' } }
            : { id: request.id, result: { thread: { id: 'native-thread' }, model: request.params?.model,
              reasoningEffort: (request.params?.config as Record<string, unknown>)?.model_reasoning_effort, ...receipt } });
        } else if (request.method === 'thread/unsubscribe') {
          send({ id: request.id, result: { status: 'unsubscribed' } });
        } else if (request.method === 'turn/start') {
          send({ id: request.id, result: { turn: { id: 'turn-1' } } });
          send({ method: 'turn/started', params: { threadId: request.params?.threadId, turn: { id: 'turn-1' } } });
          onTurn(send);
        } else onReply?.(request, send);
      });
    }
  });
  return { requests, child, send, receipt, launch: (() => child) as unknown as RpcLaunch };
}
const scope = { threadId: 'native-thread', turnId: 'turn-1' };
const completed = (): Frame => ({ method: 'turn/completed', params: { threadId: 'native-thread', turn: { id: 'turn-1', status: 'completed' } } });
const toolFrame = (tool = 'oxlyc_canvas_run'): Frame => ({ id: 200, method: 'item/tool/call', params: {
  ...scope, callId: 'call-1', namespace: null, tool, arguments: { name: 'oxlyc_edit_canvas', arguments: { text: '真实修改' } },
} });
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
  f.send({ method: 'turn/started', params: { threadId: scope.threadId, turn: { id: 'another-turn' } } });
  expect(ready).toHaveBeenCalledTimes(1);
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
it.each(['wrong-turn', 'rejected', 'expired', 'timeout', 'accepted-before-end'])(
  'requires an exact, timely Codex steering receipt without stopping the run (%s)', async mode => {
    const f = fixture(() => {}, (request, send) => {
      if (request.method !== 'turn/steer') return;
      const accepted = { id: request.id, result: { turnId: scope.turnId } };
      if (mode === 'wrong-turn') send({ id: request.id, result: { turnId: 'elsewhere' } });
      if (mode === 'rejected') send({ id: request.id, error: { code: -32600, message: 'rejected' } });
      if (mode === 'expired') { send(completed()); send(accepted); }
      if (mode === 'accepted-before-end') { send(accepted); send(completed()); }
    });
    const ready = vi.fn();
    const run = runNativeCanvasTurn({ ...input(), onSteerReady: ready }, dependencies(f, { timeoutMs: 400 }));
    await vi.waitFor(() => expect(ready).toHaveBeenCalledWith(expect.any(Function)));
    const sent = ready.mock.calls[0][0]('message-2', '追加内容');
    if (mode === 'accepted-before-end') await expect(sent).resolves.toBeUndefined();
    else await expect(sent).rejects.toThrow(/未确认|接收确认|rejected/);
    if (!['expired', 'accepted-before-end'].includes(mode)) f.send(completed());
    await run;
    expect(f.requests.filter(frame => frame.method === 'turn/steer')).toHaveLength(1);
    expect(f.requests.filter(frame => frame.method === 'turn/start')).toHaveLength(1);
    expect(f.requests.some(frame => frame.method === 'turn/interrupt')).toBe(false);
    expect(ready).toHaveBeenLastCalledWith(null);
  });
afterEach(() => {
  for (const root of directories.splice(0)) {
    if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('oxlyc-native-canvas-test-')) fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('native Codex canvas sessions', () => {
  it.each(['completed', 'finishing', 'inProgress', 'cancelWait', 'mismatchedFork', 'otherWriter'])('recovers only the mapped idle writer conflict (%s)', async scenario => {
    const data = input(), store = nativeCanvasSessionStore(data), hash = nativeCanvasToolsHash(canvasDirectoryTools);
    store.write('native-thread', hash);
    const abort = new AbortController();
    data.signal = abort.signal;
    let historyReads = 0;
    if (scenario === 'cancelWait') data.onEvent = event => {
      if (event.type === 'runtime-status' && event.label.includes('等待上一轮结束')) abort.abort();
    };
    const activeWriter = 'thread ' + (scenario === 'otherWriter' ? 'another-thread' : 'native-thread') + ' already has an active writer';
    const f = fixture(send => send({ method: 'turn/completed', params: { threadId: 'fork-id', turn: { id: 'turn-1', status: 'completed' } } }),
      (request, send) => {
        if (request.method === 'thread/turns/list') {
          historyReads++;
          expect(request.params?.itemsView).toBe('notLoaded');
          const busy = scenario === 'inProgress' || scenario === 'cancelWait' || (scenario === 'finishing' && historyReads === 1);
          send({ id: request.id, result: { data: [{ id: 'previous-turn', status: busy ? 'inProgress' : 'completed' }] } });
        }
        if (request.method === 'thread/fork') {
          expect(store.read()?.nativeThreadId).toBe('native-thread');
          send({ id: request.id, result: { thread: { id: 'fork-id', forkedFromId: scenario === 'mismatchedFork' ? 'wrong-thread' : 'native-thread' } } });
        }
      }, activeWriter);
    const turn = runNativeCanvasTurn(data, dependencies(f, { timeoutMs: 10_000 }));
    if (scenario === 'completed' || scenario === 'finishing') {
      await turn;
      const fork = f.requests.find(frame => frame.method === 'thread/fork');
      expect(fork?.params).toMatchObject({ threadId: 'native-thread', lastTurnId: 'previous-turn', ephemeral: false,
        cwd: store.workspace, sandbox: 'read-only', developerInstructions: expect.stringContaining(canvasGuideInstructions) });
      expect(f.requests.find(frame => frame.method === 'turn/start')?.params).toMatchObject({
        threadId: 'fork-id', input: [{ type: 'text', text: data.message }],
      });
      expect(f.requests.find(frame => frame.method === 'thread/unsubscribe')?.params).toEqual({ threadId: 'fork-id' });
      expect(store.read()).toMatchObject({ nativeThreadId: 'fork-id', toolsHash: hash });
      expect(historyReads).toBe(scenario === 'finishing' ? 2 : 1);
      expect(f.requests.filter(frame => frame.method === 'turn/start')).toHaveLength(1);
    } else {
      await expect(turn).rejects.toThrow(scenario === 'inProgress' ? '上一轮仍在执行' : scenario === 'cancelWait' ? '已停止' : undefined);
      if (scenario === 'cancelWait') expect(historyReads).toBe(1);
      expect(store.read()?.nativeThreadId).toBe('native-thread');
      expect(f.requests.some(frame => frame.method === 'turn/start')).toBe(false);
      expect(f.requests.some(frame => frame.method === 'thread/fork')).toBe(scenario === 'mismatchedFork');
    }
    expect(f.requests.some(frame => frame.method === 'turn/interrupt' || frame.method === 'thread/start')).toBe(false);
  });
  it('registers only directory entry points and resumes a text chat without fetching backend tools', async () => {
    const data = { ...input(), message: '继续改写上一句。' };
    const deps = { createMcpClient: vi.fn(() => { throw new Error('Tool server offline'); }), createSkillRelay: vi.fn() };
    for (const method of ['thread/start', 'thread/resume']) {
      const f = fixture(send => send(completed()));
      await runNativeCanvasTurn(data, dependencies(f, deps));
      const params = f.requests.find(frame => frame.method === method)?.params;
      expect(params?.developerInstructions).toContain(canvasGuideInstructions);
      if (method === 'thread/start') {
        expect(params?.dynamicTools).toMatchObject([{ name: 'oxlyc_canvas_directory' }, { name: 'oxlyc_canvas_run' }]);
      } else {
        expect(params?.threadId).toBe('native-thread');
        expect(params).not.toHaveProperty('dynamicTools');
      }
    }
    expect(nativeCanvasSessionStore(data).read()?.toolsHash).toBe(nativeCanvasToolsHash(canvasDirectoryTools));
    expect(deps.createMcpClient).not.toHaveBeenCalled();
    expect(deps.createSkillRelay).not.toHaveBeenCalled();
  });
  it.each([
    { preview: true, phase: 'final_answer', expected: '夜雨。' },
    { preview: true, phase: undefined, expected: '夜雨。' },
    { preview: true, phase: 'commentary', expected: '' },
    { preview: false, phase: 'final_answer', expected: '先读写作规则。夜雨。' },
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
  it('reconciles revised and repeated Codex snapshots by item without appending duplicate text', async () => {
    const data = input();
    const f = fixture(send => {
      const delta = (itemId: string, value: string) =>
        send({ method: 'item/agentMessage/delta', params: { ...scope, itemId, delta: value } });
      const snapshot = (id: string, text: string) =>
        send({ method: 'item/completed', params: { ...scope, item: { type: 'agentMessage', id, text } } });
      delta('one', '明月');
      snapshot('one', '明月照山川。');
      snapshot('one', '明月照山川。');
      delta('two', '待改稿');
      snapshot('two', '晚风吹旧城。');
      delta('two', '迟到的碎片');
      send(completed());
    });
    const result = await runNativeCanvasTurn({ ...data, assetFeedback: 'independent' }, dependencies(f));
    expect(result.text).toBe('明月照山川。晚风吹旧城。');
    const deltas = vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'content-delta' ? [event.delta] : []);
    expect(deltas.join('')).toBe('明月照山川。待改稿');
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
        ephemeral: false, sandbox: 'read-only', environments: [], approvalPolicy: 'never', dynamicTools: [{ name: 'oxlyc_read_draft_skill' }],
      });
      expect(draft.requests.find(frame => frame.method === 'turn/start')?.params).toMatchObject({ environments: [], approvalPolicy: 'never' });
      expect(canvas.requests.find(frame => frame.method === 'thread/start')?.params).toMatchObject({ sandbox: 'read-only' });
      expect(canvas.requests.some(frame => frame.method === 'turn/interrupt')).toBe(false);
      expect(nativeCanvasSessionStore(dedicated).workspace).not.toBe(nativeCanvasSessionStore(data).workspace);
      const continuation = fixture(send => send(completed()));
      await runNativeCanvasTurn(dedicated, dependencies(continuation));
      expect(continuation.requests.find(frame => frame.method === 'thread/resume')?.params?.threadId).toBe('native-thread');
    } finally {
      canvas.send(completed());
      await running;
    }
  });
  it.each([
    ['absent', false], ['five-name-enum', false], ['absent', true], ['five-name-enum', true], ['stable-loader', true],
  ] as const)('keeps %s legacy tools/history and relays the directory and upgraded tools on successive resumes, attachments=%s', async (legacy, attachments) => {
    const data = input();
    const loader = { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } };
    const attachment = { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: { type: 'object' } };
    const added = [loader, ...(attachments ? [attachment] : [])];
    const relayTools = legacy === 'stable-loader' ? [attachment] : added;
    const registered = [...canvasDirectoryTools, ...relayTools];
    const result = { content: [{ type: 'text', text: 'LOADED_ONLY_ON_REQUEST' },
      ...(attachments ? [{ type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }] : [])] };
    nativeCanvasSessionStore(data).write('native-thread', nativeCanvasToolsHash([
      { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } },
      ...(legacy === 'five-name-enum' ? [LEGACY_FIVE_CREATIVE_SKILL_TOOL] : legacy === 'stable-loader' ? [loader] : []),
    ]));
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
          arguments: tool.name === loader.name ? { name: 'scene-reference' } : { attachmentId: 'attached-1' } })).result).toEqual(result);
        expect((await request('tools/call', { name: 'oxlyc_edit_canvas', arguments: {} })).error).toBeDefined();
        if (legacy === 'stable-loader') expect((await request('tools/call', { name: loader.name, arguments: {} })).error).toBeDefined();
        send(completed());
      }, undefined, false, async frame => {
        const config = frame.params?.config as { mcp_servers: Record<string, typeof server> };
        server = config.mcp_servers.oxlyc_creative_skills;
        expect(config.mcp_servers.unrelated).toEqual({ enabled: false });
        expect(server).toMatchObject({ enabled: true, required: true, enabled_tools: registered.map(tool => tool.name) });
        expect((await request('tools/list')).result.tools).toEqual(registered);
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
      expect(instructions).toContain(canvasGuideInstructions);
      expect(instructions.includes('outdated name enum')).toBe(legacy !== 'stable-loader');
      expect(instructions).not.toContain('LOADED_ONLY_ON_REQUEST');
      expect(instructions).not.toContain(server.http_headers.Authorization);
      expect(nativeCanvasSessionStore(data).read()).toEqual(original);
      expect(close).toHaveBeenCalledOnce();
      await expect(request('tools/list')).rejects.toThrow();
    }
    expect(mcp.callTool).toHaveBeenCalledTimes(2 * relayTools.length);
    if (legacy !== 'stable-loader') expect(mcp.callTool).toHaveBeenCalledWith(CREATIVE_SKILL_LOADER_TOOL, { name: 'scene-reference' });
    if (attachments) expect(mcp.callTool).toHaveBeenCalledWith(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: 'attached-1' });
  });

  it.each(['resume-error', 'cancel', 'not-discovered'] as const)('closes the legacy attachment relay and preserves history on %s before inference', async failure => {
    const data = input();
    const priorTools = [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } },
      { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } }];
    nativeCanvasSessionStore(data).write('native-thread', nativeCanvasToolsHash(priorTools));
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
    nativeCanvasSessionStore(data).write('native-thread', nativeCanvasToolsHash([{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }]));
    const original = nativeCanvasSessionStore(data).read();
    const mcp = { listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' },
      ...(variation === 'other-change' ? { description: 'changed' } : {}) }, { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: {} }], callTool: vi.fn() };
    if (variation === 'execution-extension') data.execution = { instructions: 'music', mcpClient: mcp, beginTurn: () => () => undefined };
    const next = fixture(() => undefined), createSkillRelay = vi.fn();
    await expect(runNativeCanvasTurn(data, dependencies(next, { createMcpClient: () => mcp, createSkillRelay }))).rejects.toThrow('画布工具已更新');
    expect(next.requests).toEqual([]); expect(createSkillRelay).not.toHaveBeenCalled();
    expect(nativeCanvasSessionStore(data).read()).toEqual(original);
  });

  it.each([['low', 'high'], ['minimal', 'none'], ['ultra', 'persistent']])('applies %s to new threads and %s to resumed threads and each turn', async (start, resumed) => {
    const data = input(); data.reasoningEffort = start;
    const first = fixture(send => send(completed())); await runNativeCanvasTurn(data, dependencies(first));
    data.reasoningEffort = resumed; const second = fixture(send => send(completed())); await runNativeCanvasTurn(data, dependencies(second));
    expect(first.requests.find(r => r.method === 'thread/start')?.params?.config).toMatchObject({ model_reasoning_effort: start });
    expect(first.requests.find(r => r.method === 'turn/start')?.params?.effort).toBe(start);
    expect(second.requests.find(r => r.method === 'thread/resume')?.params?.config).toMatchObject({ model_reasoning_effort: resumed });
    expect(second.requests.find(r => r.method === 'turn/start')?.params?.effort).toBe(resumed);
    expect(nativeCanvasCodexArgs(start)).toContain(`model_reasoning_effort="${start}"`);
  });
  it.each([{ reasoningEffort: null }, { reasoningEffort: undefined }, { reasoningEffort: 'medium' }, { model: 'changed' }])(
    'stops before inference on a missing or incompatible native receipt %j, including resume', async receipt => {
      const data = { ...input(), reasoningEffort: 'low' };
      for (const resume of [false, true]) {
        if (resume) await runNativeCanvasTurn(data, dependencies(fixture(send => send(completed()))));
        const f = fixture(send => send(completed()));
        Object.assign(f.receipt, receipt);
        await expect(runNativeCanvasTurn(data, dependencies(f))).rejects.toThrow('本轮未发送');
        expect(f.requests.some(r => r.method === (resume ? 'thread/resume' : 'thread/start'))).toBe(true);
        expect(f.requests.some(r => r.method === 'turn/start')).toBe(false);
        expect(readExistingNativeCanvasSession(data)?.nativeThreadId).toBe(resume ? 'native-thread' : undefined);
      }
    });
  it('sends the current attachment handles with each user message on the same Codex thread', async () => {
    const data = { ...input(), projectId: 'p', agent: 'codex' as const, message: '请查看这些附件。' };
    const images = Array.from({ length: 5 }, (_, i) => ({
      id: `ref-${i}`, fileName: `参考图${i}.png`, kind: 'image' as const, contentType: 'image/png',
      url: `oxlyc-local://asset/p/assets/imported/ref-${i}.png`,
    }));
    const priorDocument = { id: 'document-this-turn', fileName: '剧本.md', kind: 'file' as const,
      contentType: 'text/markdown', url: 'oxlyc-local://asset/p/assets/imported/script.md' };
    const four = images.slice(0, 4);
    for (const [index, attachments] of [four, four, images.slice(4), []].entries()) {
      const priorDocuments = index === 2 ? [priorDocument] : [];
      const message = attachments.length ? data.message : '继续';
      const f = fixture(send => send(completed()));
      await runNativeCanvasTurn({ ...data, message, attachments, priorDocuments }, dependencies(f));

      expect(f.requests.find(frame => frame.method === (index ? 'thread/resume' : 'thread/start'))).toBeDefined();
      const parts = f.requests.find(frame => frame.method === 'turn/start')?.params?.input as Array<{ text: string }>;
      expect(parts[0].text).toBe(message);
      const prompt = parts.map(part => part.text).join('\n');
      const ids = [...prompt.matchAll(/"attachmentId"\s*:\s*"([^"]+)"/g)].map(match => match[1]);
      expect(ids).toEqual([...attachments, ...priorDocuments].map(file => file.id));
      if (attachments.length) expect(prompt).toContain(CANVAS_CHAT_ATTACHMENT_TOOL);
      expect(prompt).not.toContain('oxlyc-local://');
    }
  });
  it('returns real MCP receipts to the native agent and keeps its loop running to completion', async () => {
    const data = input();
    data.selectedNodeIds = ['selected-1'];
    const editTool = { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } };
    const mcp = { listTools: vi.fn(async () => [editTool]),
      callTool: vi.fn(async () => ({ content: [{ type: 'text', text: '真实结果' }] })) };
    const f = fixture(send => send({ id: 199, method: 'item/tool/call', params: { ...scope, callId: 'lookup',
      tool: 'oxlyc_canvas_directory', arguments: { tool: editTool.name } } }), (frame, send) => {
      if (frame.id === 199) {
        expect(frame.result).toMatchObject({ success: true, contentItems: [{ text: JSON.stringify({ tools: [editTool] }) }] });
        send(toolFrame());
        return;
      }
      if (frame.id !== 200) return;
      expect(frame.result).toEqual({ contentItems: [{ type: 'inputText', text: '真实结果' }], success: true });
      send({ method: 'item/agentMessage/delta', params: { ...scope, itemId: 'a', delta: '完成' } });
      send({ method: 'item/completed', params: { ...scope, item: { type: 'agentMessage', id: 'a', text: '完成' } } });
      send({ method: 'thread/tokenUsage/updated', params: { ...scope, tokenUsage: { last: { inputTokens: 11, outputTokens: 2, totalTokens: 13 } } } });
      send(completed());
    });
    expect(await runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => mcp }))).toEqual({ text: '完成', usage: { promptTokens: 11, completionTokens: 2, totalTokens: 13 } });
    expect(mcp.callTool).toHaveBeenCalledExactlyOnceWith('oxlyc_edit_canvas', { text: '真实修改' });
    expect(mcp.listTools).toHaveBeenCalledTimes(1);
    expect(f.requests.find(r => r.method === 'thread/start')?.params).toMatchObject({ ephemeral: false, approvalPolicy: 'never', sandbox: 'read-only', model: 'selected-model' });
    expect(f.requests.find(r => r.method === 'thread/start')?.params?.developerInstructions).toContain('["selected-1"]');
    const config = f.requests.find(r => r.method === 'thread/start')?.params?.config;
    expect(config).toMatchObject({ mcp_servers: { unrelated: { enabled: false } } });
    expect(config).not.toHaveProperty('model_reasoning_effort');
    expect(f.requests.find(r => r.method === 'turn/start')?.params).not.toHaveProperty('effort');
    expect(nativeCanvasCodexArgs().some(arg => arg.startsWith('model_reasoning_effort='))).toBe(false);
    expect(f.requests.find(r => r.method === 'thread/start')?.params?.environments).toEqual([]);
    expect((f.requests.find(r => r.method === 'turn/start')?.params?.input as Array<{ text: string }>)[0].text).toBe(data.message);
    expect(nativeCanvasCodexArgs()).toContain('image_generation');
    expect(nativeCanvasCodexArgs()).toContain('shell_tool');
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
    for (const [runtime, method] of [[first, 'thread/start'], [second, 'thread/resume']] as const) {
      const instructions = runtime.requests.find(request => request.method === method)?.params?.developerInstructions;
      expect(instructions).toContain(canvasAssistantReplyGuidance);
    }
    const nativeSkills = (second.requests.find(r => r.method === 'turn/start')?.params?.input as Array<Record<string, unknown>>).filter(item => item.type === 'skill');
    expect(nativeSkills).toHaveLength(1);
    expect(String(nativeSkills[0].path)).toContain(`${path.sep}.agents${path.sep}skills${path.sep}oxlyc-native-`);
    expect(fs.readFileSync(String(nativeSkills[0].path), 'utf8')).toContain('# My Skill');
    expect(vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'skill-loaded' ? [event.skillId] : [])).toEqual(['skill-1']);
    expect(second.requests.find(r => r.method === 'turn/start')?.params?.environments).toEqual([]);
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
    data.nativePermissionMode = 'interactive';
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
    data.nativePermissionMode = 'interactive';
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
    data.nativePermissionMode = 'interactive';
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

  it('keeps local commands disabled when resuming normal canvas work after feedback', async () => {
    const data = input();
    const first = fixture(send => send(completed()));
    await runNativeCanvasTurn(data, dependencies(first));
    const onApproval = vi.fn(async () => true);
    const f = fixture(send => {
      send({ id: 201, method: 'item/commandExecution/requestApproval', params: { ...scope, command: 'find .' } });
      send({ id: 202, method: 'item/fileChange/requestApproval', params: { ...scope, itemId: 'edit' } });
      send({ id: 203, method: 'item/permissions/requestApproval', params: { ...scope, permissions: { network: { enabled: true } } } });
    }, (frame, send) => { if (frame.id === 203) send(completed()); });
    await runNativeCanvasTurn({ ...data, assetFeedback: 'prompt', hostContext: '仅在聊天交付', onApproval }, dependencies(f));
    const setup = f.requests.find(frame => frame.method === 'thread/resume')?.params;
    expect(setup).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never' });
    expect(setup?.developerInstructions).toContain(feedbackToolInstructions);
    expect(setup?.developerInstructions).toContain('仅在聊天交付');
    expect(setup?.developerInstructions).not.toContain(canvasGuideInstructions);
    expect(f.requests.find(frame => frame.method === 'turn/start')?.params).toMatchObject({ environments: [], approvalPolicy: 'never' });
    expect(onApproval).not.toHaveBeenCalled();
    for (const id of [201, 202]) expect(f.requests.find(frame => frame.id === id)?.result).toEqual({ decision: 'decline' });
    expect(f.requests.find(frame => frame.id === 203)?.result).toEqual({ permissions: {}, scope: 'turn' });
    const next = fixture(send => send(completed()));
    await runNativeCanvasTurn(data, dependencies(next));
    expect(next.requests.find(frame => frame.method === 'thread/resume')?.params).toMatchObject({
      sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: expect.stringContaining(canvasGuideInstructions),
    });
  });

  it('keeps music analysis isolated with no workstation, command, or canvas tools', async () => {
    const f = fixture(send => send(completed()));
    const execution = { beginTurn: () => () => {}, instructions: 'music', mcpClient: { listTools: async () => [], callTool: vi.fn() } };
    await runNativeCanvasTurn({ ...input(), scope: 'music', execution }, dependencies(f));
    expect(f.requests.find(frame => frame.method === 'thread/start')?.params).toMatchObject({
      sandbox: 'read-only', environments: [], approvalPolicy: 'never', dynamicTools: [], developerInstructions: 'music',
    });
    expect(f.requests.some(frame => frame.method === 'environment/status')).toBe(false);
  });

  it.each([false, true])('restricts one-shot writing to its own tools and leaves prior receipts untouched (legacy=%s)', async legacy => {
    const data = input();
    data.threadId = 'drama-draft-' + crypto.randomUUID();
    if (legacy) nativeCanvasSessionStore(data).write('legacy-thread', nativeCanvasToolsHash([{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }]));
    const prior = readExistingNativeCanvasSession(data);
    const f = fixture(send => send(toolFrame('oxlyc_edit_canvas')));
    const createMcpClient = vi.fn(() => { throw new Error('Unexpected canvas access'); });
    await expect(runNativeCanvasTurn(data, dependencies(f, { createMcpClient }))).rejects.toThrow('未授权');
    const setup = f.requests.find(frame => frame.method === 'thread/start')?.params;
    expect(setup?.developerInstructions).toContain('仅处理本次输入的文字');
    expect(setup).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never', environments: [], ephemeral: true,
      dynamicTools: [{ name: countWritingCharacters }] });
    expect(f.requests.some(frame => frame.method === 'environment/status')).toBe(false);
    const turn = f.requests.find(frame => frame.method === 'turn/start')?.params;
    expect(turn).toMatchObject({ environments: [], approvalPolicy: 'never' });
    expect(turn).not.toHaveProperty('sandboxPolicy');
    expect(f.requests.some(frame => frame.method === 'thread/resume' || frame.method === 'thread/fork')).toBe(false);
    expect(readExistingNativeCanvasSession(data)).toEqual(prior);
    if (!legacy) expect(fs.readdirSync(data.projectRoot)).toEqual([]);
    expect(fs.existsSync(String(setup?.cwd))).toBe(false);
    expect(createMcpClient).not.toHaveBeenCalled();
  });

  it('keeps a bound writer, relative Skill files and successive attachment reads in one temporary Codex turn', async () => {
    const data: NativeCanvasTurnInput = { ...input(), agent: 'codex', threadId: 'drama-draft-' + crypto.randomUUID(),
      attachments: ['first', 'second'].map(id => ({ id, kind: 'image', fileName: id + '.png', contentType: 'image/png',
        url: 'oxlyc-local://asset/project/' + id + '.png' })) };
    try {
      bindFixtureWritingSkill(data);
      const reads = [
        { tool: writingReadTool, arguments: { path: '.' } },
        { tool: writingReadTool, arguments: { path: 'references/rule.md' } },
        { tool: countWritingCharacters, arguments: { texts: ['雨后街景。'] } },
        { tool: writingReadTool, arguments: { path: 'references/nonexistent-optional.md' } },
        ...['first', 'second'].map(attachmentId => ({ tool: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId } })),
      ];
      const read = (i: number) => ({ id: 200 + i, method: 'item/tool/call', params: { ...scope, callId: 'call-' + i, ...reads[i] } });
      const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'image receipt' }] }));
      const mcp = { listTools: async () => [{ name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: {} }], callTool };
      let skillCopy = '', reference = '';
      const f = fixture(send => send(read(0)), (frame, send) => {
        if (typeof frame.id !== 'number' || frame.id < 200) return;
        const index = frame.id - 200;
        if (index < reads.length - 1) { send(read(index + 1)); return; }
        const parts = f.requests.find(request => request.method === 'turn/start')?.params?.input as Array<{ type: string; path: string }>;
        const entry = parts.find(part => part.type === 'skill')!.path;
        skillCopy = fs.readFileSync(entry, 'utf8');
        reference = fs.readFileSync(path.join(path.dirname(entry), 'references', 'rule.md'), 'utf8');
        send({ method: 'item/completed', params: { ...scope, item: { type: 'agentMessage', id: 'final', text: '雨后街景。' } } });
        send(completed());
      });
      const launch = vi.fn(f.launch);
      expect(await runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => mcp, launch }))).toEqual({ text: '雨后街景。' });
      expect(launch.mock.calls[0][1]).toEqual(expect.arrayContaining(['shell_tool', 'unified_exec']));
      const setup = f.requests.find(frame => frame.method === 'thread/start')?.params;
      expect(setup).toMatchObject({ ephemeral: true, sandbox: 'read-only', environments: [], approvalPolicy: 'never' });
      expect((setup?.dynamicTools as Array<{ name: string }>).map(tool => tool.name).sort()).toEqual([
        CANVAS_CHAT_ATTACHMENT_TOOL, writingReadTool, countWritingCharacters,
      ].sort());
      expect(setup?.developerInstructions).toContain(writingReadTool);
      expect(setup?.developerInstructions).not.toMatch(/Get-Content|脚本限本轮/);
      expect(f.requests.some(frame => frame.method === 'environment/status')).toBe(false);
      expect(f.requests.find(frame => frame.method === 'turn/start')?.params).toMatchObject({ environments: [], approvalPolicy: 'never' });
      const receipts = f.requests.filter(frame => Number(frame.id) >= 200).map(frame => frame.result);
      expect(receipts).toHaveLength(reads.length);
      // A missing optional reference should not abort subsequent attachment reads or the final answer.
      for (const [index, receipt] of receipts.entries()) expect(receipt).toMatchObject({ success: index !== 3 });
      expect(JSON.stringify(receipts[0])).toContain('references/rule.md');
      expect(JSON.stringify(receipts[1])).toContain(referenceMarker);
      expect(JSON.stringify(receipts[2])).toContain('[5]');
      expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: 'Codex 正在核对提示词字符数' });
      expect(data.onApproval).not.toHaveBeenCalled();
      expect(f.requests.filter(frame => frame.method === 'turn/start')).toHaveLength(1);
      expect(callTool.mock.calls).toEqual(['first', 'second'].map(attachmentId => [CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId }]));
      expect(skillCopy).toContain(entryMarker);
      expect(reference).toBe(referenceMarker);
      expect(fs.existsSync(String(setup?.cwd))).toBe(false);
      expect(fs.existsSync(data.skills[0].path)).toBe(true);
      expect(readExistingNativeCanvasSession(data)).toBeNull();
    } finally { vi.unstubAllEnvs(); }
  });

  it('cleans up an interrupted writer without creating a resumable thread or reusing its workspace on retry', async () => {
    const controller = new AbortController();
    const data = { ...input(), threadId: 'drama-draft-' + crypto.randomUUID() };
    const first = fixture(() => {});
    const pending = runNativeCanvasTurn({ ...data, signal: controller.signal }, dependencies(first, { timeoutMs: 10_000 }));
    await vi.waitFor(() => expect(first.requests.some(frame => frame.method === 'turn/start')).toBe(true));
    controller.abort();
    await expect(pending).rejects.toThrow('已停止');
    const second = fixture(send => send(completed()));
    await runNativeCanvasTurn(data, dependencies(second));
    const workspaces = [first, second].map(f => {
      const start = f.requests.find(frame => frame.method === 'thread/start')?.params;
      expect(start).toMatchObject({ ephemeral: true, cwd: expect.any(String) });
      expect(fs.existsSync(String(start?.cwd))).toBe(false);
      return start?.cwd;
    });
    expect(new Set(workspaces).size).toBe(2);
    expect(fs.readdirSync(data.projectRoot)).toEqual([]);
  });

  it('returns tool errors as failed receipts so the native agent can explain or recover', async () => {
    const data = input(), f = fixture(send => send(toolFrame()), (frame, send) => {
      if (frame.id === 200) { expect(frame.result).toMatchObject({ success: false }); send(completed()); }
    });
    await runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => ({ listTools: async () => [{ name: 'oxlyc_edit_canvas', inputSchema: {} }],
      callTool: async () => ({ isError: true, content: [{ type: 'text', text: '用户取消了生成确认' }] }) }) }));
  });

  it('keeps the legacy thread while restricting its direct tools for only the feedback turn', async () => {
    const data = input();
    const tools = [{ name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }];
    const mcp = { listTools: async () => tools, callTool: vi.fn(async () => ({ content: [{ type: 'text', text: 'OK' }] })) };
    nativeCanvasSessionStore(data).write('native-thread', nativeCanvasToolsHash(tools));
    const saved = nativeCanvasSessionStore(data).read();
    for (const feedback of [true, false]) {
      const f = fixture(send => send(toolFrame('oxlyc_edit_canvas')), (frame, send) => {
        if (frame.id === 200) send(completed());
      }, false, async frame => {
        const config = frame.params?.config as { mcp_servers: Record<string, { url: string; http_headers: Record<string, string> }> };
        const server = config.mcp_servers.oxlyc_creative_skills;
        const response = await fetch(server.url, { method: 'POST', headers: { ...server.http_headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
        expect((await response.json()).result.tools).toEqual(canvasDirectoryTools);
      });
      await runNativeCanvasTurn(feedback ? { ...data, assetFeedback: 'prompt', message: '只给我文字' } : data,
        dependencies(f, { createMcpClient: () => mcp }));
      expect(f.requests.find(frame => frame.method === 'thread/resume')?.params?.threadId).toBe('native-thread');
      expect(f.requests.find(frame => frame.id === 200)?.result).toMatchObject({ success: !feedback });
      expect(mcp.callTool).toHaveBeenCalledTimes(feedback ? 0 : 1);
      expect(nativeCanvasSessionStore(data).read()).toEqual(saved);
    }
  });

  it('releases the canvas lease when legacy tool setup fails', async () => {
    const data = input(), f = fixture(() => undefined);
    nativeCanvasSessionStore(data).write('native-thread', nativeCanvasToolsHash([{ name: 'oxlyc_edit_canvas', inputSchema: {} }]));
    await expect(runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => { throw new Error('setup failed'); } }))).rejects.toThrow('setup failed');
    const release = beginCanvasAssistantTurn(data); release();
    expect(f.requests).toEqual([]);
  });

  it('returns a failed receipt when a directory operation actually needs an unavailable backend', async () => {
    const data = input(), createMcpClient = vi.fn(() => { throw new Error('Tool server offline'); });
    const f = fixture(send => send(toolFrame()), (frame, send) => {
      if (frame.id === 200) send(completed());
    });
    await runNativeCanvasTurn(data, dependencies(f, { createMcpClient }));
    expect(f.requests.find(frame => frame.id === 200)?.result).toMatchObject({
      success: false, contentItems: [{ type: 'inputText', text: expect.stringContaining('Tool server offline') }],
    });
    expect(createMcpClient).toHaveBeenCalledTimes(1);
    const release = beginCanvasAssistantTurn(data); release();
  });

  it('does not save or start a turn when cancelled while thread/start is pending', async () => {
    const data = input(), abort = new AbortController(); data.signal = abort.signal;
    const f = fixture(() => undefined, undefined, false, () => abort.abort());
    await expect(runNativeCanvasTurn(data, dependencies(f))).rejects.toThrow('已停止');
    expect(f.requests.some(r => r.method === 'turn/start')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()).toBeNull();
    const release = beginCanvasAssistantTurn(data); release();
  });

  it('releases immediately during legacy MCP discovery and never starts inference after a late response', async () => {
    const data = input(), abort = new AbortController(); data.signal = abort.signal;
    nativeCanvasSessionStore(data).write('native-thread', nativeCanvasToolsHash([{ name: 'oxlyc_edit_canvas', inputSchema: {} }]));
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

  it('resumes unchanged flat tools despite tool/key order and loads scoped guidance and operations through the advertised relay', async () => {
    const data = input();
    const listA = [{ name: 'tool_b', inputSchema: { type: 'object', properties: { z: { type: 'string' }, a: { type: 'number' } } } },
      { name: 'tool_a', inputSchema: { type: 'object' } }];
    const listB = [{ name: 'tool_a', inputSchema: { type: 'object' } },
      { name: 'tool_b', inputSchema: { properties: { a: { type: 'number' }, z: { type: 'string' } }, type: 'object' } }];
    nativeCanvasSessionStore(data).write('native-thread', nativeCanvasToolsHash(listA));
    const saved = nativeCanvasSessionStore(data).read();
    let server!: { url: string; http_headers: Record<string, string> };
    const request = async (method: string, params: unknown = {}) => {
      const response = await fetch(server.url, { method: 'POST', headers: { ...server.http_headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      return (await response.json()).result;
    };
    const result = { content: [{ type: 'text', text: '真实操作回执' }] };
    const callTool = vi.fn(async () => result);
    const f = fixture(async send => {
      const page = await request('tools/call', { name: 'oxlyc_canvas_directory', arguments: { topic: 'layout' } });
      expect(JSON.parse(page.content[0].text).guidance).toBeTruthy();
      expect(await request('tools/call', { name: 'oxlyc_canvas_run', arguments: { name: 'tool_b', arguments: { a: 2 } } })).toEqual(result);
      expect(await request('tools/call', { name: 'oxlyc_canvas_run', arguments: { name: 'other_scope', arguments: {} } })).toMatchObject({ isError: true });
      send(completed());
    }, undefined, false, async frame => {
      const config = frame.params?.config as { mcp_servers: Record<string, typeof server> };
      server = config.mcp_servers.oxlyc_creative_skills;
      expect((await request('tools/list')).tools).toEqual(canvasDirectoryTools);
    });
    await runNativeCanvasTurn(data, dependencies(f, { createMcpClient: () => ({ listTools: async () => listB, callTool }) }));
    expect(f.requests.find(r => r.method === 'thread/resume')?.params).toMatchObject({
      threadId: saved?.nativeThreadId, developerInstructions: expect.stringContaining(canvasGuideInstructions),
    });
    expect(f.requests.find(r => r.method === 'thread/resume')?.params).not.toHaveProperty('dynamicTools');
    expect(f.requests.some(r => r.method === 'thread/start')).toBe(false);
    expect(callTool.mock.calls).toEqual([['tool_b', { a: 2 }]]);
    expect(nativeCanvasSessionStore(data).read()).toEqual(saved);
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
