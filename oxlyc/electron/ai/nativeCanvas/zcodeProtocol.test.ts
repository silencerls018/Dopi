import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import type { RpcLaunch } from '../codexAgent/rpcClient';
import type { AcpFrame, AcpJson } from './acpRpc';
import { probeZCodeSession, runZCodeProtocol, type ZCodeProtocolInput } from './zcodeProtocol';

const selected = { providerId: 'local', modelId: 'model-a' };
const sessionId = 'sess_test';
const server = { type: 'http' as const, name: 'canvas', url: 'http://127.0.0.1:1010/mcp', headers: [] };

function fixture(rejectStop = false) {
  const signal = new AbortController();
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
    stderr: new PassThrough(), kill: vi.fn(), exitCode: null, signalCode: null });
  const requests: AcpFrame[] = [];
  const model = { ...selected, options: { reasoningLevel: 'enabled' } };
  const snapshot = {
    session: { sessionId, workspace: { workspaceKey: 'canvas', workspacePath: process.cwd() }, mode: 'build' },
    settings: { model: { current: model, available: [{ ref: selected, reasoning: {
      defaultLevel: 'enabled', levels: [{ value: 'enabled' }, { value: 'disabled' }],
    } }] } },
  };
  const emit = (frame: AcpFrame) => child.stdout.write(JSON.stringify(frame) + '\n');
  const event = (type: string, payload: AcpJson, extra?: AcpJson) => emit({ method: 'session/event',
    params: { sessionId, turnId: 'turn', type, payload, ...extra } });
  const send = (type = 'success', response = '成品') => event('turn.completed', { response, resultType: type,
    usage: { inputTokens: 2, outputTokens: 3, cacheReadTokens: 1 } });
  const onPrompt = vi.fn(() => { send(); });
  const launch = vi.fn(() => child) as unknown as RpcLaunch;
  const input: ZCodeProtocolInput = {
    launch, command: 'node', args: ['entry', 'app-server', '--stdio'], env: {}, cwd: process.cwd(), workspaceKey: 'canvas',
    model: selected, signal: signal.signal, message: '内容', mcpServers: [server], toolNames: ['read'],
    onEvent: vi.fn(), onSession: vi.fn(), onSubmitted: vi.fn(), onApproval: vi.fn(async () => false),
  };
  child.stdin.on('data', chunk => {
    const frame: AcpFrame = JSON.parse(String(chunk));
    requests.push(frame);
    const { method, id, params } = frame;
    if (!method) return;
    if (method === 'runtime/capabilities') {
      emit({ method: 'session/requestRuntimePreferences', id: 'prefs' });
      emit({ method: 'interaction/requestOfficialMcpAuthHeaders', id: 'auth' });
      emit({ id, result: {} });
    } else if (method === 'session/create' || method === 'session/resume') {
      emit({ id, result: snapshot });
    } else if (method === 'session/subscribe') emit({ id, result: { sessionId, events: [] } });
    else if (method === 'session/send') {
      emit({ id, result: { accepted: true, sessionId } });
      event('turn.started', { inputId: params?.inputId });
      onPrompt();
    } else if (method === 'session/setModel') {
      snapshot.settings.model.current = params!.model as typeof model;
      emit({ id, result: snapshot });
    } else if (method === 'session/stop') emit(rejectStop ? { id, error: { message: 'stop failed' } } : { id, result: {} });
    else emit({ id, error: { message: 'unknown method' } });
  });
  return { signal, child, input, launch, requests, snapshot, onPrompt, send, event, emit };
}

