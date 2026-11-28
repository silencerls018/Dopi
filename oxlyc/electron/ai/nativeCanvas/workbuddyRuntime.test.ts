import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RpcChild, RpcLaunch } from '../codexAgent/rpcClient';
import type { NativeCanvasTurnInput } from './runtime';
import { runWorkBuddyCanvasTurn, nativeCanvasWorkBuddyArgs } from './workbuddyRuntime';
import { countWritingCharacters } from './workbuddyWritingTools';
import type { WorkBuddyFrame } from './workbuddyRpc';
import { nativeCanvasSessionStore } from './sessionStore';
import { assertCanvasAssistantTurn, beginCanvasAssistantTurn, scopedCanvasParams } from '../../capabilityCore/canvasAssistantScope';
import { stopNativeCanvasProcess } from './processStop';
import { bindFixtureBreakdownTurn, bindFixtureWritingTurn, entryMarker } from './fixtures/boundWriting';

vi.mock('../workbuddyAgent/service', () => ({ resolveConfiguredWorkBuddyEntry: () => null }));
vi.mock('./processStop', async importOriginal => {
  const original = await importOriginal<typeof import('./processStop')>();
  return { stopNativeCanvasProcess: vi.fn(original.stopNativeCanvasProcess) };
});
type Send = (frame: WorkBuddyFrame) => void;
function fixture(onPrompt: (frame: WorkBuddyFrame, send: Send, requests: WorkBuddyFrame[]) => void,
  onReply?: (frame: WorkBuddyFrame, send: Send) => void, beforeSession?: () => void,
  context?: { tiers: number[]; ignoreSet?: boolean }) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => { child.emit('close', 0); return true; }) }) as unknown as RpcChild;
  const requests: WorkBuddyFrame[] = [], send: Send = frame => { child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n'); };
  let buffer = '';
  child.stdin.on('data', chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const frame = JSON.parse(buffer.slice(0, end)) as WorkBuddyFrame; buffer = buffer.slice(end + 1); requests.push(frame);
      queueMicrotask(() => {
        if (frame.method === 'initialize') send({ id: frame.id, result: { protocolVersion: 1, agentCapabilities: {
          loadSession: true, mcpCapabilities: { http: true }, promptCapabilities: { embeddedContext: true } } } });
        else if (frame.method === 'session/new' || frame.method === 'session/load') {
          beforeSession?.();
          send({ id: frame.id, result: { ...(frame.method === 'session/new' ? { sessionId: 'native:workbuddy-1' } : {}), models: { currentModelId: 'default-model' },
            configOptions: [{ id: 'thought_level', currentValue: 'enabled', options: [{ value: 'low' }, { value: 'high' }, { value: 'enabled' }] },
              ...(context ? [{ id: 'context_window', currentValue: '300000', options: context.tiers.map(value => ({ value: String(value) })) }] : [])] } });
        } else if (frame.method === 'session/set_model') send({ id: frame.id, result: {} });
        else if (frame.method === 'session/set_config_option') send({ id: frame.id, result: { configOptions: [{ id: 'thought_level',
          currentValue: frame.params?.configId === 'thought_level' ? frame.params.value : 'enabled', options: [{ value: 'low' }, { value: 'high' }, { value: 'enabled' }] },
          { id: 'model', currentValue: frame.params?.configId === 'model' ? frame.params.value : 'chosen-model' },
          ...(context ? [{ id: 'context_window', currentValue: frame.params?.configId === 'context_window' && !context.ignoreSet ? frame.params.value : '300000',
            options: context.tiers.map(value => ({ value: String(value) })) }] : [])] } });
        else if (frame.method === 'session/prompt') onPrompt(frame, send, requests);
        else onReply?.(frame, send);
      });
    }
  });
  let mcpConfig: { url: string; headers: Record<string, string>; defer_loading: boolean; includeTools: string[] } | undefined;
  let launchArgs: string[] = [];
  return { child, requests, send, get mcpConfig() { return mcpConfig!; }, get args() { return launchArgs; }, launch: ((_bin: string, args: string[]) => {
    launchArgs = args;
    mcpConfig = JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.oxlyc_canvas;
    void fetch(mcpConfig!.url, { method: 'POST', headers: mcpConfig!.headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'tools/list' }) }).catch(() => undefined);
    return child;
  }) as unknown as RpcLaunch };
}
const directories: string[] = [];
function input(): NativeCanvasTurnInput {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-wb-native-test-')); directories.push(projectRoot);
  return { projectRoot, projectId: projectRoot, canvasId: 'canvas-1', threadId: 'visible-1', agent: 'workbuddy', message: '整理画布',
    model: 'chosen-model', skills: [], selectedNodeIds: ['node-1'], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(async () => false) };
}
const tools = [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object' } }, { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object' } }];
const update = (delta: string, meta = {}, messageId?: string): WorkBuddyFrame => ({ method: 'session/update', params: { sessionId: 'native:workbuddy-1',
  update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: delta }, _meta: meta, messageId } } });
