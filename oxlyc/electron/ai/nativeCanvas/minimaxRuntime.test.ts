import * as nodeRuntime from '../../runtime/nodeRuntime';
import { canvasRun } from './fixtures/canvasDirectoryCall';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { runMiniMaxCanvasTurn } from './minimaxRuntime';
import { createMiniMaxCanvasModelInventory } from './minimaxModelInventory';
import { createDraftExecution } from './draftExecution';
import { watchBreakdownDelivery } from './breakdownDeliveryFile';
import { MiniMaxCanvasRpc, resolveMiniMaxCanvasEntry, startMiniMaxCanvasLogin, type MiniMaxFrame } from './minimaxAcp';
import type { NativeCanvasTurnInput } from './runtime';
import { miniMaxAssetWriterThread } from '../../shared/dramaSkill';
import { nativeCanvasSessionStore } from './sessionStore';
import { assertCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';
import { bindFixtureWritingTurn, entryMarker, referenceMarker, readFixtureMcpResource } from './fixtures/boundWriting';
afterEach(() => vi.unstubAllEnvs());

const roots: string[] = [];
const temporary = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-minimax-unit-')); roots.push(root); return root; };
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('oxlyc-minimax-unit-')) {
      await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    }
  }
});
const tools = [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object' } }, { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }];
const modelA = 'm:minimax:MiniMax-M3:u', modelB = 'm:fixture:Other%20Provider:v:thinking';
const entry = { executable: 'node', args: ['fixture/cli.js'], cliPath: 'fixture/cli.js' };
type Send = (frame: MiniMaxFrame) => void;
function fixture(prompt: (frame: MiniMaxFrame, send: Send) => void, options: { steer?: boolean; rejectEffort?: boolean; rejectModel?: string; authError?: boolean; modelAuthError?: boolean; noModels?: boolean; explicitDefault?: boolean;
  context?: 'supported' | 'ignored' | 'empty' | 'drift';
  loadOnly?: boolean; wrongResumeId?: boolean; version?: string; resumeError?: string; reply?: (frame: MiniMaxFrame, send: Send) => void } = {}) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => { child.emit('close', 0); return true; }) }) as unknown as RpcChild;
  const requests: MiniMaxFrame[] = [], send: Send = frame => { child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n'); };
  let buffer = '', model = modelA, effort = 'medium', permission = 'bypassPermissions';
  let context = '512000';
  const configs = () => [
    { id: 'model', currentValue: model, options: options.noModels ? [] : [{ value: modelA, name: 'MiniMax fixture' }, { value: modelB, name: 'Other provider' }] },
    { id: 'thinkingEffort', currentValue: effort, options: [...(options.explicitDefault ? ['default'] : []), ...(model === modelB ? ['low', 'high'] : ['low', 'medium', 'high'])].map(value => ({ value })) },
    { id: 'permissionMode', currentValue: permission, options: [{ value: 'default', name: 'Ask' }, { value: 'bypassPermissions', name: 'Full access' }] },
    ...(options.context && model === modelA ? [{ id: 'contextWindow', currentValue: context,
      options: ['512000', '1000000', '1M', '0400000', '1e4', '99999999999999999'].map(value => ({ value })) }] : []),
  ];
  child.stdin.on('data', chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const frame = JSON.parse(buffer.slice(0, end)) as MiniMaxFrame; buffer = buffer.slice(end + 1); requests.push(frame);
      queueMicrotask(() => {
        if (frame.method === 'initialize') send({ id: frame.id, result: { protocolVersion: 1, agentInfo: { version: options.version || '0.7.7' },
          ...(options.steer && { _meta: { 'minimax-code/extensions': { methods: ['mcode/session/steer'] } } }), agentCapabilities: {
          loadSession: true, promptCapabilities: { embeddedContext: false }, mcpCapabilities: { http: true },
          sessionCapabilities: options.loadOnly ? {} : { resume: {}, close: {}, list: {} } } } });
        else if (frame.method === 'authenticate') send(options.authError
          ? { id: frame.id, error: { code: -32000, message: 'Authentication required: Run mcode login and try again.' } } : { id: frame.id, result: {} });
        else if (['session/new', 'session/load', 'session/resume'].includes(frame.method || '')) {
          if (frame.method !== 'session/new' && options.resumeError) { send({ id: frame.id, error: { code: -32002, message: options.resumeError } }); return; }
          // Official MCode discovers MCP lazily only after session/prompt. No tools/list occurs here.
          if (frame.method === 'session/load') send({ method: 'session/update', params: { sessionId: 'minimax:native', update: {
            sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OLD HISTORY' } } } });
          send({ id: frame.id, result: { sessionId: options.wrongResumeId && frame.method !== 'session/new' ? 'wrong-session' : 'minimax:native', configOptions: configs() } });
        } else if (frame.method === 'session/set_config_option') {
          if (options.modelAuthError) { send({ id: frame.id, error: { code: -32000, message: 'Authentication required' } }); return; }
          if (frame.params?.configId === 'model' && frame.params.value === options.rejectModel) {
            send({ id: frame.id, error: { code: -32603, message: 'Internal error' } }); return;
          }
          if (frame.params?.configId === 'model') { model = String(frame.params.value); effort = model === modelB ? 'low' : 'medium'; }
          if (frame.params?.configId === 'thinkingEffort' && !options.rejectEffort) effort = String(frame.params.value);
          if (frame.params?.configId === 'permissionMode') permission = String(frame.params.value);
          if (frame.params?.configId === 'permissionMode' && options.context === 'drift') context = '512000';
          if (frame.params?.configId === 'contextWindow') {
            if (options.context === 'empty') { send({ id: frame.id, result: {} }); return; }
            if (options.context !== 'ignored') context = String(frame.params.value);
          }
          send({ id: frame.id, result: { configOptions: configs() } });
        } else if (frame.method === 'session/close') send({ id: frame.id, result: {} });
        else if (frame.method === 'session/prompt') prompt(frame, send);
        else options.reply?.(frame, send);
      });
    }
  });
  let systemPromptFile = '', systemPrompt = '';
  const launch = vi.fn((_executable: string, args: string[]) => {
    const index = args.indexOf('--append-system-prompt-file');
    if (index >= 0) { systemPromptFile = args[index + 1]; systemPrompt = fs.readFileSync(systemPromptFile, 'utf8'); }
    return child;
  }) as unknown as RpcLaunch;
  return { child, requests, send, launch, get systemPrompt() { return systemPrompt; }, get systemPromptFile() { return systemPromptFile; }, get server() {
    return (requests.find(frame => ['session/new', 'session/load', 'session/resume'].includes(frame.method || ''))!.params!.mcpServers as Array<{ url: string; headers: Array<{ name: string; value: string }> }>)[0];
  } };
}
const done = (frame: MiniMaxFrame, send: Send) => {
  send({ method: 'session/update', params: { sessionId: 'minimax:native', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '完成' } } } });
  send({ id: frame.id, result: { stopReason: 'end_turn', usage: { inputTokens: 2, outputTokens: 1 } } });
};
const input = (): NativeCanvasTurnInput => ({ agent: 'minimax', projectRoot: temporary(), projectId: 'isolated', canvasId: 'canvas', threadId: 'chat',
  message: '整理画布', model: modelA, reasoningEffort: 'low', skills: [], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(async () => false) });
