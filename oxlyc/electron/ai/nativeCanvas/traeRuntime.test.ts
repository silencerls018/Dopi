import { canvasRun } from './fixtures/canvasDirectoryCall';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { runTraeCanvasTurn } from './traeRuntime';
import { bindFixtureBreakdownTurn, bindFixtureWritingSkill, entryMarker, readFixtureMcpResource, referenceMarker } from './fixtures/boundWriting';
import type { TraeFrame } from './traeAcp';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore } from './sessionStore';
import { assertCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';

const roots: string[] = [];
const temporary = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-trae-unit-')); roots.push(root); return root; };
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
});
const tools = [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object' } }, { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }];
type Send = (frame: TraeFrame) => void;
function fixture(prompt: (frame: TraeFrame, send: Send) => void, options: { sessionId?: string; steering?: boolean; rejectEffort?: boolean; resetEffort?: boolean; deferDiscovery?: boolean; reply?: (frame: TraeFrame, send: Send) => void } = {}) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => { child.emit('close', 0); return true; }) }) as unknown as RpcChild;
  const requests: TraeFrame[] = [], send: Send = frame => { child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n'); };
  let buffer = '', model = 'trae-fixture', effort = 'high', mode = 'default';
  const configs = () => [
    { id: 'model', currentValue: model, options: [{ value: 'trae-fixture', name: 'Trae fixture' }, { value: 'trae-second', name: 'Trae second' }, { value: 'claude-fixture' }] },
    { id: 'effort', currentValue: effort, options: (model === 'trae-second' ? ['low', 'high'] : ['low', 'medium', 'high']).map(value => ({ value })) },
    { id: 'mode', currentValue: mode, options: [{ value: 'default' }] },
  ];
  child.stdin.on('data', chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const frame = JSON.parse(buffer.slice(0, end)) as TraeFrame; buffer = buffer.slice(end + 1); requests.push(frame);
      queueMicrotask(() => { void (async () => {
        if (frame.method === 'initialize') send({ id: frame.id, result: { protocolVersion: 1,
          ...(options.steering ? { _meta: { steering: { supported: true } } } : {}), agentCapabilities: {
          loadSession: true, promptCapabilities: { embeddedContext: true }, mcpCapabilities: { http: true } } } });
        else if (frame.method === 'session/new' || frame.method === 'session/load') {
          const server = (frame.params?.mcpServers as Array<{ url: string; headers: Array<{ name: string; value: string }> }>)[0];
          if (server && !options.deferDiscovery) await fetch(server.url, { method: 'POST', headers: Object.fromEntries(server.headers.map(header => [header.name, header.value])),
            body: JSON.stringify({ jsonrpc: '2.0', id: 'discover', method: 'tools/list' }) });
          if (frame.method === 'session/load') send({ method: 'session/update', params: { sessionId: 'trae:native', update: {
            sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OLD HISTORY' } } } });
          send({ id: frame.id, result: { sessionId: options.sessionId || 'trae:native', configOptions: configs() } });
        } else if (frame.method === 'session/set_config_option') {
          if (frame.params?.configId === 'model') model = String(frame.params.value);
          if (frame.params?.configId === 'effort' && !options.rejectEffort) effort = String(frame.params.value);
          if (frame.params?.configId === 'mode') mode = String(frame.params.value);
          if (frame.params?.configId === 'mode' && options.resetEffort) effort = 'high';
          send({ id: frame.id, result: { configOptions: configs() } });
        } else if (frame.method === 'session/prompt') prompt(frame, send);
        else options.reply?.(frame, send);
      })(); });
    }
  });
  const launch = vi.fn(() => child) as unknown as RpcLaunch;
  return { child, requests, send, launch, get server() {
    return (requests.find(frame => frame.method === 'session/new' || frame.method === 'session/load')!.params!.mcpServers as Array<{ url: string; headers: Array<{ name: string; value: string }> }>)[0];
  } };
}
const done = (frame: TraeFrame, send: Send) => {
  send({ method: 'session/update', params: { sessionId: 'trae:native', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '完成' } } } });
  send({ id: frame.id, result: { stopReason: 'end_turn', usage: { inputTokens: 2, outputTokens: 1 } } });
};
const input = (): NativeCanvasTurnInput => ({ agent: 'trae', projectRoot: temporary(), projectId: 'isolated', canvasId: 'canvas', threadId: 'chat',
  message: '整理画布', model: 'trae-fixture', reasoningEffort: 'low', skills: [], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(async () => false) });