it('uses strict ZCode envelopes, attaches only the scoped relay, and accepts events for this turn only', async () => {
  const f = fixture();
  f.onPrompt.mockImplementation(() => {
    f.event('turn.completed', { response: 'old', resultType: 'success' }, { turnId: 'old' });
    f.event('turn.completed', { response: 'other', resultType: 'success' }, { sessionId: 'other' });
    f.event('model.streaming', { kind: 'reasoning_delta', delta: 'private' });
    f.event('model.streaming', { kind: 'text_delta', delta: '成' });
    f.event('model.streaming', { kind: 'text_delta', delta: '品' });
    f.send();
  });
  await expect(runZCodeProtocol(f.input)).resolves.toEqual({ text: '成品',
    usage: { promptTokens: 2, completionTokens: 3, totalTokens: 5, cachedPromptTokens: 1 } });
  expect(f.requests.every(frame => !('jsonrpc' in frame))).toBe(true);
  expect(f.requests.find(frame => frame.id === 'auth')?.result).toEqual({ ok: false, reason: 'official_auth_unavailable' });
  expect(f.requests.find(frame => frame.method === 'session/create')?.params).toMatchObject({
    mode: 'build', toolAllowlist: ['mcp__canvas__read'], mcpServers: [{ ...server, alwaysLoad: true, protocolVersion: 'legacy' }],
  });
  expect(f.requests.find(frame => frame.method === 'session/send')?.params?.modelSelection)
    .toEqual({ ...selected, options: { reasoningLevel: 'enabled' } });
  expect(f.input.onSession).toHaveBeenCalledWith(sessionId);
  expect(f.input.onSubmitted).toHaveBeenCalledTimes(1);
  expect(vi.mocked(f.input.onEvent).mock.calls.map(([event]) => event).filter(event => event.type === 'content-delta'))
    .toEqual([{ type: 'content-delta', delta: '成' }, { type: 'content-delta', delta: '品' }]);
  expect(f.child.kill).toHaveBeenCalledTimes(1);
});

it('resumes only the expected workspace, refreshes tools, and updates reasoning without persisting global defaults', async () => {
  const f = fixture();
  await runZCodeProtocol({ ...f.input, sessionId, thoughtLevel: 'disabled' });
  expect(f.requests.find(frame => frame.method === 'session/resume')?.params)
    .toMatchObject({ sessionId, toolAllowlist: ['mcp__canvas__read'] });
  expect(f.requests.find(frame => frame.method === 'session/setModel')?.params)
    .toMatchObject({ model: { options: { reasoningLevel: 'disabled' } }, persistAsWorkspaceLastUsed: false });
  const mismatch = fixture();
  mismatch.snapshot.session.workspace.workspaceKey = 'another';
  await expect(runZCodeProtocol({ ...mismatch.input, sessionId })).rejects.toThrow('不匹配');
  expect(mismatch.onPrompt).not.toHaveBeenCalled();
});

it('probes without a turn and never submits on relay failure or an unsupported account plan', async () => {
  const f = fixture();
  await probeZCodeSession(f.input);
  expect(f.requests.find(frame => frame.method === 'session/create')?.params)
    .toMatchObject({ persistence: 'deferred', mcpServers: [], toolAllowlist: [] });
  expect(f.onPrompt).not.toHaveBeenCalled();
  const failed = fixture();
  await expect(runZCodeProtocol({ ...failed.input, beforeSend: async () => { throw Error('relay'); } })).rejects.toThrow('relay');
  expect(failed.onPrompt).not.toHaveBeenCalled();
  const unsupported = fixture();
  await expect(runZCodeProtocol({ ...unsupported.input, model: { ...selected, providerId: 'account:bigmodel-start-plan' } }))
    .rejects.toThrow('体验套餐');
  expect(unsupported.launch).not.toHaveBeenCalled();
});

it('refuses a stale reasoning level before a permissive server can echo the unadvertised value', async () => {
  const f = fixture();
  await expect(runZCodeProtocol({ ...f.input, sessionId, model: { ...selected, options: { reasoningLevel: 'max' } } }))
    .rejects.toThrow('不支持推理强度');
  expect(f.requests.some(frame => frame.method === 'session/setModel')).toBe(false);
  expect(f.onPrompt).not.toHaveBeenCalled();
});

it('never sends to a stale default after the selected model has been removed from ZCode', async () => {
  const f = fixture();
  f.snapshot.settings.model.available.length = 0;
  await expect(runZCodeProtocol({ ...f.input, sessionId })).rejects.toThrow('请刷新模型列表');
  expect(f.onPrompt).not.toHaveBeenCalled();
  expect(f.input.onSubmitted).not.toHaveBeenCalled();
});

