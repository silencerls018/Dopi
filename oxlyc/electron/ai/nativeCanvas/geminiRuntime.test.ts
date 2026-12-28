import { canvasRun } from './fixtures/canvasDirectoryCall';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import { runGeminiCanvasTurn } from './geminiRuntime';
import { bindFixtureBreakdownTurn, bindFixtureWritingSkill, entryMarker, readFixtureMcpResource, referenceMarker } from './fixtures/boundWriting';
import { createGeminiCanvasModelInventory } from './geminiModelInventory';
import type { GeminiFrame } from './geminiAcp';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore } from './sessionStore';
import { assertCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope';

const roots: string[] = [];
const temporary = () => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-gemini-unit-')); roots.push(root); return root; };
beforeEach(() => vi.stubEnv('OXLYC_SETTINGS_DIR', temporary()));
afterEach(() => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const tools = [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object' } }, { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }];
type Send = (frame: GeminiFrame) => void;
function fixture(prompt: (frame: GeminiFrame, send: Send) => void, options: { rejectEffort?: boolean; rejectModel?: string; modelAuthError?: boolean; emptyConfig?: string; driftAfterMode?: boolean;
  deferDiscovery?: boolean; systemAppend?: boolean; history?: Map<string, string>; loadedSessionId?: string; agy?: boolean; disabledSteering?: boolean;
  reply?: (frame: GeminiFrame, send: Send) => void } = {}) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => { child.emit('close', 0); return true; }) }) as unknown as RpcChild;
  const requests: GeminiFrame[] = [], send: Send = frame => { child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n'); };
  let buffer = '', model = 'gemini-fixture', effort = 'high', mode = 'default';
  const configs = () => [
    { id: 'model', currentValue: model, options: [{ value: 'gemini-fixture', name: 'Gemini fixture' }, { value: 'gemini-second', name: 'Gemini second' }, { value: 'claude-fixture' }] },
    ...(model === 'claude-fixture' ? [] : [{ id: 'thought_level', currentValue: effort, options: (model === 'gemini-second' ? ['low', 'high'] : ['low', 'medium', 'high']).map(value => ({ value })) }]),
    { id: 'mode', currentValue: mode, options: [{ value: 'default' }] },
  ];
  child.stdin.on('data', chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const frame = JSON.parse(buffer.slice(0, end)) as GeminiFrame; buffer = buffer.slice(end + 1); requests.push(frame);
      queueMicrotask(() => { void (async () => {
        if (frame.method === 'initialize') send({ id: frame.id, result: { protocolVersion: 1,
          ...(options.agy && { agentInfo: { name: 'Antigravity ACP Server', version: '1.6.4' } }), agentCapabilities: {
          loadSession: true, promptCapabilities: { embeddedContext: true }, mcpCapabilities: { http: true },
          ...(options.history && { sessionCapabilities: { list: {}, resume: {}, close: {} } }),
          ...((options.systemAppend || options.agy) && { _meta: { antigravity: { systemPrompt: { append: true },
            ...(options.disabledSteering && { steering: { supported: false } }) } } }) } } });
        else if (frame.method === 'session/list') send({ id: frame.id, result: {
          sessions: [...options.history!].map(([sessionId, cwd]) => ({ sessionId, cwd })),
        } });
        else if (frame.method === 'session/close') send({ id: frame.id, result: {} });
        else if (frame.method === 'session/new' || frame.method === 'session/load' || frame.method === 'session/resume') {
          if (frame.method === 'session/new') { model = 'gemini-fixture'; effort = 'high'; mode = 'default'; }
          const server = (frame.params?.mcpServers as Array<{ url: string; headers: Array<{ name: string; value: string }> }>)[0];
          if (server && !options.deferDiscovery) await fetch(server.url, { method: 'POST', headers: Object.fromEntries(server.headers.map(header => [header.name, header.value])),
            body: JSON.stringify({ jsonrpc: '2.0', id: 'discover', method: 'tools/list' }) });
          if (frame.method === 'session/load') send({ method: 'session/update', params: { sessionId: 'gemini:native', update: {
            sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OLD HISTORY' } } } });
          const sessionId = String(options.loadedSessionId || frame.params?.sessionId || (options.history ? 'probe-' + options.history.size : 'gemini:native'));
          if (options.history && frame.method === 'session/new') options.history.set(sessionId, String(frame.params?.cwd));
          send({ id: frame.id, result: { sessionId, configOptions: configs() } });
        } else if (frame.method === 'session/set_config_option') {
          if (options.modelAuthError) { send({ id: frame.id, error: { message: 'Authentication required' } }); return; }
          if (options.emptyConfig === frame.params?.configId) { send({ id: frame.id, result: {} }); return; }
          if (frame.params?.configId === 'model' && options.rejectModel === frame.params.value) { send({ id: frame.id, error: { message: 'Current account cannot select this model' } }); return; }
          if (frame.params?.configId === 'model') model = String(frame.params.value);
          if (frame.params?.configId === 'thought_level' && !options.rejectEffort) effort = String(frame.params.value);
          if (frame.params?.configId === 'mode') mode = String(frame.params.value);
          if (frame.params?.configId === 'mode' && options.driftAfterMode) model = 'gemini-second';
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
const done = (frame: GeminiFrame, send: Send) => {
  send({ method: 'session/update', params: { sessionId: 'gemini:native', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '完成' } } } });
  send({ id: frame.id, result: { stopReason: 'end_turn', usage: { inputTokens: 2, outputTokens: 1 } } });
};
const input = (): NativeCanvasTurnInput => ({ agent: 'gemini', projectRoot: temporary(), projectId: 'isolated', canvasId: 'canvas', threadId: 'chat',
  message: '整理画布', model: 'gemini-fixture', reasoningEffort: 'low', skills: [], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(async () => false) });
const deps = (fake: ReturnType<typeof fixture>, overrides = {}) => ({ resolveEntry: () => ({ hostExe: 'fixture', installDir: '' }), launch: fake.launch,
  timeoutMs: 2000, createMcpClient: () => ({ listTools: async () => tools, callTool: vi.fn(async () => ({ content: [{ type: 'text', text: 'actual receipt' }] })) }), ...overrides });

describe('Gemini via official Antigravity ACP canvas', () => {
  it('rejects old context overrides before launching a client without context selection', async () => {
    const fake = fixture(done);
    await expect(runGeminiCanvasTurn({ ...input(), contextWindow: 128000 }, deps(fake))).rejects.toThrow('上下文窗口');
    expect(fake.launch).not.toHaveBeenCalled();
  });
  it('rejects a mismatched load before sending a prompt or replacing the original mapping', async () => {
    const data = input(), store = nativeCanvasSessionStore(data);
    store.write('gemini:native', 'before');
    const original = store.read(), fake = fixture(done, { loadedSessionId: 'foreign' });
    await expect(runGeminiCanvasTurn(data, deps(fake))).rejects.toThrow('不同会话');
    expect(fake.requests.some(frame => frame.method === 'session/new' || frame.method === 'session/prompt')).toBe(false);
    expect(store.read()).toEqual(original);
  });
  it.each([['drama-draft-aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', 'AB'], ['breakdown', 'AB'], ['chat', '读取规则。AB']])(
    'selects the appropriate ACP assistant message (%s)', async (threadId, expected) => {
      const data = { ...input(), threadId };
      if (threadId === 'breakdown') bindFixtureBreakdownTurn(data);
      const fake = fixture((frame, send) => {
        const update = (body: Record<string, unknown>) => send({ method: 'session/update', params: { sessionId: 'gemini:native', update: body } });
        const chunk = (messageId: string, text: string) => update({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text } });
        chunk('intro', '读取规则。');
        chunk('final', 'A');
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'read', status: 'completed' });
        chunk('final', 'B');
        send({ id: frame.id, result: { stopReason: 'end_turn' } });
      });
      await expect(runGeminiCanvasTurn(data, deps(fake))).resolves.toMatchObject({ text: expected });
    });
  it('accepts a late native reply after showing the wait notice', async () => {
    const data = input(), fake = fixture(() => undefined);
    const pending = runGeminiCanvasTurn(data, deps(fake, { timeoutMs: 250 }));
    await vi.waitFor(() => expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 Gemini（Antigravity）') }));
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
    done(fake.requests.find(frame => frame.method === 'session/prompt')!, fake.send);
    await expect(pending).resolves.toMatchObject({ text: '完成' });
  });
  it('keeps ACP alive after the first prompt ends and acknowledges a follow-up only on native receipt', async () => {
    const prompts: GeminiFrame[] = [], ready = vi.fn(), submitted = vi.fn();
    const fake = fixture((frame, send) => {
      prompts.push(frame);
      if (prompts.length === 2) send({ id: prompts[0].id, result: { stopReason: 'end_turn' } });
    }, { agy: true });
    let finished = false;
    const run = runGeminiCanvasTurn({ ...input(), onSteerReady: ready, onPromptSubmitted: submitted }, deps(fake)).then(result => { finished = true; return result; });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    expect(ready).not.toHaveBeenCalled();
    fake.send({ method: 'session/update', params: { sessionId: 'gemini:native', update: { sessionUpdate: 'agent_thought_chunk' } } });
    expect(ready.mock.invocationCallOrder[0]).toBeLessThan(submitted.mock.invocationCallOrder[0]);
    const steer = ready.mock.calls.find(([handler]) => typeof handler === 'function')![0];
    let accepted = false;
    const followup = steer('follow-1', '补充原文').then(() => { accepted = true; });
    await vi.waitFor(() => expect(prompts).toHaveLength(2));
    expect(finished).toBe(false); expect(accepted).toBe(false);
    await vi.waitFor(() => expect(ready).toHaveBeenLastCalledWith(null));
    await expect(steer('late', '过期')).rejects.toThrow('本轮已结束');
    fake.send({ method: 'session/update', params: { sessionId: 'gemini:native', update: {
      sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '补充原文' } } } });
    await followup; expect(accepted).toBe(true); expect(finished).toBe(false);
    done(prompts[1], fake.send);
    expect((await run).text).toBe('完成');
    expect(fake.requests.filter(frame => frame.method === 'session/new')).toHaveLength(1);
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
  });
  it.each([{}, { agy: true, disabledSteering: true }])('never assumes a generic or disabled ACP server supports concurrent prompts (%j)', async options => {
    const fake = fixture(done, options), submitted = vi.fn(), ready = vi.fn();
    await runGeminiCanvasTurn({ ...input(), onSteerReady: ready, onPromptSubmitted: submitted }, deps(fake));
    expect(ready).not.toHaveBeenCalledWith(expect.any(Function));
    expect(submitted).toHaveBeenCalledOnce();
  });
  it('does not mistake the first prompt echo for a repeated supplement or cancel the original after rejection', async () => {
    const prompts: GeminiFrame[] = [], ready = vi.fn(), data = input();
    const fake = fixture((frame, send) => {
      prompts.push(frame);
      send({ method: 'session/update', params: { sessionId: 'gemini:native', update: {
        sessionUpdate: 'user_message_chunk', content: { type: 'text', text: data.message } } } });
      if (prompts.length === 2) send({ id: frame.id, error: { code: -32602, message: 'Prompt rejected' } });
    }, { agy: true });
    const run = runGeminiCanvasTurn({ ...data, onSteerReady: ready }, deps(fake));
    await vi.waitFor(() => expect(ready).toHaveBeenCalledWith(expect.any(Function)));
    await expect(ready.mock.calls[0][0]('second', data.message)).rejects.toThrow();
    done(prompts[0], fake.send);
    await expect(run).resolves.toMatchObject({ text: '完成' });
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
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
    await runGeminiCanvasTurn(input(), deps(fake, { createMcpClient: () => ({ listTools: async () => [
      ...tools, { name: 'oxlyc_list_models', inputSchema: { type: 'object', properties: {} } },
    ], callTool: hostCall }) }));
    expect(hostCall).toHaveBeenCalledExactlyOnceWith('oxlyc_list_models', {});
  });
  it('waits for actual MCP discovery before submitting the prompt', async () => {
    const fake = fixture(done, { deferDiscovery: true });
    const run = runGeminiCanvasTurn(input(), deps(fake));
    await vi.waitFor(() => expect(fake.requests.some(frame => frame.method === 'session/new')).toBe(true));
    expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    const server = fake.server;
    await fetch(server.url, { method: 'POST', headers: Object.fromEntries(server.headers.map(header => [header.name, header.value])),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    expect((await run).text).toBe('完成');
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
    const result = await runGeminiCanvasTurn(data, deps(fake, { createMcpClient: () => ({ listTools: async () => tools,
      callTool: async (name: string) => { calls.push(name); return { content: [{ type: 'text', text: name }] }; } }) }));
    expect(calls).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']);
    expect(result).toEqual({ text: '完成', usage: { promptTokens: 2, completionTokens: 1, totalTokens: 3 } });
    expect(fake.requests.findIndex(frame => frame.params?.configId === 'thought_level')).toBeLessThan(fake.requests.findIndex(frame => frame.method === 'session/prompt'));
    const second = fixture(done); await runGeminiCanvasTurn({ ...data, reasoningEffort: 'high', model: 'gemini-second' }, deps(second));
    expect(second.requests.some(frame => frame.method === 'session/load')).toBe(true);
    expect(nativeCanvasSessionStore(data).read()).toMatchObject({ agent: 'gemini', nativeThreadId: 'gemini:native' });
    expect(vi.mocked(data.onEvent).mock.calls.some(([event]) => event.type === 'content-delta' && event.delta.includes('OLD'))).toBe(false);
    expect(vi.mocked(fake.launch).mock.calls[0][1]).toContain('--include-default-customizations=false');
    expect(vi.mocked(fake.launch).mock.calls[0][1]).not.toContain('--dangerously-skip-permissions');
  });
  it('makes writing references available through this turn without suggesting native commands', async () => {
    const data = input();
    data.threadId = 'drama-draft-' + crypto.randomUUID();
    bindFixtureWritingSkill(data);
    const fake = fixture(() => undefined);
    const pending = runGeminiCanvasTurn(data, deps(fake));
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
    await runGeminiCanvasTurn({ ...input(), assetFeedback: 'inspect' }, deps(fake));
    const sent = JSON.stringify(fake.requests.find(frame => frame.method === 'session/prompt')!.params);
    expect(sent).toContain('oxlyc_canvas_directory');
    expect(sent).not.toMatch(/Use the isolated|Native command permissions/);
  });
  it('provides only the current selected Skill and preserves referenced files', async () => {
    const data = input(), directory = path.join(data.projectRoot, 'selected'); fs.mkdirSync(directory); fs.mkdirSync(path.join(directory, 'references'));
    fs.writeFileSync(path.join(directory, 'SKILL.md'), '---\nname: selected\ndescription: fixture\n---\nRead references/check.md');
    fs.writeFileSync(path.join(directory, 'references/check.md'), 'reference sentinel');
    data.skills = [{ id: 'selected', name: 'selected', path: path.join(directory, 'SKILL.md') }];
    const first = fixture(done); await runGeminiCanvasTurn(data, deps(first));
    const body = first.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt;
    expect(JSON.stringify(body)).toContain('Read references/check.md'); expect(JSON.stringify(body)).not.toContain('Bearer');
    expect(vi.mocked(data.onEvent)).toHaveBeenCalledWith({ type: 'skill-loaded', skillId: 'selected' });
    const second = fixture(done); await runGeminiCanvasTurn({ ...data, skills: [] }, deps(second));
    const later = JSON.stringify(second.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt);
    expect(later).toContain('Current selected Skills: (none)'); expect(later).not.toContain('Read references/check.md');
  });
  it('accepts an advertised non-Gemini model with no invented effort', async () => {
    const fake = fixture(done);
    await runGeminiCanvasTurn({ ...input(), model: 'claude-fixture', reasoningEffort: undefined }, deps(fake));
    expect(fake.requests.some(frame => frame.params?.configId === 'thought_level')).toBe(false);
    expect(fake.requests.find(frame => frame.params?.configId === 'model')?.params?.value).toBe('claude-fixture');
    expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(true);
  });
  it('does not submit when the model is unadvertised or the effort echo differs', async () => {
    const first = fixture(done); await expect(runGeminiCanvasTurn({ ...input(), model: 'unadvertised' }, deps(first))).rejects.toThrow('实际提供的模型');
    expect(first.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
    const second = fixture(done, { rejectEffort: true }); await expect(runGeminiCanvasTurn(input(), deps(second))).rejects.toThrow('未确认推理强度');
    expect(second.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
  });
  it('does not inherit Gemini effort options after switching to a model without them', async () => {
    const fake = fixture(done);
    await expect(runGeminiCanvasTurn({ ...input(), model: 'claude-fixture' }, deps(fake))).rejects.toThrow('不支持所选推理强度');
    expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
  });
  it.each(['model', 'thought_level', 'mode'])('requires a fresh %s confirmation even when the old snapshot matches', async emptyConfig => {
    const fake = fixture(done, { emptyConfig });
    await expect(runGeminiCanvasTurn({ ...input(), reasoningEffort: 'high' }, deps(fake))).rejects.toThrow('未确认');
    expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
  });
  it('checks the final configuration after later settings change the selected model', async () => {
    const fake = fixture(done, { driftAfterMode: true });
    await expect(runGeminiCanvasTurn(input(), deps(fake))).rejects.toThrow('与选择不一致');
    expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
  });
  it('denies native permission once and never grants persistent permission', async () => {
    const data = input(); let promptFrame: GeminiFrame;
    const fake = fixture((frame, send) => { promptFrame = frame; send({ id: 'permit', method: 'session/request_permission', params: {
      sessionId: 'gemini:native', toolCall: { kind: 'execute', title: 'Run fixture command' }, options: [
        { optionId: 'always', kind: 'allow_always' }, { optionId: 'once', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' } ] } });
    }, { reply: (frame, send) => { if (frame.id === 'permit') { expect(frame.result).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } }); done(promptFrame, send); } } });
    await runGeminiCanvasTurn(data, deps(fake)); expect(data.onApproval).not.toHaveBeenCalled();
  });
  it('revokes the canvas lease and HTTP endpoint immediately while native permission is pending', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal;
    let resolveApproval!: (approved: boolean) => void;
    data.nativePermissionMode = 'interactive';
    data.onApproval = vi.fn(() => new Promise<boolean>(resolve => { resolveApproval = resolve; }));
    const fake = fixture((_frame, send) => send({ id: 80, method: 'session/request_permission', params: { sessionId: 'gemini:native',
      toolCall: { kind: 'edit', title: 'Write local file' }, options: [{ optionId: 'once', kind: 'allow_once' }] } }));
    const run = runGeminiCanvasTurn(data, deps(fake)); const rejection = expect(run).rejects.toThrow('已停止');
    await vi.waitFor(() => expect(data.onApproval).toHaveBeenCalled()); controller.abort();
    expect(() => assertCanvasAssistantTurn(data)).toThrow();
    resolveApproval(true); await rejection;
    expect(fake.requests.some(frame => frame.method === 'session/cancel')).toBe(true);
    expect(fake.requests.some(frame => frame.id === 80 && !frame.method)).toBe(false);
    await expect(fetch(fake.server.url, { method: 'POST' })).rejects.toThrow();
  });
});

it('uses advertised Gemini system instructions on both new and restored sessions', async () => {
  const data = input();
  for (const [method, marker] of [['session/new', 'first-reference'], ['session/load', 'next-reference']]) {
    const fake = fixture(done, { systemAppend: true });
    await runGeminiCanvasTurn({ ...data, hostContext: marker }, deps(fake));
    expect(fake.requests.find(frame => frame.method === method)?.params?._meta).toMatchObject({
      antigravity: { systemPrompt: { append: expect.stringContaining(marker) } },
    });
    expect(fake.requests.find(frame => frame.method === 'session/prompt')?.params?.prompt).toEqual([{ type: 'text', text: data.message }]);
  }
});

it('uses all live ACP model/config choices and model-specific effort snapshots without generating', async () => {
  vi.stubEnv('AGY_CLI_DISABLE_AUTO_UPDATE', 'false');
  const fake = fixture(() => { throw new Error('metadata must not generate'); });
  const models = createGeminiCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture', installDir: '' }), launch: fake.launch, networkKey: () => 'route', timeoutMs: 2000 });
  const result = await models(false);
  expect(fake.launch).toHaveBeenCalledWith('fixture', expect.arrayContaining(['acp']), expect.objectContaining({
    env: expect.objectContaining({ AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }),
  }));
  expect(process.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('false');
  expect(result.models).toEqual([
    { id: 'gemini-fixture', name: 'Gemini fixture', isDefault: true, reasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'high' },
    { id: 'gemini-second', name: 'Gemini second', isDefault: false, reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'high' },
    { id: 'claude-fixture', name: 'claude-fixture', isDefault: false },
  ]);
  expect(await models(false)).toEqual(result); expect(fake.launch).toHaveBeenCalledOnce();
  expect(fake.requests.some(frame => frame.method === 'session/prompt')).toBe(false);
});

it('keeps a rejected model visible without removing working models or borrowing effort settings', async () => {
  const fake = fixture(done, { rejectModel: 'gemini-second' });
  const models = createGeminiCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture', installDir: '' }), launch: fake.launch, timeoutMs: 2000 });
  const result = await models(true);
  expect(result.loggedIn).toBe(true);
  expect(result.models).toHaveLength(3);
  expect(result.models[1]).toMatchObject({ id: 'gemini-second', unavailableReason: expect.stringContaining('cannot select') });
  expect(result.models[1]).not.toHaveProperty('reasoningEfforts');
  expect(result.models[2]).toEqual({ id: 'claude-fixture', name: 'claude-fixture', isDefault: false });
});

it('does not cache a catalog as signed in if every Antigravity model requires authentication', async () => {
  const first = fixture(done, { modelAuthError: true }), next = fixture(done);
  const launch = vi.fn().mockImplementationOnce(first.launch).mockImplementationOnce(next.launch) as unknown as RpcLaunch;
  const models = createGeminiCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture', installDir: '' }), launch, timeoutMs: 2000 });
  expect(await models(false)).toMatchObject({ loggedIn: false, models: [], message: expect.stringMatching(/agy/) });
  expect((await models(false)).models).toHaveLength(3);
});

it('shows the sign-in action when the Antigravity catalog requires authentication, then recovers', async () => {
  const first = fixture(done), next = fixture(done);
  const launch = vi.fn().mockImplementationOnce(first.launch).mockImplementationOnce(next.launch) as unknown as RpcLaunch;
  const models = createGeminiCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture', installDir: '' }), launch, timeoutMs: 2000 });
  const read = models(false);
  first.send({ id: 1, error: { code: -32000, message: 'Authentication required' } });
  expect(await read).toMatchObject({ installed: true, loggedIn: false, models: [], message: expect.stringMatching(/agy/) });
  expect((await models(false)).models).toHaveLength(3);
});

it('force refresh queries a new native session instead of retaining a cached capability failure', async () => {
  const first = fixture(done, { rejectModel: 'gemini-second' }), second = fixture(done);
  const launch = vi.fn().mockImplementationOnce(first.launch).mockImplementationOnce(second.launch) as unknown as RpcLaunch;
  const models = createGeminiCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture', installDir: '' }), launch, timeoutMs: 2000 });
  expect((await models(false)).models[1].unavailableReason).toBeTruthy();
  expect((await models(false)).models[1].unavailableReason).toBeTruthy();
  expect((await models(true)).models[1].unavailableReason).toBeUndefined();
  expect(launch).toHaveBeenCalledTimes(2);
});

it('reuses only its own persisted model sessions across refreshes and application restarts', async () => {
  const history = new Map<string, string>();
  const refresh = async () => {
    const fake = fixture(() => { throw new Error('metadata must not generate'); }, { history });
    const models = createGeminiCanvasModelInventory({ resolveEntry: () => ({ hostExe: 'fixture', installDir: '' }), launch: fake.launch, timeoutMs: 2000 });
    const result = await models(true);
    expect(result.models).toHaveLength(3);
    return fake.requests;
  };
  const first = await refresh();
  expect(first.filter(frame => frame.method === 'session/new')).toHaveLength(3);
  const saved = [...history.keys()];
  history.set('user-chat', history.get(saved[0])!);
  const second = await refresh();
  expect(second.filter(frame => frame.method === 'session/resume').map(frame => frame.params?.sessionId)).toEqual(saved);
  expect(second.filter(frame => frame.method === 'session/close').map(frame => frame.params?.sessionId)).toEqual(saved);
  expect(second.some(frame => frame.method === 'session/new' || frame.method === 'session/prompt')).toBe(false);
  history.delete(saved[1]);
  const third = await refresh();
  expect(third.filter(frame => frame.method === 'session/new')).toHaveLength(1);
  expect(third.some(frame => frame.params?.sessionId === 'user-chat')).toBe(false);
});