const deps = (fake: ReturnType<typeof fixture>, overrides = {}) => ({ resolveEntry: () => entry, launch: fake.launch,
  timeoutMs: 2000, createMcpClient: () => ({ listTools: async () => tools, callTool: vi.fn(async () => ({ content: [{ type: 'text', text: 'receipt' }] })) }), ...overrides });

describe('MiniMax Code official ACP canvas', () => {
  it('uses only per-model decimal context tiers and applies the explicit default on resume', async () => {
    const probe = fixture(done, { context: 'supported', version: '0.8.8' });
    const inventory = createMiniMaxCanvasModelInventory({ resolveEntry: () => entry, launch: probe.launch });
    const { models } = await inventory(true);
    expect(models[0].contextWindow).toEqual({ options: [512000, 1000000], defaultTokens: 512000 });
    expect(models[1].contextWindow).toBeUndefined();
    const data = input();
    for (const contextWindow of [1000000, 512000]) {
      const fake = fixture(done, { context: 'supported' });
      await runMiniMaxCanvasTurn({ ...data, contextWindow }, deps(fake));
      expect(fake.requests.some(frame => frame.method === (contextWindow === 512000 ? 'session/resume' : 'session/new'))).toBe(true);
      expect(fake.requests.find(frame => frame.params?.configId === 'contextWindow')?.params?.value).toBe(String(contextWindow));
    }
  });
  it('never sends a prompt when the context is unsupported, unconfirmed, or reset by a later configuration', async () => {
    for (const context of ['supported', 'ignored', 'empty', 'drift'] as const) {
      const fake = fixture(done, { context });
      const contextWindow = context === 'supported' ? 400000 : context === 'empty' ? 512000 : 1000000;
      await expect(runMiniMaxCanvasTurn({ ...input(), contextWindow }, deps(fake))).rejects.toThrow('上下文');
      expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    }
  });
  it('resumes the same project writer across scenes and keeps chats, one-shot tasks and projects separate', async () => {
    const data = { ...input(), threadId: miniMaxAssetWriterThread };
    const turn = async (change: Partial<NativeCanvasTurnInput>, method: string) => {
      const fake = fixture(done);
      await runMiniMaxCanvasTurn({ ...data, ...change }, deps(fake));
      const opened = fake.requests.filter(frame => ['session/new', 'session/resume'].includes(frame.method || ''));
      expect(opened.map(frame => frame.method)).toEqual([method]);
      if (method === 'session/resume') expect(opened[0].params?.sessionId).toBe('minimax:native');
      return opened[0].params?.cwd;
    };
    const a = await turn({}, 'session/new');
    expect(await turn({ message: '另一项资产' }, 'session/resume')).toBe(a);
    expect(await turn({ canvasId: 'scene-2', model: modelB }, 'session/resume')).toBe(a);
    expect(await turn({ projectId: 'b' }, 'session/new')).not.toBe(a);
    expect(await turn({ threadId: 'chat' }, 'session/new')).not.toBe(a);
    expect(await turn({ threadId: 'drama-draft-' + crypto.randomUUID() }, 'session/new')).not.toBe(a);
    expect(await turn({}, 'session/resume')).toBe(a);
  });
  it('only replaces a missing project writer before sending, after confirming absence in its workspace', async () => {
    const data = { ...input(), threadId: miniMaxAssetWriterThread };
    const store = nativeCanvasSessionStore(data);
    store.write('previous', 'tools');
    const resumeError = 'Resource not found: previous';
    const recover = (page: Record<string, unknown>, message = resumeError) => fixture(done, { resumeError: message, reply: (frame, send) => {
      if (frame.method === 'session/list') {
        expect(frame.params).toEqual({ cwd: store.workspace });
        send({ id: frame.id, result: page });
      }
    } });
    for (const fake of [recover({ sessions: [{ sessionId: 'previous' }] }), recover({ sessions: [], nextCursor: 'more' }),
      recover({}), recover({ sessions: [] }, 'connection lost')]) {
      await expect(runMiniMaxCanvasTurn(data, deps(fake))).rejects.toThrow();
      expect(fake.requests.some(frame => frame.method === 'session/new' || frame.method === 'session/prompt')).toBe(false);
      expect(store.read()?.nativeThreadId).toBe('previous');
    }
    const fake = recover({ sessions: [] });
    await runMiniMaxCanvasTurn(data, deps(fake));
    expect(fake.requests.filter(frame => frame.method === 'session/prompt')).toHaveLength(1);
    expect(store.read()?.nativeThreadId).toBe('minimax:native');
  });
  it('submits the exact workspace draft through the scoped canvas relay and rejects a different filename', async () => {
    const data = input(), fake = fixture(() => undefined);
    data.nativePermissionMode = 'interactive';
    const tool = 'oxlyc_drama_analysis', taskId = 'a'.repeat(64), unitId = 'unit-1';
    const filename = `dopi-${taskId}-${unitId}.json`;
    const payload = { rows: [], assets: { 道具资产: [] }, source_check: { '1-1': [{ quote: '色厉内荏', props: [] }] } };
    const workspace = nativeCanvasSessionStore(data).workspace;
    const callTool = vi.fn(async (_name: string, args: { action: string }) => ({
      content: [{ type: 'text', text: args.action === 'start' ? JSON.stringify({ taskId, nextUnit: { unitId } }) : 'receipt' }],
    }));
    const running = runMiniMaxCanvasTurn(data, deps(fake, { createMcpClient: () => ({
      listTools: async () => [{ name: tool, inputSchema: { type: 'object' } }], callTool,
    }) }));
    try {
      await vi.waitFor(() => expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(true));
      expect(fake.systemPrompt).toContain('workspaceSubmit.path');
      const server = fake.server, headers = Object.fromEntries(server.headers.map(header => [header.name, header.value]));
      const call = async (args: Record<string, unknown>) => {
        const params = canvasRun(tool, args);
        const reply = await fetch(server.url, { method: 'POST', headers,
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }) });
        return (await reply.json()).result;
      };
      const start = await call({ action: 'start' });
      const { workspaceSubmit } = JSON.parse(start.content[0].text);
      expect(workspaceSubmit).toEqual({ action: 'submit', taskId, unitId, path: filename });
      callTool.mockClear();
      expect((await call({ ...workspaceSubmit, path: '../project.json' })).isError).toBe(true);
      expect((await call(workspaceSubmit)).isError).toBe(true);
      fs.writeFileSync(path.join(workspace, filename), '{');
      expect((await call(workspaceSubmit)).isError).toBe(true);
      expect(callTool).not.toHaveBeenCalled();
      fs.writeFileSync(path.join(workspace, filename), '\uFEFF' + JSON.stringify(payload));
      expect((await call(workspaceSubmit)).content[0].text).toBe('receipt');
      expect(callTool).toHaveBeenCalledExactlyOnceWith(tool, { action: 'submit', taskId, unitId, payload });
    } finally {
      const frame = fake.requests.find(frame => frame.method === 'session/prompt');
      if (frame) done(frame, fake.send);
      await running;
    }
  });
  it.each([true, false])('registers in-turn input only for advertised extension methods (steer=%s)', async supported => {
    const ready = vi.fn<NonNullable<NativeCanvasTurnInput['onSteerReady']>>(), submitted = vi.fn();
    const fake = fixture(() => undefined, { steer: supported, reply: (frame, send) => {
      if (frame.method === 'mcode/session/steer') send({ id: frame.id, result: { mode: 'steered', turnId: 'active' } });
    } });
    const pending = runMiniMaxCanvasTurn({ ...input(), onSteerReady: ready, onPromptSubmitted: submitted }, deps(fake));
    await vi.waitFor(() => expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(true));
    expect(submitted).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    fake.send({ method: 'session/update', params: { sessionId: 'foreign', update: { sessionUpdate: 'agent_thought_chunk' } } });
    expect(ready).not.toHaveBeenCalled();
    fake.send({ method: 'session/update', params: { sessionId: 'minimax:native', update: { sessionUpdate: 'agent_thought_chunk' } } });
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledOnce());
    const steer = ready.mock.calls.find(([handler]) => handler)?.[0];
    expect(!!steer).toBe(supported);
    if (steer) {
      expect(ready.mock.invocationCallOrder[0]).toBeLessThan(submitted.mock.invocationCallOrder[0]);
      await steer('queued-1', '保留道具');
      expect(fake.requests.find(r => r.method === 'mcode/session/steer')?.params)
        .toEqual({ sessionId: 'minimax:native', text: '保留道具', clientRequestId: 'queued-1' });
    }
    done(fake.requests.find(r => r.method === 'session/prompt')!, fake.send);
    await pending;
    expect(fake.requests.filter(r => r.method === 'session/prompt')).toHaveLength(1);
    if (steer) await expect(steer('late', '补充')).rejects.toThrow();
  });
  it('rejects queue, empty and mismatched-turn receipts, preserving an in-flight reply across the prompt end', async () => {
    const ready = vi.fn<NonNullable<NativeCanvasTurnInput['onSteerReady']>>();
    let response: Record<string, unknown> | undefined = { mode: 'steered', turnId: 'turn-a' };
    const fake = fixture((_frame, send) => send({ method: 'session/update', params: { sessionId: 'minimax:native',
      update: { sessionUpdate: 'agent_thought_chunk' } } }), { steer: true, reply: (frame, send) => {
      if (frame.method === 'mcode/session/steer' && response) send({ id: frame.id, result: response });
    } });
    const run = runMiniMaxCanvasTurn({ ...input(), onSteerReady: ready }, deps(fake));
    await vi.waitFor(() => expect(ready).toHaveBeenCalledWith(expect.any(Function)));
    const steer = ready.mock.calls[0][0]!;
    await steer('one', '第一条');
    for (const [index, result] of [{ mode: 'queued', turnId: 'turn-a' }, { mode: 'steered' }, { mode: 'steered', turnId: 'turn-b' }].entries()) {
      response = result;
      await expect(steer('bad-' + index, '未接收')).rejects.toThrow('未确认');
    }
    response = undefined;
    const late = steer('last', '最后一条');
    const request = fake.requests.find(r => r.params?.clientRequestId === 'last')!;
    done(fake.requests.find(r => r.method === 'session/prompt')!, fake.send);
    await vi.waitFor(() => expect(ready).toHaveBeenLastCalledWith(null));
    await expect(steer('stale', '晚到')).rejects.toThrow('本轮已结束');
    fake.send({ id: request.id, result: { mode: 'steered', turnId: 'turn-a' } });
    await late;
    await expect(run).resolves.toMatchObject({ text: '完成' });
    expect(fake.requests.filter(r => r.method === 'session/prompt')).toHaveLength(1);
    expect(fake.requests.some(r => r.method === 'session/cancel')).toBe(false);
  });
  it('reads a changed JSON deliverable from the breakdown workspace without reusing an earlier file', async () => {
    const data = input(); data.scope = 'drama'; data.execution = createDraftExecution(data);
    const workspace = nativeCanvasSessionStore(data).workspace;
    const file = 'segment_01_scene01_draft.json', value = JSON.stringify({ assets: {}, rows: [], scene_index: [], source_check: {} });
    const fake = fixture((frame, send) => {
      fs.writeFileSync(path.join(workspace, file), value);
      send({ method: 'session/update', params: { sessionId: 'minimax:native', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: file } } } });
      send({ id: frame.id, result: { stopReason: 'end_turn' } });
    });
    await expect(runMiniMaxCanvasTurn(data, deps(fake))).resolves.toMatchObject({ text: value });
    expect(fake.systemPrompt).not.toMatch(/dopi-segment\.json|workspaceSubmit\.path|use the isolated/i);
    expect(fake.systemPrompt).toContain('直接回复完整 JSON');
    expect(watchBreakdownDelivery(workspace)(file)).toBe(file);
  });
  it('reads the bound writing entry and its template through the per-turn ACP relay', async () => {
    const data = input(), execution = bindFixtureWritingTurn(data), fake = fixture(() => undefined);
    data.threadId = 'drama-draft-aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
    const running = runMiniMaxCanvasTurn(data, deps(fake));
    try {
      await vi.waitFor(() => expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(true));
      const frame = fake.requests.find(frame => frame.method === 'session/prompt')!;
      expect(JSON.stringify(frame.params)).not.toContain(entryMarker);
      expect(fake.systemPrompt).not.toMatch(/workspaceSubmit\.path|configured extensions|user-selected Skill for/);
      fake.send({ method: 'session/update', params: { sessionId: 'minimax:native', update: {
        sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '我先读取规则。' },
      } } });
      const server = fake.server, headers = Object.fromEntries(server.headers.map(header => [header.name, header.value]));
      expect(await readFixtureMcpResource(server.url, headers, 'SKILL.md')).toContain(entryMarker);
      expect(await readFixtureMcpResource(server.url, headers, 'references/rule.md')).toBe(referenceMarker);
      execution.assertWritingEntryRead();
    } finally {
      const frame = fake.requests.find(frame => frame.method === 'session/prompt');
      if (frame) done(frame, fake.send);
      await expect(running).resolves.toMatchObject({ text: '完成' });
    }
  });
  it('does not advertise workspace file submission for read-only feedback', async () => {
    const data = input(), fake = fixture(done);
    await runMiniMaxCanvasTurn({ ...data, assetFeedback: 'inspect' }, deps(fake));
    expect(fake.systemPrompt).not.toMatch(/workspaceSubmit\.path|Use the isolated|configured extensions/);
    expect(fake.systemPrompt).toContain('oxlyc_canvas_directory');
  });
  it('accepts a late native reply after showing the wait notice', async () => {
    const data = input(), fake = fixture(() => undefined);
    const pending = runMiniMaxCanvasTurn(data, deps(fake, { timeoutMs: 250 }));
    await vi.waitFor(() => expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 MiniMax Code') }));
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
    done(fake.requests.find(frame => frame.method === 'session/prompt')!, fake.send);
    await expect(pending).resolves.toMatchObject({ text: '完成' });
  });
  it('returns only the final assistant message to a script breakdown after a tool call', async () => {
    const data = input();
    data.scope = 'drama';
    data.threadId = 'drama-draft-aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
    data.execution = createDraftExecution(data);
    const fake = fixture((frame, send) => {
      const update = (value: Record<string, unknown>) => send({ method: 'session/update', params: { sessionId: 'minimax:native', update: value } });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '先读取规则。' } });
      update({ sessionUpdate: 'tool_call', toolCallId: 'read', title: '读取规则' });
      done(frame, send);
    });
    await expect(runMiniMaxCanvasTurn(data, deps(fake))).resolves.toMatchObject({ text: '完成' });
    expect(data.onEvent).toHaveBeenCalledWith({ type: 'content-delta', delta: '先读取规则。' });
  });
  it('supports lazy MCP discovery/read/edit/read and preserves session identity across fresh processes', async () => {
    const data = input(), calls: string[] = [];
    const fake = fixture((frame, send) => { void (async () => {
      const server = fake.server, headers = Object.fromEntries(server.headers.map(header => [header.name, header.value]));
      const listed = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).then(response => response.json());
      expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['oxlyc_canvas_directory', 'oxlyc_canvas_run']);
      for (const name of ['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']) {
        const result = await fetch(server.url, { method: 'POST', headers,
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: canvasRun(name) }) }).then(response => response.json());
        expect(result.result.content[0].text).toBe(name);
      }
      done(frame, send);
    })(); });
    const result = await runMiniMaxCanvasTurn(data, deps(fake, { createMcpClient: () => ({ listTools: async () => tools,
      callTool: async (name: string) => { calls.push(name); return { content: [{ type: 'text', text: name }] }; } }) }));
    expect(calls).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']);
    expect(result).toEqual({ text: '完成', usage: { promptTokens: 2, completionTokens: 1, totalTokens: 3 } });
    expect(fake.requests.filter(frame => frame.method === 'session/set_config_option').map(frame => [frame.params?.configId, frame.params?.value]))
      .toEqual([['thinkingEffort', 'low'], ['permissionMode', 'default']]);
    const second = fixture(done); await runMiniMaxCanvasTurn({ ...data, reasoningEffort: 'high', model: modelB }, deps(second));
    expect(second.requests.find(frame => frame.method === 'session/resume')?.params?.sessionId).toBe('minimax:native');
    expect(nativeCanvasSessionStore(data).read()).toMatchObject({ agent: 'minimax', nativeThreadId: 'minimax:native' });
    const third = fixture(done, { loadOnly: true }); await runMiniMaxCanvasTurn(data, deps(third));
    expect(vi.mocked(data.onEvent).mock.calls.some(([event]) => event.type === 'content-delta' && event.delta.includes('OLD'))).toBe(false);
  });
  it('rejects changed restore identity without overwriting the mapping or submitting a prompt', async () => {
    const data = input(); const first = fixture(done); await runMiniMaxCanvasTurn(data, deps(first));
    const second = fixture(done, { wrongResumeId: true }); await expect(runMiniMaxCanvasTurn(data, deps(second))).rejects.toThrow('不同会话');
    expect(second.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()?.nativeThreadId).toBe('minimax:native');
  });
  it('resets a resumed high effort to the advertised native default instead of inheriting the last turn', async () => {
    const data = input(); const first = fixture(done, { explicitDefault: true });
    await runMiniMaxCanvasTurn({ ...data, reasoningEffort: 'high' }, deps(first));
    const second = fixture(done, { explicitDefault: true });
    await runMiniMaxCanvasTurn({ ...data, reasoningEffort: undefined }, deps(second));
    expect(second.requests.find(frame => frame.params?.configId === 'thinkingEffort')?.params?.value).toBe('default');
    const unknown = fixture(done);
    await expect(runMiniMaxCanvasTurn({ ...data, reasoningEffort: undefined }, deps(unknown))).rejects.toThrow('未提供原生默认');
    expect(unknown.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
  });
  it('keeps host rules and Skills out of native chat history on new and resumed turns', async () => {
    const data = input(), directory = path.join(data.projectRoot, 'selected'); fs.mkdirSync(directory); fs.mkdirSync(path.join(directory, 'references'));
    fs.writeFileSync(path.join(directory, 'SKILL.md'), '---\nname: selected\ndescription: fixture\n---\nRead references/check.md');
    fs.writeFileSync(path.join(directory, 'references/check.md'), 'reference sentinel');
    data.skills = [{ id: 'selected', name: 'selected', path: path.join(directory, 'SKILL.md') }];
    const first = fixture(done); await runMiniMaxCanvasTurn({ ...data, selectedNodeIds: ['node-123'], hostContext: 'attachment-read-rules' }, deps(first));
    const body = first.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt as Array<{ type: string; text: string }>;
    expect(body).toEqual([{ type: 'text', text: data.message }]);
    expect(first.systemPrompt).toContain('node-123'); expect(first.systemPrompt).toContain('attachment-read-rules');
    expect(first.systemPrompt).toContain('Read references/check.md');
    expect(first.systemPrompt).not.toContain('.agents');
    expect(fs.existsSync(first.systemPromptFile)).toBe(false);
    expect(vi.mocked(data.onEvent)).toHaveBeenCalledWith({ type: 'skill-loaded', skillId: 'selected' });
    const second = fixture(done); await runMiniMaxCanvasTurn({ ...data, message: '继续', skills: [] }, deps(second));
    expect(second.requests.find(frame => frame.method === 'session/resume')?.params?.sessionId).toBe('minimax:native');
    expect(second.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt).toEqual([{ type: 'text', text: '继续' }]);
    expect(second.systemPrompt).toContain('Current canvas-attached Skills: []');
    expect(second.systemPrompt).not.toMatch(/node-123|SKILL\.md|attachment-read-rules/);
  });
  it('fails closed on native authentication, unavailable models or unconfirmed effort', async () => {
    const unauth = fixture(done, { authError: true }); await expect(runMiniMaxCanvasTurn(input(), deps(unauth))).rejects.toThrow('尚未登录');
    expect(unauth.requests.some(frame => frame.method === 'session/new')).toBe(false);
    const first = fixture(done); await expect(runMiniMaxCanvasTurn({ ...input(), model: 'invented' }, deps(first))).rejects.toThrow('实际提供');
    expect(first.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    const second = fixture(done, { rejectEffort: true }); await expect(runMiniMaxCanvasTurn(input(), deps(second))).rejects.toThrow('未确认推理强度');
    expect(second.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
  });
  it('uses only per-operation permission, never persistent allow-always', async () => {
    const data = input(); let promptFrame: MiniMaxFrame;
    const fake = fixture((frame, send) => { promptFrame = frame; send({ id: 'permit', method: 'session/request_permission', params: {
      sessionId: 'minimax:native', toolCall: { kind: 'execute', title: 'Run fixture command' }, options: [
        { optionId: 'always', kind: 'allow_always' }, { optionId: 'once', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' } ] } });
    }, { reply: (frame, send) => { if (frame.id === 'permit') { expect(frame.result).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } }); done(promptFrame, send); } } });
    await runMiniMaxCanvasTurn(data, deps(fake)); expect(data.onApproval).not.toHaveBeenCalled();
  });
  it('revokes the canvas lease and relay immediately while approval is pending; late approval cannot run', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal;
    let resolveApproval!: (approved: boolean) => void;
    data.nativePermissionMode = 'interactive';
    data.onApproval = vi.fn(() => new Promise<boolean>(resolve => { resolveApproval = resolve; }));
    const fake = fixture((_frame, send) => send({ id: 80, method: 'session/request_permission', params: { sessionId: 'minimax:native',
      toolCall: { kind: 'edit', title: 'Write local file' }, options: [{ optionId: 'once', kind: 'allow_once' }] } }));
    const run = runMiniMaxCanvasTurn(data, deps(fake)); const rejection = expect(run).rejects.toThrow('已停止');
    await vi.waitFor(() => expect(data.onApproval).toHaveBeenCalled()); controller.abort();
    expect(() => assertCanvasAssistantTurn(data)).toThrow(); resolveApproval(true); await rejection;
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(true);
    expect(fs.existsSync(fake.systemPromptFile)).toBe(false);
    expect(fake.requests.some(frame => frame.id === 80 && !frame.method)).toBe(false);
    await expect(fetch(fake.server.url, { method: 'POST' })).rejects.toThrow();
  });
});

describe('MiniMax Code model metadata and discovery', () => {
  beforeEach(() => vi.stubEnv('OXLYC_SETTINGS_DIR', temporary()));
  it.each(['0.7.9', '0.7.10'])('refreshes metadata across restarts without accumulating native chats on %s', async version => {
    const refresh = async (options: { resumeError?: string } = {}) => {
      const fake = fixture(done, { version, ...options });
      const models = createMiniMaxCanvasModelInventory({ resolveEntry: () => entry, launch: fake.launch });
      const result = await models(true);
      return { fake, result, opened: fake.requests.filter(frame => ['session/new', 'session/resume'].includes(frame.method || '')) };
    };
    const first = await refresh(), second = await refresh();
    expect(first.result.loggedIn && second.result.loggedIn).toBe(true);
    expect(first.opened[0].method).toBe('session/new');
    expect(second.opened).toHaveLength(1);
    expect(second.opened[0].params?.cwd).toBe(first.opened[0].params?.cwd);
    expect(second.opened[0].method).toBe(version === '0.7.10' ? 'session/new' : 'session/resume');
    expect(second.fake.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    if (version === '0.7.9') {
      expect(second.opened[0].params?.sessionId).toBe('minimax:native');
      const failed = await refresh({ resumeError: 'connection lost' });
      expect(failed.result.loggedIn).toBe(false); expect(failed.opened.map(frame => frame.method)).toEqual(['session/resume']);
      const replaced = await refresh({ resumeError: 'Resource not found: minimax:native' });
      expect(replaced.opened.map(frame => frame.method)).toEqual(['session/resume', 'session/new']);
    }
  });
  it('authenticates, preserves opaque provider options and defaults, detaches only its own probe and caches', async () => {
    const fake = fixture(() => { throw new Error('metadata must not generate'); });
    const models = createMiniMaxCanvasModelInventory({ resolveEntry: () => entry, launch: fake.launch, networkKey: () => 'route', timeoutMs: 2000 });
    const result = await models(false);
    expect(result).toMatchObject({ installed: true, loggedIn: true, message: '' });
    expect(result.models).toEqual([
      { id: modelA, name: 'MiniMax fixture', isDefault: true, reasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium' },
      { id: modelB, name: 'Other provider', isDefault: false, reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'low' },
    ]);
    expect(await models(false)).toEqual(result); expect(fake.launch).toHaveBeenCalledOnce();
    expect(fake.requests.some(frame => frame.method === 'session/prompt' || frame.params?.configId === 'permissionMode')).toBe(false);
    expect(fake.requests.at(-1)).toMatchObject({ method: 'session/close', params: { sessionId: 'minimax:native' } });
    expect(fake.requests.some(frame => frame.method === 'session/delete')).toBe(false);
  });
  it('does not treat anonymous initialize metadata as logged in or create a session after failed native authentication', async () => {
    const fake = fixture(done, { authError: true });
    const models = createMiniMaxCanvasModelInventory({ resolveEntry: () => entry, launch: fake.launch, timeoutMs: 2000 });
    expect(await models(false)).toMatchObject({ installed: true, loggedIn: false, models: [] });
    expect(fake.requests.map(frame => frame.method)).toEqual(['initialize', 'authenticate']);
    expect(await createMiniMaxCanvasModelInventory({ resolveEntry: () => null })(false)).toMatchObject({ installed: false, loggedIn: false });
  });
  it('does not reuse an expired account after every model configuration failed authentication', async () => {
    const expired = fixture(done, { modelAuthError: true }), ready = fixture(done);
    const launch = vi.fn().mockReturnValueOnce(expired.child).mockReturnValueOnce(ready.child);
    const models = createMiniMaxCanvasModelInventory({ resolveEntry: () => entry, launch, timeoutMs: 2000 });
    expect(await models(false)).toMatchObject({ loggedIn: false, models: [], message: expect.stringContaining('尚未登录') });
    expect((await models(false)).models).toHaveLength(2);
  });
  it('retries an empty catalog after confirmed native authentication without asking for a second login', async () => {
    const empty = fixture(done, { noModels: true }), ready = fixture(done);
    const launch = vi.fn().mockReturnValueOnce(empty.child).mockReturnValueOnce(ready.child);
    const models = createMiniMaxCanvasModelInventory({ resolveEntry: () => entry, launch, timeoutMs: 2000 });
    expect(await models(false)).toMatchObject({ loggedIn: true, models: [], message: expect.stringContaining('已登录') });
    expect((await models(false)).models).toHaveLength(2);
    expect(empty.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
  });
  it('retains real catalog choices when one native variant metadata request fails, without copying stale effort', async () => {
    const fake = fixture(done, { rejectModel: modelA });
    const models = createMiniMaxCanvasModelInventory({ resolveEntry: () => entry, launch: fake.launch, timeoutMs: 2000 });
    const result = await models(false);
    expect(result).toMatchObject({ installed: true, loggedIn: true, models: [
      { id: modelA, name: 'MiniMax fixture', isDefault: true },
      { id: modelB, reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'low' },
    ] });
    expect(result.models[0].reasoningEfforts).toBeUndefined(); expect(result.capabilityNote).toContain('部分模型');
    expect(result.models[0].unavailableReason).toContain('未确认');
    expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
  });
  it('discovers official package/managed launcher while rejecting desktop and connector tools', () => {
    const root = temporary(), cli = path.join(root, 'official', 'cli.js'); fs.mkdirSync(path.dirname(cli)); fs.writeFileSync(cli, '');
    fs.writeFileSync(path.join(path.dirname(cli), 'package.json'), JSON.stringify({ name: '@minimax-ai/code', bin: { mcode: './cli.js' } }));
    expect(resolveMiniMaxCanvasEntry({ OXLYC_MINIMAX_CLI: cli }, root)?.cliPath).toBe(cli);
    fs.writeFileSync(path.join(path.dirname(cli), 'package.json'), JSON.stringify({ name: '@mavis/mcode-tools-host', bin: { mcode: './cli.js' } }));
    expect(resolveMiniMaxCanvasEntry({ OXLYC_MINIMAX_CLI: cli }, root)).toBeNull();
    const release = path.join(root, '.minimax-code', 'releases', '0.7.7'), official = path.join(release, 'node_modules', '@minimax-ai', 'code');
    fs.mkdirSync(official, { recursive: true }); fs.writeFileSync(path.join(official, 'cli.js'), '');
    fs.writeFileSync(path.join(official, 'package.json'), JSON.stringify({ name: '@minimax-ai/code', bin: { mcode: './cli.js' } }));
    fs.writeFileSync(path.join(root, '.minimax-code', 'current'), '0.7.7');
    const node = path.join(root, 'managed node.exe'); fs.writeFileSync(node, '');
    fs.writeFileSync(path.join(release, '.mcode-launcher.cmd'), `@ECHO off\n"${node}" "%~dp0node_modules\\@minimax-ai\\code\\cli.js" %*\n`);
    expect(resolveMiniMaxCanvasEntry({}, root)).toEqual({ executable: node, args: [path.join(official, 'cli.js')], cliPath: path.join(official, 'cli.js') });
    const unicodeNode = path.join(root, "张三's node.exe"); fs.writeFileSync(unicodeNode, '');
    fs.writeFileSync(path.join(release, '.mcode-launcher.ps1'),
      `#!/usr/bin/env pwsh\n& '${unicodeNode.replaceAll("'", "''")}' (Join-Path $PSScriptRoot 'node_modules\\@minimax-ai\\code\\cli.js') @args\n`);
    expect(resolveMiniMaxCanvasEntry({}, root)?.executable).toBe(unicodeNode);
  });
  it.skipIf(process.platform === 'win32')('uses the official POSIX launcher with its pinned Node runtime after a fresh install', () => {
    const root = temporary(), install = path.join(root, '.minimax-code');
    const release = path.join(install, 'releases', '0.7.7'), pkg = path.join(release, 'lib/node_modules/@minimax-ai/code');
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(path.join(pkg, 'cli.js'), '');
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@minimax-ai/code', bin: { mcode: './cli.js' } }));
    fs.writeFileSync(path.join(install, 'current'), '0.7.7');
    const launcher = path.join(release, '.mcode-launcher');
    fs.writeFileSync(launcher, '#!/bin/sh\n', { mode: 0o700 });
    expect(resolveMiniMaxCanvasEntry({}, root)).toEqual({ executable: launcher, args: [], cliPath: path.join(pkg, 'cli.js') });
  });
  it('uses the verified Dopi runtime only for a real CLI without its own Node or an installed Node', () => {
    const root = temporary(), cli = path.join(root, '用户 目录', 'cli.js');
    const bundled = path.join(root, 'Dopi', 'node-runtime', 'node.exe');
    const runtime = vi.spyOn(nodeRuntime, 'resolveNodeRuntime').mockReturnValue(bundled);
    try {
      const env = { OXLYC_MINIMAX_CLI: cli };
      expect(resolveMiniMaxCanvasEntry(env, root)).toBeNull();
      expect(runtime).not.toHaveBeenCalled();
      fs.mkdirSync(path.dirname(cli)); fs.writeFileSync(cli, '');
      fs.writeFileSync(path.join(path.dirname(cli), 'package.json'), JSON.stringify({ name: '@minimax-ai/code', bin: { mcode: './cli.js' } }));
      expect(resolveMiniMaxCanvasEntry(env, root)).toEqual({ executable: bundled, args: [cli], cliPath: cli });
      const installed = path.join(root, process.platform === 'win32' ? 'node.exe' : 'node');
      fs.writeFileSync(installed, '');
      expect(resolveMiniMaxCanvasEntry({ ...env, PATH: root }, root)?.executable).toBe(installed);
      expect(runtime).toHaveBeenCalledOnce();
      runtime.mockImplementation(() => { throw new Error('missing runtime'); });
      expect(() => resolveMiniMaxCanvasEntry(env, root)).toThrow('missing runtime');
    } finally { runtime.mockRestore(); }
  });
  it('starts the resolved mcode login command for the chosen account region', async () => {
    const root = temporary(), cli = path.join(root, 'cli.js'), record = path.join(root, 'args.json');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: '@minimax-ai/code', bin: { mcode: './cli.js' } }));
    fs.writeFileSync(cli, 'require("node:fs").writeFileSync(require("node:path").join(__dirname, "args.json"), JSON.stringify(process.argv.slice(2)))');
    vi.stubEnv('OXLYC_MINIMAX_CLI', cli);
    try {
      expect(await startMiniMaxCanvasLogin('global')).toEqual({ ok: true });
      expect(JSON.parse(fs.readFileSync(record, 'utf8'))).toEqual(['login', '--region', 'global']);
      expect(await startMiniMaxCanvasLogin('cn')).toEqual({ ok: true });
      expect(JSON.parse(fs.readFileSync(record, 'utf8'))).toEqual(['login', '--region', 'cn']);
    } finally { vi.unstubAllEnvs(); }
  });
  it('removes inherited embedding credentials, bounds JSONL frames and never forwards raw stderr', async () => {
    const fake = fixture(done), errors = vi.fn();
    const rpc = new MiniMaxCanvasRpc(entry, temporary(), { MCODE_AUTH_BROKER_CAP_FILE: 'secret', MAVIS_ACCESS_TOKEN: 'secret',
      ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require bad.js', node_path: 'bad', MINIMAX_DATA_DIR: 'official-profile', HTTPS_PROXY: 'http://proxy' }, fake.launch);
    rpc.onError = errors;
    const env = vi.mocked(fake.launch).mock.calls[0][2]?.env;
    expect(env).toEqual({ MINIMAX_DATA_DIR: 'official-profile', HTTPS_PROXY: 'http://proxy' });
    fake.child.stderr.emit('data', 'secret stderr'); expect(errors).not.toHaveBeenCalled();
    fake.child.stdout.write('x'.repeat(8 * 1024 * 1024 + 1)); expect(errors).toHaveBeenCalledOnce(); await rpc.stopped;
  });
});