it('asks once for a scoped tool, denies unrelated tools, and stops the native session on cancellation', async () => {
  const f = fixture();
  f.onPrompt.mockImplementation(() => {
    const request = { sessionId, turnId: 'turn', requestId: 'confirm', toolName: 'mcp__canvas__read', input: {} };
    f.emit({ method: 'interaction/requestPermission', id: 'one', params: request });
    f.emit({ method: 'interaction/requestPermission', id: 'repeat', params: request });
    f.emit({ method: 'interaction/requestPermission', id: 'extra', params: { ...request, toolName: 'Bash', requestId: 'another' } });
  });
  f.input.onApproval = vi.fn(async () => true);
  const result = runZCodeProtocol(f.input);
  await vi.waitFor(() => expect(f.requests.find(frame => frame.id === 'one')?.result?.decision).toBe('allow'));
  expect(f.input.onApproval).toHaveBeenCalledTimes(1);
  for (const id of ['repeat', 'extra']) expect(f.requests.find(frame => frame.id === id)?.result?.decision).toBe('deny');
  f.signal.abort();
  await expect(result).rejects.toThrow('已停止');
  expect(f.requests.find(frame => frame.method === 'session/stop')?.params).toEqual({ sessionId });
});

it('does not report a confirmed cancellation if session/stop fails', async () => {
  const f = fixture(true);
  f.onPrompt.mockImplementation(() => {});
  const result = runZCodeProtocol(f.input);
  await vi.waitFor(() => expect(f.input.onSubmitted).toHaveBeenCalledOnce());
  f.signal.abort();
  await expect(result).rejects.toThrow('未确认停止');
  expect(f.requests.filter(frame => frame.method === 'session/send')).toHaveLength(1);
});

it('only passes scoped relay reads for the live session, exact turn and a single request', async () => {
  const f = fixture();
  const request = { sessionId, turnId: 'turn', requestId: 'confirm', toolName: 'mcp__canvas__read', input: { path: '.' } };
  f.onPrompt.mockImplementation(() => {
    const ask = (id: string, overrides: AcpJson = {}) => f.emit({ method: 'interaction/requestPermission', id,
      params: { ...request, requestId: id, ...overrides } });
    ask('read');
    ask('repeat', { requestId: 'read' });
    ask('unknown', { toolName: 'mcp__other__read' });
    ask('native', { toolName: 'Bash' });
    ask('different', { turnId: 'previous' });
    ask('missing', { turnId: undefined });
    ask('session', { sessionId: 'other' });
  });
  const allowsRelayOperation = vi.fn(() => true);
  const running = runZCodeProtocol({ ...f.input, allowsRelayOperation });
  try {
    await vi.waitFor(() => expect(f.requests.find(frame => frame.id === 'read')?.result?.decision).toBe('allow'));
    expect(allowsRelayOperation).toHaveBeenCalledExactlyOnceWith(request.toolName, request.input);
    expect(f.input.onApproval).not.toHaveBeenCalled();
    for (const id of ['repeat', 'unknown', 'native', 'different', 'missing', 'session'])
      expect(f.requests.find(frame => frame.id === id)?.result?.decision).toBe('deny');
  } finally { f.send(); await running; }
});

it('discards empty replies and filters secrets in native error reports', async () => {
  const empty = fixture();
  empty.onPrompt.mockImplementation(() => { empty.send('success', '  '); });
  await expect(runZCodeProtocol(empty.input)).rejects.toThrow('未返回回复正文');
  const failed = fixture();
  failed.onPrompt.mockImplementation(() => {
    failed.event('turn.failed', { error: { message: 'refused Bearer fixture-token' } });
  });
  await expect(runZCodeProtocol(failed.input)).rejects.toThrow('refused Bearer [redacted]');
});

it('stops waiting when ZCode reports failed admission after accepting a turn', async () => {
  const f = fixture();
  f.onPrompt.mockImplementation(() => {
    f.emit({ method: 'state.updated', params: { type: 'state.updated', sessionId, reason: 'prompt_failed' } });
  });
  await expect(runZCodeProtocol(f.input)).rejects.toThrow('未能执行');
});