const complete = (frame: WorkBuddyFrame, send: Send) => send({ id: frame.id, result: { stopReason: 'end_turn' } });
function deps(f: ReturnType<typeof fixture>, overrides = {}) {
  return { resolveEntry: () => ({ hostExe: 'fixture', installDir: 'fixture' }), launch: f.launch, timeoutMs: 2000,
    createMcpClient: () => ({ listTools: async () => tools, callTool: vi.fn(async () => ({ content: [{ type: 'text', text: '真实工具结果' }] })) }), ...overrides };
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of directories.splice(0)) if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('oxlyc-wb-native-test-')) fs.rmSync(root, { recursive: true, force: true });
});

describe('native WorkBuddy canvas ACP', () => {
  it.each(['preview', 'breakdown', 'chat'])('delivers the appropriate post-tool text in %s', async mode => {
    const data = input();
    if (mode === 'preview') data.threadId = 'drama-draft-' + crypto.randomUUID();
    if (mode === 'breakdown') bindFixtureBreakdownTurn(data);
    const intro = '我先读取选定的参考。', answer = '雪后的小巷\n浅蓝色的天空。';
    const f = fixture((frame, send) => {
      send(update(intro));
      for (const sessionUpdate of ['tool_call', 'tool_call_update', 'agent_thought_chunk']) {
        send({ method: 'session/update', params: { sessionId: 'native:workbuddy-1', update: { sessionUpdate, toolCallId: 'read1' } } });
      }
      send(update('雪后的小巷\n')); send(update('浅蓝色的天空。')); complete(frame, send);
    });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).resolves.toEqual({ text: mode === 'chat' ? intro + answer : answer });
    const expected = mode === 'breakdown' ? ['oxlyc_read_draft_skill'] : tools.map(tool => tool.name);
    expect(f.mcpConfig.includeTools).toEqual(mode === 'preview' ? [...expected, countWritingCharacters] : expected);
    const prompt = f.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt;
    if (mode === 'chat') expect(JSON.stringify(prompt)).toContain('Current UI selection');
    else {
      const guidance = mode === 'breakdown' ? data.execution!.instructions : '完整成品直接作为本轮最终回复';
      expect(f.args[f.args.indexOf('--append-system-prompt') + 1]).toContain(guidance);
      expect(JSON.stringify(prompt)).not.toContain(guidance);
    }
  });
  it('keeps one complete assistant message across text chunks and preserves access to a supplied reference image', async () => {
    const data = input(); data.threadId = 'drama-draft-' + crypto.randomUUID();
    bindFixtureWritingTurn(data);
    // WorkBuddy receives the native Skill package and lives outside the MCP-only writing adapter.
    delete data.execution;
    data.attachments = [{ id: 'ref', fileName: 'ref.png', url: 'oxlyc-local://asset/p/ref.png', kind: 'image', contentType: 'image/png' }];
    const attachment = { name: 'oxlyc_read_chat_attachment', inputSchema: { type: 'object' } };
    const mcp = { listTools: async () => [...tools, attachment], callTool: vi.fn() };
    const f = fixture((frame, send) => {
      send(update('正在准备。', { 'codebuddy.ai/messageId': 'first' }));
      send(update('A portrait\n', {}, 'final')); send(update('in soft light.', {}, 'final'));
      complete(frame, send);
    });
    await expect(runWorkBuddyCanvasTurn(data, deps(f, { createMcpClient: () => mcp }))).resolves.toEqual({ text: 'A portrait\nin soft light.' });
    expect(f.mcpConfig.includeTools).toEqual([...tools.map(tool => tool.name), attachment.name, countWritingCharacters]);
    expect(f.args[f.args.indexOf('--tools') + 1]).toBe('Read,Write,Edit,Bash,Glob,Grep');
    expect(f.args[f.args.indexOf('--permission-mode') + 1]).toBe('default');
    const prompt = f.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt;
    expect(JSON.stringify(prompt)).toContain(entryMarker);
    expect(JSON.stringify(prompt)).toContain('actual-writer');
  });
  it('counts complete prompt versions locally over MCP and returns the final preview after tool use', async () => {
    const data = input(); data.threadId = 'drama-draft-' + crypto.randomUUID();
    bindFixtureWritingTurn(data); delete data.execution;
    const final = '雪🌨\n\nSnow --v 8.2';
    const measured = vi.fn(), downstream = vi.fn();
    const f = fixture((frame, send) => {
      send(update('我先核对两版的字符数。'));
      const count = (args: unknown) => fetch(f.mcpConfig.url, { method: 'POST', headers: f.mcpConfig.headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: countWritingCharacters, arguments: args } }) })
        .then(response => response.json());
      void Promise.all([count({ texts: ['雪🌨\n', 'Snow --v 8.2', ''] }), count({ texts: [42] })])
        .then(([valid, invalid]) => { measured(JSON.parse(valid.result.content[0].text), invalid.result.isError); send(update(final)); complete(frame, send); })
        .catch(error => send({ id: frame.id, error: { message: String(error) } }));
    });
    await expect(runWorkBuddyCanvasTurn(data, deps(f, { createMcpClient: () => ({ listTools: async () => tools, callTool: downstream }) })))
      .resolves.toEqual({ text: final });
    expect(measured).toHaveBeenCalledWith({ counts: [3, 12, 0] }, true);
    expect(downstream).not.toHaveBeenCalled();
    expect(data.onApproval).not.toHaveBeenCalled();
    expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: 'WorkBuddy 正在核对提示词字符数' });
  });

  it.each([true, false])('distinguishes an interrupted preview from manual cancellation (permission denied=%s)', async denied => {
    const data = input(); data.threadId = 'drama-draft-' + crypto.randomUUID();
    const stopped = { id: 0, result: { stopReason: 'cancelled' } };
    const f = fixture((frame, send) => {
      stopped.id = Number(frame.id); send(update('正在准备，还未交付'));
      if (!denied) { send(stopped); return; }
      send({ id: 'approval', method: 'session/request_permission', params: { sessionId: 'native:workbuddy-1',
        toolCall: { kind: 'execute', title: 'Bash' }, options: [{ kind: 'allow_once', optionId: 'allow' }, { kind: 'reject_once', optionId: 'deny' }] } });
    }, (frame, send) => { if (frame.id === 'approval') send(stopped); });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).rejects.toThrow(denied ? '执行本机命令”未获授权' : '未返回完整提示词');
  });
  it('applies context before inference on new and resumed conversations, with and without explicit reasoning', async () => {
    const data = input(); data.contextWindow = 1_000_000;
    for (const reasoningEffort of [undefined, 'low']) {
      const f = fixture(complete, undefined, undefined, { tiers: [300_000, 600_000, 1_000_000] });
      await runWorkBuddyCanvasTurn({ ...data, reasoningEffort }, deps(f));
      expect(f.requests.find(r => r.params?.configId === 'context_window')?.params).toEqual({ sessionId: 'native:workbuddy-1', configId: 'context_window', value: '1000000' });
      expect(f.requests.findIndex(r => r.params?.configId === 'context_window')).toBeLessThan(f.requests.findIndex(r => r.method === 'session/prompt'));
      if (reasoningEffort) expect(f.requests.some(r => r.method === 'session/load')).toBe(true);
    }
    const automatic = fixture(complete);
    await runWorkBuddyCanvasTurn({ ...data, contextWindow: undefined }, deps(automatic));
    expect(automatic.requests.some(r => r.params?.configId === 'context_window')).toBe(false);
  });
  it.each([false, true])('does not prompt when native context capability or its application disagrees (echo=%s)', async ignoreSet => {
    const data = input(); data.contextWindow = 1_000_000;
    const f = fixture(complete, undefined, undefined, { tiers: ignoreSet ? [300_000, 1_000_000] : [300_000], ignoreSet });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).rejects.toThrow('本轮未发送');
    expect(f.requests.some(r => r.method === 'session/prompt')).toBe(false);
  });
  it('sets exact reasoning before every new/resumed prompt, including a model change', async () => {
    const data = input(); data.reasoningEffort = 'low'; const first = fixture(complete);
    await runWorkBuddyCanvasTurn(data, deps(first));
    data.reasoningEffort = 'high'; data.model = 'another-model'; const second = fixture(complete);
    await runWorkBuddyCanvasTurn(data, deps(second));
    for (const [f, value] of [[first, 'low'], [second, 'high']] as const) {
      expect(f.requests.find(r => r.method === 'session/set_config_option' && r.params?.configId === 'thought_level')?.params?.value).toBe(value);
      expect(f.requests.findIndex(r => r.params?.configId === 'thought_level')).toBeLessThan(f.requests.findIndex(r => r.method === 'session/prompt'));
    }
    expect(second.requests.some(r => r.method === 'session/load')).toBe(true);
    expect(second.requests.find(r => r.params?.configId === 'model')?.params?.value).toBe('another-model');
    expect(nativeCanvasWorkBuddyArgs({ hostExe: 'native', installDir: '' }, 'm', undefined, 'low')).toContain('low');
  });
  it('never prompts when the actual ACP session does not support the explicit effort', async () => {
    const data = input(); data.reasoningEffort = 'xhigh'; const f = fixture(complete);
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).rejects.toThrow('不支持');
    expect(f.requests.some(r => r.method === 'session/prompt')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()).toBeNull();
  });
  it('executes read/edit/read through HTTP MCP and returns actual receipts before the final streamed reply', async () => {
    const data = input(), received: string[] = [], mcp = { listTools: async () => tools,
      callTool: vi.fn(async (name: string) => { received.push(name); return { content: [{ type: 'text', text: `receipt:${name}` }] }; }) };
    const f = fixture((frame, send) => { void (async () => {
      const server = f.mcpConfig, headers = server.headers;
      for (const name of ['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']) {
        const response = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { nodeIds: ['node-1'] } } }) });
        expect(await response.json()).toMatchObject({ result: { content: [{ text: `receipt:${name}` }] } });
      }
      send(update('完成整理')); complete(frame, send);
    })(); });
    expect(await runWorkBuddyCanvasTurn(data, deps(f, { createMcpClient: () => mcp }))).toEqual({ text: '完成整理' });
    expect(received).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']);
    const prompt = f.requests.find(r => r.method === 'session/prompt')!.params!.prompt as Array<{ text?: string; resource?: { text: string } }>;
    expect(prompt[0]).toEqual({ type: 'text', text: data.message });
    expect(prompt[1].resource?.text).toContain('["node-1"]');
    expect(JSON.stringify(prompt)).not.toContain('Bearer');
    expect(f.mcpConfig.defer_loading).toBe(false);
    expect(f.mcpConfig.includeTools).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas']);
    expect(f.requests.some(r => r.method === 'session/set_model' && r.params?.modelId === 'chosen-model')).toBe(true);
    expect(nativeCanvasSessionStore(data).read()).toMatchObject({ nativeThreadId: 'native:workbuddy-1', agent: 'workbuddy' });
    expect(f.child.kill).toHaveBeenCalled();
    const release = beginCanvasAssistantTurn(data); release();
  });

  it('loads the same native session, filters replay text, and applies only this turn selected Skill body and resource paths', async () => {
    const data = input(), first = fixture(complete);
    await runWorkBuddyCanvasTurn(data, deps(first));
    const source = path.join(data.projectRoot, 'skill'); fs.mkdirSync(source); fs.mkdirSync(path.join(source, 'references'));
    fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: fixture\ndescription: fixture\n---\nUse references/rules.md');
    fs.writeFileSync(path.join(source, 'references', 'rules.md'), 'specific instructions');
    data.skills = [{ id: 'fixture-skill', name: 'fixture', path: path.join(source, 'SKILL.md') }];
    const second = fixture((frame, send) => {
      send(update('OLD', { 'codebuddy.ai': { mode: 'history', offset: 0 } }));
      expect(vi.mocked(data.onEvent).mock.calls.some(([event]) => event.type === 'skill-loaded')).toBe(false);
      send(update('NEW')); complete(frame, send);
    });
    expect(await runWorkBuddyCanvasTurn(data, deps(second))).toEqual({ text: 'NEW' });
    expect(second.requests.find(r => r.method === 'session/load')?.params?.sessionId).toBe('native:workbuddy-1');
    const prompt = second.requests.find(r => r.method === 'session/prompt')!.params!.prompt;
    expect(JSON.stringify(prompt)).toContain('Use references/rules.md');
    expect(JSON.stringify(prompt)).toContain('.agents');
    expect(vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'skill-loaded' ? [event.skillId] : [])).toEqual(['fixture-skill']);
    const third = fixture(complete); data.skills = [];
    await runWorkBuddyCanvasTurn(data, deps(third));
    expect(JSON.stringify(third.requests.find(r => r.method === 'session/prompt')!.params!.prompt)).toContain('(none)');
    expect(vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'skill-loaded' ? [event.skillId] : [])).toEqual(['fixture-skill']);
  });

  it('serves the compact searchable model catalog through the actual ACP MCP relay', async () => {
    const data = input(), models = Array.from({ length: 226 }, (_, index) => ({ vendor: 'v', vendorName: 'Vendor',
      modelKey: `model-${index}`, kind: 'image', label: `Model ${index}` }));
    const mcp = { listTools: async () => [{ name: 'oxlyc_list_models', inputSchema: { type: 'object', properties: {} } }],
      callTool: vi.fn(async () => ({ content: [{ type: 'text', text: JSON.stringify({ models }, null, 2) }] })) };
    const f = fixture((frame, send) => { void (async () => {
      const server = f.mcpConfig;
      const call = async (method: string, params = {}) => {
        const response = await fetch(server.url, { method: 'POST', headers: server.headers,
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
        return (await response.json()).result;
      };
      const catalog = await call('tools/list');
      expect(catalog.tools[0].inputSchema.properties.query).toBeDefined();
      const first = await call('tools/call', { name: 'oxlyc_list_models', arguments: {} });
      expect(JSON.parse(first.content[0].text)).toMatchObject({ total: 226, nextOffset: 20 });
      expect(JSON.parse(first.content[0].text).models).toHaveLength(20);
      const last = await call('tools/call', { name: 'oxlyc_list_models', arguments: { query: 'model-225' } });
      expect(JSON.parse(last.content[0].text)).toMatchObject({ models: [models[225]], total: 1, nextOffset: null });
      complete(frame, send);
    })(); });
    await runWorkBuddyCanvasTurn(data, deps(f, { createMcpClient: () => mcp }));
    expect(mcp.callTool.mock.calls).toEqual([['oxlyc_list_models', {}], ['oxlyc_list_models', {}]]);
  });

  it('switches a resumed explicit model back to the public account default instead of retaining the old model', async () => {
    const data = input(); await runWorkBuddyCanvasTurn(data, deps(fixture(complete)));
    data.model = 'auto'; const f = fixture(complete), resolveDefaultModel = vi.fn(async () => 'account-default');
    await runWorkBuddyCanvasTurn(data, deps(f, { resolveDefaultModel }));
    expect(resolveDefaultModel).toHaveBeenCalledOnce();
    expect(f.requests.find(r => r.method === 'session/set_model')?.params).toEqual({ sessionId: 'native:workbuddy-1', modelId: 'account-default' });
  });

  it.each([true, false])('returns only one-turn permission choice when user approves=%s and keeps peer request ID separate', async approved => {
    const data = input(); data.onApproval = vi.fn(async () => approved);
    let promptId: string | number | undefined;
    const f = fixture((frame, send) => { promptId = frame.id; send({ id: promptId, method: 'session/request_permission', params: {
      sessionId: 'native:workbuddy-1', toolCall: { title: 'Run selected Skill script', kind: 'execute', rawInput: { command: 'node script.js' } },
      options: [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'forever', kind: 'allow_always' }, { optionId: 'deny', kind: 'reject_once' }],
    } }); }, (frame, send) => { if (frame.id === promptId && frame.result) { expect(frame.result).toEqual({ outcome: { outcome: 'selected', optionId: approved ? 'once' : 'deny' } }); send(update('permission handled')); complete({ id: promptId }, send); } });
    expect(await runWorkBuddyCanvasTurn(data, deps(f))).toEqual({ text: 'permission handled' });
    expect(data.onApproval).toHaveBeenCalledOnce();
    expect(data.onApproval).toHaveBeenCalledWith(expect.objectContaining({ kind: 'command', description: expect.stringContaining('node script.js') }));
  });

  it('cancels an outstanding native approval and prompt, reclaims process, and preserves resumable session', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal;
    data.onApproval = vi.fn(() => { queueMicrotask(() => controller.abort()); return new Promise<boolean>(() => undefined); });
    const f = fixture((_frame, send) => send({ id: 300, method: 'session/request_permission', params: { sessionId: 'native:workbuddy-1',
      toolCall: { title: 'Write file', kind: 'edit' }, options: [{ optionId: 'once', kind: 'allow_once' }] } }));
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).rejects.toThrow('已停止');
    expect(f.requests.some(r => r.method === 'session/cancel')).toBe(true);
    expect(f.child.kill).toHaveBeenCalled();
    expect(nativeCanvasSessionStore(data).read()?.nativeThreadId).toBe('native:workbuddy-1');
  });

  it('does not persist or prompt if cancelled while ACP session/new is pending', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal;
    const f = fixture(complete, undefined, () => controller.abort());
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).rejects.toThrow();
    expect(f.requests.some(r => r.method === 'session/prompt')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()).toBeNull();
  });

  it('invalidates the canvas lease before waiting for slow native process-tree shutdown', async () => {
    const data = input(), control = new AbortController(); data.signal = control.signal;
    let stop!: () => void, entered!: () => void, oldParams: Record<string, unknown>;
    const stopping = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(stopNativeCanvasProcess).mockImplementationOnce(async () => { entered(); await new Promise<void>(resolve => { stop = resolve; }); });
    const f = fixture(() => {
      oldParams = scopedCanvasParams(data, 'canvas.edit', {});
      assertCanvasAssistantTurn(oldParams); control.abort();
    });
    const pending = runWorkBuddyCanvasTurn(data, deps(f)), rejected = expect(pending).rejects.toThrow('已停止');
    await stopping;
    expect(() => assertCanvasAssistantTurn(oldParams!)).toThrow('停止或过期');
    const release = beginCanvasAssistantTurn(data);
    expect(() => assertCanvasAssistantTurn(oldParams!)).toThrow('停止或过期');
    release(); stop(); await rejected;
  });

  it('keeps a quiet model running and accepts the late reply on the same prompt', async () => {
    const data = input(), f = fixture(() => undefined);
    const pending = runWorkBuddyCanvasTurn(data, deps(f, { timeoutMs: 250 }));
    await vi.waitFor(() => expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 WorkBuddy') }));
    expect(f.child.kill).not.toHaveBeenCalled();
    expect(f.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
    f.send(update('重连成功'));
    complete(f.requests.find(frame => frame.method === 'session/prompt')!, f.send);
    await expect(pending).resolves.toEqual({ text: '重连成功' });
    expect(f.requests.filter(frame => frame.method === 'session/prompt')).toHaveLength(1);
    const args = nativeCanvasWorkBuddyArgs({ hostExe: 'fixture', installDir: 'fixture' });
    expect(args).toContain('--strict-mcp-config'); expect(args).toContain('default');
    expect(args).not.toContain('--no-session-persistence'); expect(args).not.toContain('bypassPermissions');
  });

  it('never resolves a rejected load as a new thread or overwrites its mapping', async () => {
    const data = input(); await runWorkBuddyCanvasTurn(data, deps(fixture(complete)));
    const f = fixture(complete);
    f.child.stdin.removeAllListeners('data');
    f.child.stdin.on('data', chunk => { const r = JSON.parse(chunk.toString()); f.requests.push(r);
      queueMicrotask(() => f.send(r.method === 'initialize' ? { id: r.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true } } } }
        : { id: r.id, error: { message: 'history unavailable' } })); });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).rejects.toThrow('history unavailable');
    expect(f.requests.some(r => r.method === 'session/new' || r.method === 'session/prompt')).toBe(false);
    expect(nativeCanvasSessionStore(data).read()?.nativeThreadId).toBe('native:workbuddy-1');
  });
});