const deps = (fake: ReturnType<typeof fixture>, overrides = {}) => ({ resolveEntry: () => ({ hostExe: 'fixture' }), launch: fake.launch,
  readMetadata: async () => ({ configArgs: ['-c', 'mcp_servers."global".enabled=false'], defaultModel: 'trae-fixture', models: [
    { model: 'trae-fixture', displayName: 'TRAE fixture', isDefault: true, supportedReasoningEfforts: ['low', 'medium', 'high'].map(reasoningEffort => ({ reasoningEffort })), defaultReasoningEffort: 'high' },
    { model: 'trae-second', displayName: 'TRAE second', supportedReasoningEfforts: ['low', 'high'].map(reasoningEffort => ({ reasoningEffort })), defaultReasoningEffort: 'low' },
  ] }),
  timeoutMs: 2000, createMcpClient: () => ({ listTools: async () => tools, callTool: vi.fn(async () => ({ content: [{ type: 'text', text: 'actual receipt' }] })) }), ...overrides });

describe('Trae via official TRAE ACP canvas', () => {
  it('does not open a turn if cancelled during client discovery', async () => {
    const fake = fixture(done), controller = new AbortController(), beginTurn = vi.fn(() => vi.fn());
    await expect(runTraeCanvasTurn({ ...input(), signal: controller.signal }, deps(fake, {
      beginTurn, resolveEntry: () => { controller.abort(); return { hostExe: 'fixture' }; },
    }))).rejects.toThrow();
    expect(beginTurn).not.toHaveBeenCalled();
    expect(fake.launch).not.toHaveBeenCalled();
  });
  it('sends a supplement to the active native prompt and checks the injection outcome', async () => {
    let original: TraeFrame;
    let outcome = 'injected';
    const ready = vi.fn<NonNullable<NativeCanvasTurnInput['onSteerReady']>>();
    const fake = fixture(frame => { original = frame; }, { steering: true, reply: (frame, send) => {
      if (frame.method === '_session/steering') send({ id: frame.id, result: { outcome } });
    } });
    const run = runTraeCanvasTurn({ ...input(), onSteerReady: ready }, deps(fake));
    await vi.waitFor(() => expect(original).toBeDefined());
    expect(ready).not.toHaveBeenCalled();
    fake.send({ method: 'session/update', params: { sessionId: 'trae:native', update: { sessionUpdate: 'agent_thought_chunk' } } });
    await vi.waitFor(() => expect(ready).toHaveBeenCalledWith(expect.any(Function)));
    const steer = ready.mock.calls[0][0]!;
    await steer('one', '保留原台词');
    expect(fake.requests.find(frame => frame.method === '_session/steering')?.params).toEqual({
      sessionId: 'trae:native', prompt: [{ type: 'text', text: '保留原台词' }], _meta: { steering: { idleBehavior: 'promptRequired' } },
    });
    outcome = 'promptRequired';
    await expect(steer('two', '第二条')).rejects.toThrow('未确认');
    done(original!, fake.send);
    await run;
    expect(ready).toHaveBeenLastCalledWith(null);
    await expect(steer('stale', '第三条')).rejects.toThrow('本轮已结束');
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
    expect(fake.requests.filter(frame => frame.method === 'session/prompt')).toHaveLength(1);
  });
  it('enables continuation on the first response from a CLI without steering', async () => {
    let original: TraeFrame;
    const submitted = vi.fn(), ready = vi.fn();
    const fake = fixture(frame => { original = frame; });
    const run = runTraeCanvasTurn({ ...input(), onPromptSubmitted: submitted, onSteerReady: ready }, deps(fake));
    await vi.waitFor(() => expect(original).toBeDefined());
    expect(submitted).not.toHaveBeenCalled();
    done(original!, fake.send);
    await run;
    expect(submitted).toHaveBeenCalledOnce();
    expect(ready).not.toHaveBeenCalledWith(expect.any(Function));
  });
  it.each(['preview', 'breakdown'])('rejects %s ending at a tool call without a later answer', async mode => {
    const data = { ...input(), threadId: 'drama-draft-aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa' };
    if (mode === 'breakdown') bindFixtureBreakdownTurn(data);
    const fake = fixture((frame, send) => {
      const update = (body: Record<string, unknown>) => send({ method: 'session/update', params: { sessionId: 'trae:native', update: body } });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '我先去读取。' } });
      update({ sessionUpdate: 'tool_call', toolCallId: 'read', title: 'Read' });
      send({ id: frame.id, result: { stopReason: 'end_turn' } });
    });
    await expect(runTraeCanvasTurn(data, deps(fake))).rejects.toThrow('未返回回复正文');
  });
  it('filters the scoped model catalog locally while retaining the original host call arguments', async () => {
    const hostCall = vi.fn(async () => ({ content: [{ type: 'text', text: JSON.stringify({ models: [
      { modelKey: 'fixture-image', label: 'Fixture image', vendor: 'v', vendorName: 'V', kind: 'image' },
      { modelKey: 'fixture-video', label: 'Fixture video', vendor: 'v', vendorName: 'V', kind: 'video' },
    ] }) }] }));
    const fake = fixture((frame, send) => { void (async () => {
      const server = fake.server;
      const result = await fetch(server.url, { method: 'POST', headers: Object.fromEntries(server.headers.map(header => [header.name, header.value])),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: canvasRun('oxlyc_list_models', { kind: 'image', limit: 1 }) }) }).then(response => response.json());
      expect(JSON.parse(result.result.content[0].text)).toMatchObject({ total: 1, offset: 0, nextOffset: null, models: [{ modelKey: 'fixture-image' }] });
      done(frame, send);
    })(); });
    await runTraeCanvasTurn(input(), deps(fake, { createMcpClient: () => ({ listTools: async () => [
      ...tools, { name: 'oxlyc_list_models', inputSchema: { type: 'object', properties: {} } },
    ], callTool: hostCall }) }));
    expect(hostCall).toHaveBeenCalledExactlyOnceWith('oxlyc_list_models', {});
  });
  it('supports native lazy MCP discovery after prompt without a setup deadlock', async () => {
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'actual read' }] }));
    const fake = fixture((frame, send) => { void (async () => {
      const server = fake.server, headers = Object.fromEntries(server.headers.map(header => [header.name, header.value]));
      const listed = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).then(response => response.json());
      expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['oxlyc_canvas_directory', 'oxlyc_canvas_run']);
      const result = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 2,
        method: 'tools/call', params: canvasRun('oxlyc_read_canvas') }) }).then(response => response.json());
      expect(result.result.content[0].text).toBe('actual read'); done(frame, send);
    })(); }, { deferDiscovery: true });
    expect((await runTraeCanvasTurn(input(), deps(fake, { createMcpClient: () => ({ listTools: async () => tools, callTool }) }))).text).toBe('完成');
    expect(callTool).toHaveBeenCalledOnce();
  });
  it('executes MCP read/edit/read, applies exact config and preserves native identity on cold resume', async () => {
    const data = input(), calls: string[] = [];
    const fake = fixture((frame, send) => { void (async () => {
      const server = fake.server, headers = Object.fromEntries(server.headers.map(header => [header.name, header.value]));
      for (const name of ['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']) {
        const result = await fetch(server.url, { method: 'POST', headers,
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: canvasRun(name) }) }).then(response => response.json());
        expect(result).toMatchObject({ result: { content: [{ text: name }] } });
      }
      done(frame, send);
    })(); });
    const result = await runTraeCanvasTurn(data, deps(fake, { createMcpClient: () => ({ listTools: async () => tools,
      callTool: async (name: string) => { calls.push(name); return { content: [{ type: 'text', text: name }] }; } }) }));
    expect(calls).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']);
    expect(result).toEqual({ text: '完成', usage: { promptTokens: 2, completionTokens: 1, totalTokens: 3 } });
    expect(fake.requests.findIndex(frame => frame.params?.configId === 'effort')).toBeLessThan(fake.requests.findIndex(frame => frame.method === 'session/prompt'));
    const second = fixture(done); await runTraeCanvasTurn({ ...data, reasoningEffort: 'high', model: 'trae-second' }, deps(second));
    expect(second.requests.some(frame => frame.method === 'session/load')).toBe(true);
    expect(nativeCanvasSessionStore(data).read()).toMatchObject({ agent: 'trae', nativeThreadId: 'trae:native' });
    expect(vi.mocked(data.onEvent).mock.calls.some(([event]) => event.type === 'content-delta' && event.delta.includes('OLD'))).toBe(false);
    expect(vi.mocked(fake.launch).mock.calls[0][1]).toContain('mcp_servers."global".enabled=false');
    expect(vi.mocked(fake.launch).mock.calls[0][1]).not.toContain('--dangerously-skip-permissions');
  });
  it('makes writing references available through this turn without suggesting native commands', async () => {
    const data = input();
    data.threadId = 'drama-draft-' + crypto.randomUUID();
    bindFixtureWritingSkill(data);
    const fake = fixture(() => undefined);
    const pending = runTraeCanvasTurn(data, deps(fake));
    try {
      await vi.waitFor(() => expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(true));
      const sent = JSON.stringify(fake.requests.find(frame => frame.method === 'session/prompt')!.params);
      expect(sent).toContain(entryMarker);
      expect(sent).toContain('oxlyc_read_draft_skill');
      expect(sent).toContain('oxlyc://canvas/selected-skill/');
      expect(sent).not.toMatch(/file:\/\/|Native command permissions/);
      const headers = Object.fromEntries(fake.server.headers.map(h => [h.name, h.value]));
      expect(await readFixtureMcpResource(fake.server.url, headers, 'references/rule.md')).toBe(referenceMarker);
      expect(data.onApproval).not.toHaveBeenCalled();
    } finally {
      const frame = fake.requests.find(frame => frame.method === 'session/prompt');
      if (frame) done(frame, fake.send);
      await pending;
      vi.unstubAllEnvs();
    }
  });
  it('omits native file-delivery directions during read-only feedback', async () => {
    const fake = fixture(done);
    await runTraeCanvasTurn({ ...input(), assetFeedback: 'inspect' }, deps(fake));
    const sent = JSON.stringify(fake.requests.find(frame => frame.method === 'session/prompt')!.params);
    expect(sent).toContain('oxlyc_canvas_directory');
    expect(sent).not.toMatch(/Use the isolated|Native command permissions/);
  });
  it('provides only the current selected Skill and preserves referenced files', async () => {
    const data = input(), directory = path.join(data.projectRoot, 'selected'); fs.mkdirSync(directory); fs.mkdirSync(path.join(directory, 'references'));
    fs.writeFileSync(path.join(directory, 'SKILL.md'), '---\nname: selected\ndescription: fixture\n---\nRead references/check.md');
    fs.writeFileSync(path.join(directory, 'references/check.md'), 'reference sentinel');
    data.skills = [{ id: 'selected', name: 'selected', path: path.join(directory, 'SKILL.md') }];
    const first = fixture(done); await runTraeCanvasTurn(data, deps(first));
    const body = first.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt;
    expect(JSON.stringify(body)).toContain('Read references/check.md'); expect(JSON.stringify(body)).not.toContain('Bearer');
    expect(vi.mocked(data.onEvent)).toHaveBeenCalledWith({ type: 'skill-loaded', skillId: 'selected' });
    const second = fixture(done); await runTraeCanvasTurn({ ...data, skills: [] }, deps(second));
    const later = JSON.stringify(second.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt);
    expect(later).toContain('Current selected Skills: (none)'); expect(later).not.toContain('Read references/check.md');
  });
  it('does not submit when the model is not an advertised Trae or the effort echo differs', async () => {
    const first = fixture(done); await expect(runTraeCanvasTurn({ ...input(), model: 'claude-fixture' }, deps(first))).rejects.toThrow('TRAE');
    expect(first.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    const second = fixture(done, { rejectEffort: true }); await expect(runTraeCanvasTurn(input(), deps(second))).rejects.toThrow('未确认推理强度');
    expect(second.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    const third = fixture(done, { resetEffort: true }); await expect(runTraeCanvasTurn(input(), deps(third))).rejects.toThrow('与选择不一致');
    expect(third.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    await expect(runTraeCanvasTurn({ ...input(), contextWindow: 128000 }, deps(third))).rejects.toThrow('上下文窗口');
  });
  it('denies native permission once and never grants persistent permission', async () => {
    const data = input(); let promptFrame: TraeFrame;
    const fake = fixture((frame, send) => { promptFrame = frame; send({ id: 'permit', method: 'session/request_permission', params: {
      sessionId: 'trae:native', toolCall: { kind: 'execute', title: 'Run fixture command' }, options: [
        { optionId: 'always', kind: 'allow_always' }, { optionId: 'once', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' } ] } });
    }, { reply: (frame, send) => { if (frame.id === 'permit') { expect(frame.result).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } }); done(promptFrame, send); } } });
    await runTraeCanvasTurn(data, deps(fake)); expect(data.onApproval).not.toHaveBeenCalled();
  });
  it('revokes the canvas lease and HTTP endpoint immediately while native permission is pending', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal;
    let resolveApproval!: (approved: boolean) => void;
    data.nativePermissionMode = 'interactive';
    data.onApproval = vi.fn(() => new Promise<boolean>(resolve => { resolveApproval = resolve; }));
    const fake = fixture((_frame, send) => send({ id: 80, method: 'session/request_permission', params: { sessionId: 'trae:native',
      toolCall: { kind: 'edit', title: 'Write local file' }, options: [{ optionId: 'once', kind: 'allow_once' }] } }));
    const run = runTraeCanvasTurn(data, deps(fake)); const rejection = expect(run).rejects.toThrow('已停止');
    await vi.waitFor(() => expect(data.onApproval).toHaveBeenCalled()); controller.abort();
    expect(() => assertCanvasAssistantTurn(data)).toThrow();
    resolveApproval(true); await rejection;
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(true);
    expect(fake.requests.some(frame => frame.id === 80 && !frame.method)).toBe(false);
    await expect(fetch(fake.server.url, { method: 'POST' })).rejects.toThrow();
  });
  it('resets a resumed explicit model to the current native default for auto', async () => {
    const data = input(), first = fixture(done);
    await runTraeCanvasTurn({ ...data, model: 'trae-second', reasoningEffort: 'high' }, deps(first));
    const second = fixture(done);
    await runTraeCanvasTurn({ ...data, model: 'auto', reasoningEffort: undefined }, deps(second));
    expect(second.requests).toContainEqual(expect.objectContaining({ method: 'session/set_config_option',
      params: { sessionId: 'trae:native', configId: 'model', value: 'trae-fixture' } }));
    expect(second.requests).toContainEqual(expect.objectContaining({ method: 'session/set_config_option',
      params: { sessionId: 'trae:native', configId: 'effort', value: 'high' } }));
    expect(second.requests.some(frame => frame.method === 'session/load')).toBe(true);
  });
  it('rejects a different resumed session ID without changing the original mapping', async () => {
    const data = input(), first = fixture(done); await runTraeCanvasTurn(data, deps(first));
    const before = nativeCanvasSessionStore(data).read(), second = fixture(done, { sessionId: 'another:session' });
    await expect(runTraeCanvasTurn(data, deps(second))).rejects.toThrow('不同的恢复会话');
    expect(second.requests.some(frame => frame.method === 'session/prompt' || frame.method === 'session/set_config_option')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()).toEqual(before);
  });
  it('does not launch ACP or write a mapping after cancellation during metadata setup', async () => {
    const data = input(), controller = new AbortController(), fake = fixture(done);
    let finish!: (value: Awaited<ReturnType<NonNullable<ReturnType<typeof deps>['readMetadata']>>>) => void;
    const pending = new Promise<Awaited<ReturnType<ReturnType<typeof deps>['readMetadata']>>>(resolve => { finish = resolve; });
    const run = runTraeCanvasTurn({ ...data, signal: controller.signal }, deps(fake, { readMetadata: () => pending }));
    const rejected = expect(run).rejects.toThrow('已停止'); controller.abort();
    expect(() => assertCanvasAssistantTurn(data)).toThrow();
    finish(await deps(fake).readMetadata()); await rejected;
    expect(fake.launch).not.toHaveBeenCalled(); expect(nativeCanvasSessionStore(data).read()).toBeNull();
  });
  it('only cancels a silent session when the user stops it and preserves the resumable mapping', async () => {
    const data = input(), fake = fixture(() => undefined), control = new AbortController();
    data.signal = control.signal;
    const pending = runTraeCanvasTurn(data, deps(fake, { timeoutMs: 250 }));
    await vi.waitFor(() => expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 TRAE') }));
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
    const stopped = expect(pending).rejects.toThrow('已停止');
    control.abort(); await stopped;
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(true);
    expect(fake.child.kill).toHaveBeenCalledOnce(); expect(() => assertCanvasAssistantTurn(data)).toThrow();
    expect(nativeCanvasSessionStore(data).read()?.nativeThreadId).toBe('trae:native');
  });
});
