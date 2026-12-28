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
import { canvasDirectoryTools } from './canvasDirectory';
import { dramaAnalysisTool } from '../../shared/dramaAnalysisTool';
import { dramaContinuationReceiptPrefix } from '../../shared/dramaContinuation';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { WorkBuddyFrame } from './workbuddyRpc';
import { nativeCanvasSessionStore } from './sessionStore';
import { canvasAssistantReplyGuidance } from '../../shared/canvasOperatingGuidance';
import { assertCanvasAssistantTurn, beginCanvasAssistantTurn, scopedCanvasParams } from '../../capabilityCore/canvasAssistantScope';
import { stopNativeCanvasProcess } from './processStop';
import { bindFixtureBreakdownTurn, bindFixtureWritingSkill, bindFixtureWritingTurn, entryMarker, referenceMarker, writingReadTool } from './fixtures/boundWriting';
import { loadCanvasCreativeSkill } from '../../capabilityCore/canvasCreativeSkills';
import * as skillRegistry from './skills';

vi.mock('../workbuddyAgent/service', () => ({ resolveConfiguredWorkBuddyEntry: () => null }));
vi.mock('./processStop', async importOriginal => {
  const original = await importOriginal<typeof import('./processStop')>();
  return { stopNativeCanvasProcess: vi.fn(original.stopNativeCanvasProcess) };
});
type Send = (frame: WorkBuddyFrame) => void;
function fixture(onPrompt: (frame: WorkBuddyFrame, send: Send, requests: WorkBuddyFrame[]) => void,
  onReply?: (frame: WorkBuddyFrame, send: Send) => void, beforeSession?: () => void,
  context?: { tiers: number[]; ignoreSet?: boolean; resetReasoning?: boolean }, loadedSessionId?: string) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(() => { child.emit('close', 0); return true; }) }) as unknown as RpcChild;
  const requests: WorkBuddyFrame[] = [], send: Send = frame => { child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n'); };
  let buffer = '', currentModel = 'default-model', currentEffort = 'enabled';
  child.stdin.on('data', chunk => {
    buffer += chunk.toString(); let end: number;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const frame = JSON.parse(buffer.slice(0, end)) as WorkBuddyFrame; buffer = buffer.slice(end + 1); requests.push(frame);
      queueMicrotask(() => {
        if (frame.method === 'initialize') send({ id: frame.id, result: { protocolVersion: 1, agentCapabilities: {
          loadSession: true, mcpCapabilities: { http: true }, promptCapabilities: { embeddedContext: true } } } });
        else if (frame.method === 'session/new' || frame.method === 'session/load') {
          beforeSession?.();
          send({ id: frame.id, result: { sessionId: frame.method === 'session/new' ? 'native:workbuddy-1' : loadedSessionId, models: { currentModelId: 'default-model' },
            configOptions: [{ id: 'thought_level', currentValue: 'enabled', options: [{ value: 'low' }, { value: 'high' }, { value: 'enabled' }] },
              ...(context ? [{ id: 'context_window', currentValue: '300000', options: context.tiers.map(value => ({ value: String(value) })) }] : [])] } });
        } else if (frame.method === 'session/set_model') send({ id: frame.id, result: { modelId: frame.params?.modelId } });
        else if (frame.method === 'session/set_config_option') {
          if (frame.params?.configId === 'model') currentModel = String(frame.params.value);
          if (frame.params?.configId === 'thought_level') currentEffort = String(frame.params.value);
          if (frame.params?.configId === 'context_window' && context?.resetReasoning) currentEffort = 'enabled';
          send({ id: frame.id, result: { configOptions: [{ id: 'thought_level',
          currentValue: currentEffort, options: [{ value: 'low' }, { value: 'high' }, { value: 'enabled' }] },
          { id: 'model', currentValue: currentModel },
          ...(context ? [{ id: 'context_window', currentValue: frame.params?.configId === 'context_window' && !context.ignoreSet ? frame.params.value : '300000',
            options: context.tiers.map(value => ({ value: String(value) })) }] : [])] } });
        } else if (frame.method === 'session/prompt') onPrompt(frame, send, requests);
        else onReply?.(frame, send);
      });
    }
  });
  let mcpConfig: { url: string; headers: Record<string, string>; defer_loading: boolean; includeTools: string[] } | undefined;
  let launchArgs: string[] = [];
  return { child, requests, send, get mcpConfig() { return mcpConfig!; }, get args() { return launchArgs; }, launch: ((_bin: string, args: string[]) => {
    launchArgs = args;
    mcpConfig = JSON.parse(fs.readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.oxlyc_canvas;
    if (mcpConfig) void fetch(mcpConfig.url, { method: 'POST', headers: mcpConfig.headers,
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

async function steeringFixture(supported: boolean | 'silent' = true, steerTimeoutMs?: number) {
  const ready = vi.fn<NonNullable<NativeCanvasTurnInput['onSteerReady']>>();
  const f = fixture(() => undefined, (frame, send) => {
    if (frame.method === 'session/steer' && !frame.params?.sessionId) {
      if (supported === 'silent') return;
      const error = supported ? { code: -32602, message: 'Steer operation requires "sessionId"' }
        : { code: -32601, message: 'Method not found' };
      send({ id: frame.id, error });
    }
  });
  const result = runWorkBuddyCanvasTurn({ ...input(), onSteerReady: ready }, deps(f, { steerTimeoutMs, steerProbeTimeoutMs: 25 }));
  await vi.waitFor(() => expect(f.requests.some(r => r.method === 'session/prompt')).toBe(true));
  const prompt = f.requests.find(r => r.method === 'session/prompt')!;
  const sessionId = String(prompt.params!.sessionId);
  expect(ready).not.toHaveBeenCalled();
  f.send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_thought_chunk',
    content: { type: 'text', text: '准备中' }, _meta: { 'codebuddy.ai/conversationRequestId': 'owner-1' } } } });
  if (supported === true) await vi.waitFor(() => expect(ready.mock.calls[0]?.[0]).toBeTypeOf('function'));
  const steerRequest = async (messageId: string) => {
    const find = () => f.requests.find(r => r.method === 'session/steer' && r.params?.clientUserMessageId === messageId);
    await vi.waitFor(() => expect(find()).toBeDefined());
    return find()!;
  };
  const receipt = (id: string, extraMeta = {}, session = sessionId) => {
    f.send({ method: 'session/update', params: { sessionId: session, update: { sessionUpdate: 'user_message_chunk',
      messageId: id, content: { type: 'text', text: '保留原台词' }, _meta: { 'codebuddy.ai/messageId': id,
        'codebuddy.ai/messageRequestId': id, 'codebuddy.ai/conversationRequestId': 'owner-1', ...extraMeta } } } });
  };
  return { f, ready, result, sessionId, steerRequest, receipt, finish: () => complete(prompt, f.send) };
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of directories.splice(0)) if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('oxlyc-wb-native-test-')) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe('native WorkBuddy canvas ACP', () => {
  it('does not open a turn if cancelled during client discovery', async () => {
    const data = input(), f = fixture(complete), controller = new AbortController(), beginTurn = vi.fn(() => vi.fn());
    await expect(runWorkBuddyCanvasTurn({ ...data, signal: controller.signal }, deps(f, {
      beginTurn, resolveEntry: () => { controller.abort(); return { hostExe: 'fixture', installDir: 'fixture' }; },
    }))).rejects.toThrow();
    expect(beginTurn).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(0);
  });
  it('stops before prompting if the restored session belongs to a different conversation', async () => {
    const data = input(), store = nativeCanvasSessionStore(data);
    store.write('native:workbuddy-1', 'before');
    const original = store.read();
    const f = fixture(complete, undefined, undefined, undefined, 'foreign');
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).rejects.toThrow('不同会话');
    expect(f.requests.some(frame => frame.method === 'session/new' || frame.method === 'session/prompt')).toBe(false);
    expect(store.read()).toEqual(original);
  });
  it('discards replayed text while preserving live chunks carrying an explicit false history flag', async () => {
    const data = input();
    const f = fixture((frame, send) => {
      send(update('OLD', { 'codebuddy.ai/historyReplay': true }));
      send(update('旧稿', { 'codebuddy.ai': { mode: 'history', historyReplay: false } }));
      send(update('新', { 'codebuddy.ai/historyReplay': false }));
      send(update('稿', { 'codebuddy.ai': { historyReplay: false } }));
      complete(frame, send);
    });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).resolves.toMatchObject({ text: '新稿' });
  });
  it('resumes the same conversation for independent writing without a canvas server, then restores it', async () => {
    const original = input();
    const message = '把这个提示词改成：前景裙摆遮挡，其他内容保持不变。A breathtaking masterpiece';
    const turn = () => fixture((frame, send) => { send(update('修订稿')); complete(frame, send); });
    const first = turn(), standalone = turn(), next = turn();
    await runWorkBuddyCanvasTurn(original, deps(first));
    await runWorkBuddyCanvasTurn({ ...original, message, assetFeedback: 'independent', hostContext: '独立改稿' }, deps(standalone));
    expect(standalone.requests.some(frame => frame.method === 'session/load')).toBe(true);
    expect(standalone.mcpConfig).toBeUndefined();
    expect(standalone.args[standalone.args.indexOf('--tools') + 1]).toBe('');
    const prompt = JSON.stringify(standalone.requests.find(frame => frame.method === 'session/prompt')?.params?.prompt);
    expect(prompt).toContain(message);
    expect(prompt).not.toMatch(/Current UI selection|node-1|oxlyc_canvas_run/);
    expect(standalone.args[standalone.args.indexOf('--append-system-prompt') + 1]).toContain('独立任务');
    await runWorkBuddyCanvasTurn(original, deps(next));
    expect(next.requests.some(frame => frame.method === 'session/load')).toBe(true);
    expect(next.mcpConfig.includeTools).toEqual(first.mcpConfig.includeTools);
  });
  it('sends a greeting without fetching any canvas operation or guide body', async () => {
    const data = { ...input(), message: '你好', selectedNodeIds: [] };
    const createMcpClient = vi.fn(() => { throw new Error('No canvas tool server'); });
    const f = fixture((frame, send) => { send(update('你好！')); complete(frame, send); });
    await expect(runWorkBuddyCanvasTurn(data, deps(f, { createMcpClient }))).resolves.toMatchObject({ text: '你好！' });
    expect(f.requests.find(frame => frame.method === 'session/prompt')?.params?.prompt).toEqual([{ type: 'text', text: '你好' }]);
    const instructions = f.args[f.args.indexOf('--append-system-prompt') + 1];
    expect(instructions).toContain('oxlyc_canvas_directory');
    expect(instructions).not.toContain('oxlyc_scene_canvas');
    expect(createMcpClient).not.toHaveBeenCalled();
  });
  it('acknowledges a steer only when the active session consumes the matching user message', async () => {
    const { f, ready, result, sessionId, steerRequest, receipt, finish } = await steeringFixture();
    const steer = ready.mock.calls.find(([handler]) => handler)![0]!;
    const delivered = vi.fn();
    const first = steer('queued-1', '保留原台词').then(delivered);
    const request = await steerRequest('queued-1');
    expect(request.params).toMatchObject({ sessionId, clientUserMessageId: 'queued-1', expectedRequestId: 'owner-1',
      contentBlocks: [{ type: 'text', text: '保留原台词' }] });
    f.send({ id: request.id, result: { steered: true, ownerRequestId: 'owner-1' } });
    receipt('another-message');
    receipt('queued-1', {}, 'other-session');
    receipt('queued-1', { 'codebuddy.ai/historyReplay': true });
    await new Promise(resolve => setImmediate(resolve));
    receipt('queued-1', { 'codebuddy.ai/conversationRequestId': 'another-owner' });
    receipt('queued-1', { 'codebuddy.ai/messageId': 'another-id' });
    await expect(steer('queued-1', '保留原台词')).rejects.toThrow('等待');
    expect(delivered).not.toHaveBeenCalled();
    receipt('queued-1');
    await first;

    const second = steer('queued-2', '保留原台词');
    const next = await steerRequest('queued-2');
    expect(next.params?.expectedRequestId).toBe('owner-1');
    receipt('queued-2');
    f.send({ id: next.id, result: { steered: true, ownerRequestId: 'owner-1' } });
    await second;
    expect(f.requests.filter(r => r.method === 'session/prompt')).toHaveLength(1);
    expect(f.requests.some(r => r.method === 'session/cancel')).toBe(false);
    finish();
    await result;
    expect(ready).toHaveBeenLastCalledWith(null);
    await expect(steer('later', '过期补充')).rejects.toThrow();
  });
  it('rejects an idle steer and a buffered message left unconsumed at turn end', async () => {
    const { f, ready, result, steerRequest, finish } = await steeringFixture();
    const steer = ready.mock.calls.find(([handler]) => handler)![0]!;
    const idle = expect(steer('idle', '保留原台词')).rejects.toThrow();
    f.send({ id: (await steerRequest('idle')).id, result: { steered: false, reason: 'idle' } });
    await idle;
    const missing = expect(steer('unconsumed', '保留原台词')).rejects.toThrow();
    f.send({ id: (await steerRequest('unconsumed')).id, result: { steered: true, ownerRequestId: 'owner-1' } });
    finish();
    await Promise.all([result, missing]);
    expect(ready).toHaveBeenLastCalledWith(null);
  });
  it.each([false, 'silent'] as const)('keeps normal chat available if session/steer is unavailable (%s)', async capability => {
    const { ready, result, finish } = await steeringFixture(capability);
    finish();
    await result;
    expect(ready.mock.calls.some(([handler]) => typeof handler === 'function')).toBe(false);
  });
  it('waits for the injection receipt even if a legacy acknowledgment omits ownerRequestId', async () => {
    const { f, ready, result, steerRequest, receipt, finish } = await steeringFixture();
    const steer = ready.mock.calls.find(([handler]) => handler)![0]!;
    const accepted = vi.fn();
    const pending = steer('queued', '保留原台词').then(accepted);
    f.send({ id: (await steerRequest('queued')).id, result: { steered: true } });
    await new Promise(resolve => setImmediate(resolve));
    expect(accepted).not.toHaveBeenCalled();
    receipt('queued');
    await pending;
    finish();
    await result;
  });
  it.each([true, false])('times out a missing WorkBuddy receipt without stopping or resending (ack=%s)', async ack => {
    const { f, ready, result, steerRequest, receipt, finish } = await steeringFixture(true, 100);
    const steer = ready.mock.calls.find(([handler]) => handler)![0]!;
    const pending = expect(steer('pending', '保留原台词')).rejects.toThrow('确认');
    const request = await steerRequest('pending');
    if (ack) f.send({ id: request.id, result: { steered: true } });
    await pending;
    receipt('pending');
    expect(f.requests.filter(frame => frame.params?.clientUserMessageId === 'pending')).toHaveLength(1);
    expect(f.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
    finish();
    await result;
  });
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
    const expected = mode === 'breakdown' ? ['oxlyc_read_draft_skill']
      : (mode === 'chat' ? canvasDirectoryTools : []).map(tool => tool.name);
    expect(f.mcpConfig.includeTools).toEqual(mode === 'preview' ? [...expected, countWritingCharacters] : expected);
    expect(f.args[f.args.indexOf('--tools') + 1]).toBe('');
    const prompt = f.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt;
    if (mode === 'breakdown') expect(JSON.stringify(prompt)).not.toContain('Generate a scene table.');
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
    // WorkBuddy receives the native entry and uses the host for additional resources.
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
    expect(f.mcpConfig.includeTools).toEqual([attachment.name, 'oxlyc_read_draft_skill', countWritingCharacters]);
    expect(f.args[f.args.indexOf('--tools') + 1]).toBe('');
    expect(f.args[f.args.indexOf('--permission-mode') + 1]).toBe('default');
    const prompt = f.requests.find(frame => frame.method === 'session/prompt')!.params!.prompt;
    expect(JSON.stringify(prompt)).toContain(entryMarker);
    expect(JSON.stringify(prompt)).toContain('actual-writer');
  });
  it('lists the package after counting, handles a missing optional reference, then delivers the final preview without shell', async () => {
    const data = input();
    data.threadId = 'drama-draft-' + crypto.randomUUID();
    bindFixtureWritingSkill(data);
    const f = fixture((frame, send) => {
      const call = (name: string, args: unknown) => fetch(f.mcpConfig.url, {
        method: 'POST', headers: f.mcpConfig.headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      }).then(response => response.json()).then(json => json.result);
      void (async () => {
        send(update('正在整理参考资料'));
        const reference = await call(writingReadTool, { path: 'references/rule.md' });
        expect(JSON.parse(reference.content[0].text).content).toBe(referenceMarker);
        const count = await call(countWritingCharacters, { texts: ['a'.repeat(4682), 'b'.repeat(4216)] });
        expect(JSON.parse(count.content[0].text).counts).toEqual([4682, 4216]);
        const files = await call(writingReadTool, { path: '.' });
        expect(JSON.parse(files.content[0].text).files).toContainEqual(expect.objectContaining({ path: 'references/rule.md' }));
        expect((await call(writingReadTool, { path: 'optional.md' })).isError).toBe(true);
        expect((await call(writingReadTool, { path: '../private.txt' })).isError).toBe(true);
        send(update('Final portrait prompt.'));
        complete(frame, send);
      })().catch(error => send({ id: frame.id, error: { message: String(error) } }));
    });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).resolves.toEqual({ text: 'Final portrait prompt.' });
    expect(f.args[f.args.indexOf('--tools') + 1]).toBe('');
    expect(JSON.stringify(f.requests.find(row => row.method === 'session/prompt'))).not.toContain('file:///');
    expect(f.mcpConfig.includeTools).toEqual([writingReadTool, countWritingCharacters]);
    expect(f.requests.filter(r => r.method === 'session/prompt')).toHaveLength(1);
    expect(data.onApproval).not.toHaveBeenCalled();
  });

  it('rejects only the unexpected operation when ACP has no allow_once option and continues if the provider can finish', async () => {
    const data = input(); data.threadId = 'drama-draft-' + crypto.randomUUID();
    let promptId: WorkBuddyFrame['id'];
    const f = fixture((frame, send) => {
      promptId = frame.id;
      send({ id: 'permission', method: 'session/request_permission', params: { sessionId: 'native:workbuddy-1',
        toolCall: { kind: 'other', title: 'Bash', rawInput: { command: 'find private | sort' } },
        options: [{ kind: 'allow_always', optionId: 'forever' }, { kind: 'reject_once', optionId: 'skip' }] } });
    }, (frame, send) => {
      if (frame.id !== 'permission') return;
      expect(frame.result).toEqual({ outcome: { outcome: 'selected', optionId: 'skip' } });
      send(update('完整成品'));
      complete({ id: promptId }, send);
    });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).resolves.toEqual({ text: '完整成品' });
    expect(data.onApproval).not.toHaveBeenCalled();
  });

  it.each(['chat', 'preview'])('counts complete prompt versions in %s with one local batch', async mode => {
    const data = input();
    data.message = '请把提示词压缩到 1024 个字符。';
    if (mode === 'preview') {
      data.threadId = 'drama-draft-' + crypto.randomUUID();
      bindFixtureWritingTurn(data); delete data.execution;
    }
    const final = '雪🌨\n\nSnow --v 8.2';
    const measured = vi.fn(), downstream = vi.fn();
    const f = fixture((frame, send) => {
      const count = (args: unknown) => fetch(f.mcpConfig.url, { method: 'POST', headers: f.mcpConfig.headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: mode === 'preview'
          ? { name: countWritingCharacters, arguments: args }
          : { name: 'oxlyc_canvas_run', arguments: { name: countWritingCharacters, arguments: args } } }) })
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
    expect(f.args[f.args.indexOf('--append-system-prompt') + 1]).toContain(countWritingCharacters);
    if (mode === 'preview') expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: 'WorkBuddy 正在核对提示词字符数' });
  });

  it.each(['execute', 'other', 'cancelled'])('distinguishes an interrupted preview from manual cancellation (%s)', async kind => {
    const data = input(); data.threadId = 'drama-draft-' + crypto.randomUUID();
    const stopped = { id: 0, result: { stopReason: 'cancelled' } };
    const f = fixture((frame, send) => {
      stopped.id = Number(frame.id); send(update('正在准备，还未交付'));
      if (kind === 'cancelled') { send(stopped); return; }
      send({ id: 'approval', method: 'session/request_permission', params: { sessionId: 'native:workbuddy-1',
        toolCall: kind === 'other' ? { kind, rawInput: { command: 'find C:/private | sort' } } : { kind, title: 'Bash' },
        options: [{ kind: 'allow_once', optionId: 'allow' }, { kind: 'reject_once', optionId: 'deny' }] } });
    }, (frame, send) => { if (frame.id === 'approval') send(stopped); });
    const result = runWorkBuddyCanvasTurn(data, deps(f));
    await expect(result).rejects.toThrow(kind === 'other' ? '用本机命令列出文件，超出预览范围'
      : kind === 'execute' ? '执行本机命令，超出预览范围' : '未返回完整提示词');
    await expect(result).rejects.not.toThrow(/private|find |sort/);
    expect(data.onApproval).not.toHaveBeenCalled();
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
    expect(automatic.args).not.toContain('--effort');
  });
  it('cancels before inference if changing the context discarded the chosen reasoning effort', async () => {
    const f = fixture(complete, undefined, undefined, { tiers: [300_000, 1_000_000], resetReasoning: true });
    await expect(runWorkBuddyCanvasTurn({ ...input(), contextWindow: 1_000_000, reasoningEffort: 'low' }, deps(f))).rejects.toThrow('未应用');
    expect(f.requests.some(r => r.method === 'session/prompt')).toBe(false);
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
      expect(f.args[f.args.indexOf('--append-system-prompt') + 1]).toContain(canvasAssistantReplyGuidance);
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
  it('registers a task-bound direct repair operation and keeps old tool calls usable over the actual MCP endpoint', async () => {
    const data = input(), tool = dramaAnalysisTool.name;
    const taskId = 'a'.repeat(64);
    data.message = '继续《样片》的全剧资产分析，范围为「第一集」（taskId：' + taskId + '）。\n请先查看最新进度。';
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: '分段修订已收到' }] }));
    let prompt: WorkBuddyFrame | undefined;
    const f = fixture(frame => { prompt = frame; });
    const turn = runWorkBuddyCanvasTurn(data, deps(f, { createMcpClient: () => ({ listTools: async () => [dramaAnalysisTool], callTool }) }));
    const client = new Client({ name: 'offline-workbuddy-repair', version: '1' });
    try {
      await vi.waitFor(() => expect(prompt).toBeDefined());
      await client.connect(new StreamableHTTPClientTransport(new URL(f.mcpConfig.url), { requestInit: { headers: f.mcpConfig.headers } }));
      const catalog = await client.listTools();
      expect(catalog.tools.map(entry => entry.name)).toEqual([...canvasDirectoryTools.map(entry => entry.name), tool]);
      expect(catalog.tools.find(entry => entry.name === tool)?.inputSchema.properties).toMatchObject({
        taskId: { enum: [taskId] }, payload: { type: 'object' },
      });
      expect(f.args[f.args.indexOf('--append-system-prompt') + 1]).toContain('优先直接调用 ' + tool);
      expect(catalog.tools.find(entry => entry.name === 'oxlyc_canvas_run')?.inputSchema.properties).toMatchObject({
        arguments: { anyOf: [{ type: 'object', additionalProperties: true }, { type: 'string' }] },
      });
      const values = { action: 'submit', taskId: 'a'.repeat(64), unitId: 'unit-1', payload: { repairRevision: 5,
        draft: { rows: [{ action: '她说：“保留原句。”' }], source_check: { '01': [{ quote: '第一行\n第二行', roles: ['林岚'] }] } } } };
      const run = (args: unknown) => client.callTool({ name: 'oxlyc_canvas_run', arguments: { name: tool, arguments: args } });
      const json = JSON.stringify(values);
      const malformed = await run(json.slice(0, -1));
      expect(malformed).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('检查末尾的 }') }] });
      expect(callTool).not.toHaveBeenCalled();
      const activities = () => vi.mocked(data.onEvent).mock.calls.map(([event]) => event).filter(event => event.type === 'canvas-activity');
      expect(activities()).toMatchObject([{ activity: { toolName: tool, status: 'error', message: expect.stringContaining('未提交') } }]);
      expect(JSON.stringify(activities())).not.toContain('保留原句');
      for (const args of [json, values]) expect(await run(args)).toMatchObject({ content: [{ text: '分段修订已收到' }] });
      const repair = { action: 'submit', unitId: values.unitId, payload: { repairRevision: 5,
        fields: { source_check: values.payload.draft.source_check } } };
      expect(await client.callTool({ name: tool, arguments: repair })).toMatchObject({ content: [{ text: '分段修订已收到' }] });
      expect(callTool.mock.calls).toEqual([[tool, values], [tool, values], [tool, { ...repair, taskId }]]);
      expect(activities()).toHaveLength(1);
      expect(await client.callTool({ name: tool, arguments: { ...repair, taskId: 'b'.repeat(64) } })).toMatchObject({ isError: true });
      expect(callTool).toHaveBeenCalledTimes(3);
    } finally {
      await client.close();
      if (prompt) complete(prompt, f.send);
      await turn;
    }
  });

  it('registers a verified pending receipt on resume and drops the direct operation on the next unrelated turn', async () => {
    const data = input(), taskId = 'b'.repeat(64);
    const createMcpClient = vi.fn(() => ({ listTools: async () => [dramaAnalysisTool], callTool: vi.fn() }));
    const run = async (message: string, assetReference?: string) => {
      const f = fixture((frame, send) => { send(update('收到')); complete(frame, send); });
      await runWorkBuddyCanvasTurn({ ...data, message, assetReference }, deps(f, { createMcpClient }));
      return f;
    };
    const initial = await run('这个编号的含义是什么？' + taskId);
    expect(initial.mcpConfig.includeTools).toEqual(canvasDirectoryTools.map(tool => tool.name));
    const receipt = dramaContinuationReceiptPrefix + JSON.stringify([taskId]);
    const next = await run('继续', receipt);
    expect(next.requests.some(frame => frame.method === 'session/load')).toBe(true);
    expect(next.mcpConfig.includeTools).toContain(dramaAnalysisTool.name);
    const unrelated = await run('给我讲个故事', receipt);
    expect(unrelated.mcpConfig.includeTools).toEqual(initial.mcpConfig.includeTools);
    expect(createMcpClient).toHaveBeenCalledTimes(1);
  });

  it('executes read/edit/read through HTTP MCP and returns actual receipts before the final streamed reply', async () => {
    const data = input(), received: string[] = [], mcp = { listTools: async () => tools,
      callTool: vi.fn(async (name: string) => { received.push(name); return { content: [{ type: 'text', text: `receipt:${name}` }] }; }) };
    const f = fixture((frame, send) => { void (async () => {
      const server = f.mcpConfig, headers = server.headers;
      for (const name of ['oxlyc_read_canvas', 'oxlyc_edit_canvas', 'oxlyc_read_canvas']) {
        const response = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: 'oxlyc_canvas_run', arguments: { name, arguments: { nodeIds: ['node-1'] } } } }) });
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
    expect(f.mcpConfig.includeTools).toEqual(['oxlyc_canvas_directory', 'oxlyc_canvas_run']);
    expect(f.requests.some(r => r.method === 'session/set_model' && r.params?.modelId === 'chosen-model')).toBe(true);
    expect(nativeCanvasSessionStore(data).read()).toMatchObject({ nativeThreadId: 'native:workbuddy-1', agent: 'workbuddy' });
    expect(f.child.kill).toHaveBeenCalled();
    const release = beginCanvasAssistantTurn(data); release();
  });

  it('reads a long manual Skill through the directory relay on resume without embedding it in the ACP prompt', async () => {
    const data = input();
    await runWorkBuddyCanvasTurn(data, deps(fixture(complete)));
    const source = path.join(data.projectRoot, 'skill');
    fs.mkdirSync(source);
    const skill = { id: 'user:12345678-1234-1234-1234-123456789abc', name: 'manual', path: path.join(source, 'SKILL.md') };
    const body = '---\nname: manual\ndescription: test\n---\n' + '设定'.repeat(10000) + 'ONLY_ON_FINAL_PAGE';
    fs.writeFileSync(skill.path, body);
    data.skills = [skill];
    const registry = vi.spyOn(skillRegistry, 'resolveNativeCanvasSkills').mockReturnValue([skill]);
    const tool = 'oxlyc_load_canvas_skill';
    const mcp = { listTools: async () => [{ name: tool, inputSchema: { type: 'object' } }],
      callTool: async (name: string, args: Record<string, unknown>) => {
        expect(name).toBe(tool);
        const result = await loadCanvasCreativeSkill(scopedCanvasParams(data, 'canvas.skill', args));
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } };
    let promptId: string | number | undefined;
    const f = fixture(frame => { promptId = frame.id; });
    const turn = runWorkBuddyCanvasTurn(data, deps(f, { createMcpClient: () => mcp }));
    try {
      await vi.waitFor(() => expect(promptId).toBeDefined());
      const prompt = JSON.stringify(f.requests.find(r => r.method === 'session/prompt')!.params?.prompt);
      expect(prompt).toContain('nextOffset');
      expect(prompt).not.toContain('ONLY_ON_FINAL_PAGE');
      const page = async (offset: number) => {
        const response = await fetch(f.mcpConfig.url, { method: 'POST', headers: f.mcpConfig.headers, body: JSON.stringify({
          jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_canvas_run', arguments: { name: tool, arguments: { name: skill.id, offset } } },
        }) });
        return JSON.parse((await response.json()).result.content[0].text);
      };
      const first = await page(0);
      expect(first.complete).toBe(false);
      expect(data.onEvent).not.toHaveBeenCalledWith({ type: 'skill-loaded', skillId: skill.id });
      const last = await page(first.nextOffset);
      expect(first.content + last.content).toBe(body);
      expect(last.complete).toBe(true);
      expect(data.onEvent).toHaveBeenCalledWith({ type: 'skill-loaded', skillId: skill.id });
    } finally {
      f.send(update('done'));
      complete({ id: promptId }, f.send);
      await turn;
      registry.mockRestore();
    }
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
    expect(JSON.stringify(prompt)).toContain('oxlyc://canvas/selected-skill/');
    expect(JSON.stringify(prompt)).not.toContain('.agents');
    expect(second.args[second.args.indexOf('--tools') + 1]).toBe('');
    expect(vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'skill-loaded' ? [event.skillId] : [])).toEqual(['fixture-skill']);
    const third = fixture(complete); data.skills = [];
    await runWorkBuddyCanvasTurn(data, deps(third));
    expect(JSON.stringify(third.requests.find(r => r.method === 'session/prompt')!.params!.prompt)).toContain('(none)');
    expect(vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'skill-loaded' ? [event.skillId] : [])).toEqual(['fixture-skill']);
  });

  it('can invoke whole-canvas organization through the ACP directory when resuming an existing conversation', async () => {
    const data = input();
    await runWorkBuddyCanvasTurn({ ...data, message: '你好' }, deps(fixture(complete)));
    const receipt = { results: [{ movedCount: 21, lockedCount: 2, categoryCounts: { assets: 23 } }] };
    const quote = '把整张画布按类型整理好';
    const intent = { userQuote: quote, target: '当前整张画布', effects: ['layout'] };
    const mcp = { listTools: async () => [...tools, { name: 'oxlyc_organize_canvas', inputSchema: { type: 'object' } },
      { name: 'oxlyc_resolve_canvas_request', inputSchema: { type: 'object' } }],
      callTool: vi.fn(async (name: string) => ({ content: [{ type: 'text', text: JSON.stringify(name === 'oxlyc_organize_canvas' ? receipt : { status: 'ready' }) }] })) };
    const f = fixture((frame, send) => {
      const call = async (id: number, name: string, args: object) => {
        const response = await fetch(f.mcpConfig.url, { method: 'POST', headers: f.mcpConfig.headers, body: JSON.stringify({
          jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'oxlyc_canvas_run', arguments: { name, arguments: args } },
        }) });
        return JSON.parse((await response.json()).result.content[0].text);
      };
      void call(1, 'oxlyc_resolve_canvas_request', intent).then(async review => {
        expect(review.status).toBe('ready');
        expect(await call(2, 'oxlyc_organize_canvas', { mode: 'type' })).toEqual(receipt);
        send(update('已移动 21 个节点，2 个节点已锁定。')); complete(frame, send);
      }).catch(error => send({ id: frame.id, error: { message: String(error) } }));
    });
    await runWorkBuddyCanvasTurn({ ...data, message: quote, selectedNodeIds: [] }, deps(f, { createMcpClient: () => mcp }));
    expect(f.requests.some(frame => frame.method === 'session/load')).toBe(true);
    expect(f.args[f.args.indexOf('--append-system-prompt') + 1]).toContain('oxlyc_organize_canvas');
    expect(mcp.callTool.mock.calls).toEqual([['oxlyc_resolve_canvas_request', intent], ['oxlyc_organize_canvas', { mode: 'type' }]]);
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
      expect(catalog.tools.map((tool: { name: string }) => tool.name)).toEqual(['oxlyc_canvas_directory', 'oxlyc_canvas_run']);
      const entry = await call('tools/call', { name: 'oxlyc_canvas_directory', arguments: { tool: 'oxlyc_list_models' } });
      expect(JSON.parse(entry.content[0].text).tools[0].inputSchema.properties.query).toBeDefined();
      const first = await call('tools/call', { name: 'oxlyc_canvas_run', arguments: { name: 'oxlyc_list_models', arguments: {} } });
      expect(JSON.parse(first.content[0].text)).toMatchObject({ total: 226, nextOffset: 20 });
      expect(JSON.parse(first.content[0].text).models).toHaveLength(20);
      const last = await call('tools/call', { name: 'oxlyc_canvas_run', arguments: { name: 'oxlyc_list_models', arguments: { query: 'model-225' } } });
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
    data.nativePermissionMode = 'interactive';
    let promptId: string | number | undefined;
    const f = fixture((frame, send) => { promptId = frame.id; send({ id: promptId, method: 'session/request_permission', params: {
      sessionId: 'native:workbuddy-1', toolCall: { title: 'Run selected Skill script', kind: 'execute', rawInput: { command: 'node script.js' } },
      options: [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'forever', kind: 'allow_always' }, { optionId: 'deny', kind: 'reject_once' }],
    } }); }, (frame, send) => { if (frame.id === promptId && frame.result) { expect(frame.result).toEqual({ outcome: { outcome: 'selected', optionId: approved ? 'once' : 'deny' } }); send(update('permission handled')); complete({ id: promptId }, send); } });
    expect(await runWorkBuddyCanvasTurn(data, deps(f))).toEqual({ text: 'permission handled' });
    expect(data.onApproval).toHaveBeenCalledOnce();
    expect(data.onApproval).toHaveBeenCalledWith(expect.objectContaining({ kind: 'command', description: expect.stringContaining('node script.js') }));
  });

  it('rejects a local file search on a resumed canvas conversation even if an old handler would approve it', async () => {
    const data = input();
    data.onApproval = vi.fn(async () => true);
    await runWorkBuddyCanvasTurn(data, deps(fixture(complete)));
    let promptId: WorkBuddyFrame['id'];
    const f = fixture((frame, send) => {
      promptId = frame.id;
      send({ id: 'command', method: 'session/request_permission', params: { sessionId: 'native:workbuddy-1',
        toolCall: { kind: 'execute', title: 'Bash' }, options: [
          { kind: 'allow_once', optionId: 'allow' }, { kind: 'reject_once', optionId: 'reject' }] } });
    }, (frame, send) => {
      if (frame.id !== 'command') return;
      expect(frame.result).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } });
      send(update('已按画布工具核对')); complete({ id: promptId }, send);
    });
    expect(await runWorkBuddyCanvasTurn(data, deps(f))).toEqual({ text: '已按画布工具核对' });
    expect(data.onApproval).not.toHaveBeenCalled();
    expect(f.args[f.args.indexOf('--tools') + 1]).toBe('');
    expect(f.mcpConfig.includeTools).toEqual(canvasDirectoryTools.map(tool => tool.name));
  });

  it('cancels an outstanding native approval and prompt, reclaims process, and preserves resumable session', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal;
    data.nativePermissionMode = 'interactive';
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

  it('keeps a healthy breakdown running while the model is silent and accepts its eventual reply', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const data = input();
      bindFixtureBreakdownTurn(data);
      let started!: () => void;
      const prompting = new Promise<void>(resolve => { started = resolve; });
      const f = fixture(started);
      const pending = runWorkBuddyCanvasTurn(data, deps(f, { timeoutMs: undefined }));
      await prompting;
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 WorkBuddy') });
      expect(f.child.kill).not.toHaveBeenCalled();
      expect(f.requests.some(frame => frame.method === 'session/cancel')).toBe(false);
      f.send(update('第 4 段已完成。'));
      complete(f.requests.find(frame => frame.method === 'session/prompt')!, f.send);
      await expect(pending).resolves.toEqual({ text: '第 4 段已完成。' });
    } finally { vi.useRealTimers(); }
  });

  it('settles an exited breakdown worker even if inherited pipes never close', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const data = input();
      bindFixtureBreakdownTurn(data);
      let started!: () => void;
      const prompting = new Promise<void>(resolve => { started = resolve; });
      const f = fixture(started);
      const pending = runWorkBuddyCanvasTurn(data, deps(f));
      const rejection = expect(pending).rejects.toThrow('本机进程已退出，未收到完整回复。');
      await prompting;
      Object.assign(f.child, { exitCode: 1 });
      f.child.emit('exit', 1, null);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(f.child.stdout.destroyed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await rejection;
      expect(f.child.stdin.destroyed).toBe(true);
      expect(f.child.stdout.destroyed).toBe(true);
      expect(f.child.stderr.destroyed).toBe(true);
      expect(nativeCanvasSessionStore(data).read()?.nativeThreadId).toBe('native:workbuddy-1');
    } finally { vi.useRealTimers(); }
  });

  it('uses a final frame drained after process exit even when close occurs before its promise resolves', async () => {
    const data = input();
    bindFixtureBreakdownTurn(data);
    const f = fixture((frame, send) => {
      Object.assign(f.child, { exitCode: 0 });
      f.child.emit('exit', 0, null);
      f.child.stdin.emit('error', new Error('EPIPE'));
      send(update('最后一段已完成。'));
      complete(frame, send);
      f.child.emit('close', 0, null);
    });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).resolves.toEqual({ text: '最后一段已完成。' });
  });

  it('reports an unusable transport when stdout closes while the worker is still alive', async () => {
    const data = input();
    const f = fixture(() => { f.child.stdout.destroy(); });
    await expect(runWorkBuddyCanvasTurn(data, deps(f))).rejects.toThrow('本机连接已断开，未收到完整回复。');
    expect(f.child.kill).toHaveBeenCalledOnce();
    Object.assign(f.child, { exitCode: 0 });
    f.child.emit('exit', 0, null);
    expect(f.child.stdin.destroyed).toBe(true);
    expect(f.child.stderr.destroyed).toBe(true);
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
