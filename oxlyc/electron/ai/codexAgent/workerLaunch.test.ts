import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { codexImageInputs, listCodexModels, readCodexModelCatalog, runCodexText } from './workerLaunch';
import { codexTextArgs, type RpcChild, type RpcLaunch } from './rpcClient';

function fixture(onRequest: (request: Record<string, unknown>, send: (frame: unknown) => void) => void) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: () => { child.emit('close', 0); return true; } }) as unknown as RpcChild;
  let input = '';
  const requests: Record<string, unknown>[] = [];
  child.stdin.on('data', chunk => {
    input += chunk.toString(); let end: number;
    while ((end = input.indexOf('\n')) >= 0) {
      const request = JSON.parse(input.slice(0, end)); input = input.slice(end + 1); requests.push(request);
      queueMicrotask(() => onRequest(request, frame => child.stdout.write(JSON.stringify(frame) + '\n')));
    }
  });
  return { requests, child, launch: (() => child) as unknown as RpcLaunch };
}
function reply(request: Record<string, unknown>, send: (frame: unknown) => void) {
  if (request.method === 'initialize') send({ id: request.id, result: {} });
  if (request.method === 'thread/start') {
    const { model, config } = request.params as { model?: string; config?: { model_reasoning_effort?: string } };
    send({ id: request.id, result: { thread: { id: 'thread-fixture' }, model, reasoningEffort: config?.model_reasoning_effort } });
  }
}
describe('Codex public protocol adapter', () => {
  it('keeps advertised modes and never applies a default that the model does not advertise', async () => {
    const f = fixture((request, send) => {
      reply(request, send);
      if (request.method === 'model/list') send({ id: request.id, result: { data: [{ model: 'writer',
        defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'ultra', 'persistent', 'not valid'].map(reasoningEffort => ({ reasoningEffort })),
      }] } });
    });
    const [model] = await listCodexModels('fixture', 1000, f.launch);
    expect(model.supportedReasoningEfforts?.map(e => e.reasoningEffort)).toEqual(['low', 'ultra', 'persistent']);
    expect(model.defaultReasoningEffort).toBeUndefined();
  });
  it('does not submit text when Codex silently changes the requested effort', async () => {
    const f = fixture((request, send) => {
      if (request.method === 'thread/start') send({ id: request.id, result: { thread: { id: 'other' }, reasoningEffort: 'high' } });
      else reply(request, send);
    });
    await expect(runCodexText('fixture', 'test', '', () => {}, new AbortController().signal, 1000,
      { tools: [], required: false }, 'model', f.launch, [], 'low')).rejects.toThrow('未确认所选推理强度');
    expect(f.requests.some(r => r.method === 'turn/start')).toBe(false);
  });
  it('flags a bundled list after an online refresh failure without copying diagnostics', async () => {
    const f = fixture((request, send) => {
      reply(request, send);
      if (request.method === 'model/list') {
        f.child.stderr.write('ERROR failed to refresh ava');
        f.child.stderr.write('ilable models: request timed out private-diagnostic\n');
        send({ id: request.id, result: { data: [{ model: 'fallback' }] } });
      }
    });
    const catalog = await readCodexModelCatalog('fixture', 1000, f.launch);
    expect(catalog.models[0].id).toBe('fallback');
    expect(catalog.warning).toContain('备用列表');
    expect(catalog.warning).not.toContain('private-diagnostic');
  });
  it('extends silent waiting on native reasoning progress without displaying reasoning', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const f = fixture((request, send) => { reply(request, send); if (request.method === 'turn/start') send({ id: request.id, result: {} }); });
    const send = (frame: unknown) => f.child.stdout.write(JSON.stringify(frame) + '\n');
    const text: string[] = [];
    try {
      const running = runCodexText('fixture', 'task', 'role', value => text.push(value), new AbortController().signal, 100,
        { tools: [], required: false }, 'model', f.launch);
      await vi.advanceTimersByTimeAsync(0);
      for (let i = 0; i < 4; i++) {
        await vi.advanceTimersByTimeAsync(80);
        send({ method: 'item/reasoning/summaryTextDelta', params: { delta: 'private reasoning' } });
      }
      expect(text).toEqual([]);
      send({ method: 'item/agentMessage/delta', params: { itemId: 'a', delta: 'done' } });
      send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
      await running; expect(text).toEqual(['done']);
    } finally { vi.useRealTimers(); }
  });
  it('preserves explicit image inputs and refuses implicit local file access', () => {
    expect(codexImageInputs([{ role: 'user', content: [{ type: 'text', text: 'describe' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,fixture' } }] }]))
      .toEqual([{ type: 'image', url: 'data:image/png;base64,fixture' }]);
    expect(() => codexImageInputs([{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'file:///private-file.png' } }] }])).toThrow('图片输入需要');
  });
  it('paginates native model metadata without starting inference', async () => {
    const f = fixture((request, send) => {
      reply(request, send);
      if (request.method === 'model/list') {
        const params = request.params as { cursor?: string };
        send({ id: request.id, result: params.cursor ? { data: [{ model: 'b', displayName: 'B' }], nextCursor: null }
          : { data: [{ model: 'a', displayName: 'A', isDefault: true, defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Fast' }, { reasoningEffort: 'high' }] }], nextCursor: 'page-2' } });
      }
    });
    expect(await listCodexModels('fixture', 1000, f.launch)).toMatchObject([{ id: 'a', isDefault: true, defaultReasoningEffort: 'low', supportedReasoningEfforts: [{ reasoningEffort: 'low', description: 'Fast' }, { reasoningEffort: 'high' }] }, { id: 'b' }]);
    expect(f.requests.some(request => request.method === 'turn/start')).toBe(false);
  });
  it('passes the selected model and instructions, streams each message once, and creates an isolated ephemeral session', async () => {
    const f = fixture((request, send) => {
      reply(request, send);
      if (request.method === 'turn/start') {
        send({ id: request.id, result: {} });
        send({ method: 'item/agentMessage/delta', params: { itemId: 'answer', delta: 'hello' } });
        send({ method: 'item/completed', params: { item: { id: 'answer', type: 'agentMessage', text: 'hello' } } });
        send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
      }
    });
    let text = '';
    await runCodexText('fixture', 'question', 'role instruction', value => { text += value; }, new AbortController().signal, 1000, { tools: [], required: false }, 'chosen-model', f.launch, [], 'high');
    expect(text).toBe('hello');
    expect(f.requests.find(request => request.method === 'thread/start')?.params).toMatchObject({ model: 'chosen-model',
      config: { model_reasoning_effort: 'high' }, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: 'role instruction', dynamicTools: [] });
    expect(codexTextArgs()).toContain('forced_login_method="chatgpt"');
    expect(codexTextArgs()).toContain('mcp_servers={}');
    expect(f.requests.find(request => request.method === 'turn/start')?.params).toMatchObject({ effort: 'high' });
  });
  it('captures a real dynamic tool proposal without executing it or inventing a tool result', async () => {
    const f = fixture((request, send) => {
      reply(request, send);
      if (request.method === 'turn/start') {
        send({ id: request.id, result: {} });
        send({ id: 100, method: 'item/tool/call', params: { callId: 'call-native', namespace: null, tool: 'lookup', arguments: { query: 'x' } } });
      }
    });
    const call = await runCodexText('fixture', 'lookup x', '', () => undefined, new AbortController().signal, 1000,
      { tools: [{ type: 'function', function: { name: 'lookup' } }], required: true }, 'chosen-model', f.launch);
    expect(call).toEqual({ id: 'call-native', type: 'function', function: { name: 'lookup', arguments: '{"query":"x"}' } });
    expect(f.requests.some(request => request.id === 100)).toBe(false);
  });
  it('rejects unsolicited local operations and preserves native model access errors', async () => {
    const f = fixture((request, send) => {
      reply(request, send);
      if (request.method === 'turn/start') send({ id: 100, method: 'item/commandExecution/requestApproval', params: {} });
    });
    await expect(runCodexText('fixture', 'question', '', () => undefined, new AbortController().signal, 1000,
      { tools: [], required: false }, undefined, f.launch)).rejects.toThrow('本次不支持的本机操作');
    const denied = fixture((request, send) => {
      reply(request, send);
      if (request.method === 'turn/start') send({ id: request.id, error: { message: 'model access denied' } });
    });
    await expect(runCodexText('fixture', 'question', '', () => undefined, new AbortController().signal, 1000,
      { tools: [], required: false }, 'unavailable', denied.launch)).rejects.toThrow('model access denied');
  });
  it('stops the child when the caller cancels or the protocol stalls', async () => {
    const f = fixture(reply), abort = new AbortController();
    const running = runCodexText('fixture', 'question', '', () => undefined, abort.signal, 1000, { tools: [], required: false }, undefined, f.launch);
    abort.abort(); await expect(running).rejects.toThrow('已取消');
    const stalled = fixture(() => undefined);
    await expect(listCodexModels('fixture', 30, stalled.launch)).rejects.toThrow('请求已结束');
  });
});
