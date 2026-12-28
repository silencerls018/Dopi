import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { traeDesktopExtensionSource, traeDesktopRendererSource } from './traeDesktopSource';
import { EventEmitter } from 'node:events';

// The in-memory vendor protocol fixture intentionally accepts changing native response shapes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Frame = Record<string, any>;
function fixture(options: { loggedIn?: boolean; nativeProject?: string; windowId?: number; minimizeFails?: boolean;
  version?: string; rejectEffort?: boolean; missingLoginApi?: boolean } = {}) {
  const frames: Frame[] = [], requests: Frame[] = [];
  const socketRef: { current?: FakeSocket } = {};
  let subscription: Frame | undefined;
  class FakeSocket {
    readyState = 1; handlers = new Map<string, Array<(value: Frame) => unknown>>();
    constructor() { socketRef.current = this; queueMicrotask(() => this.emit('open', {})); }
    addEventListener(name: string, callback: (value: Frame) => unknown) { this.handlers.set(name, [...this.handlers.get(name) || [], callback]); }
    send(value: string) { frames.push(JSON.parse(value)); }
    emit(name: string, value: Frame) { for (const handler of this.handlers.get(name) || []) void handler(value); }
  }
  const client = { async request(request: Frame) {
    requests.push(request);
    if (request.method === 'model_list') return { code: 0, data: { model_list: [{ name: 'Live', config_source: 1, status: true, ak: 'never-export-key',
      reasoning_effort_config: { support_thinking: true, options: ['low', 'high'], default_level: 'high' } }] } };
    if (request.method === 'get_or_create_project_v2') return { code: 0, data: { code: 0, data: { project_id: 'project-owned' } } };
    if (request.service === 'agent' && request.method === 'create') return { code: 0, data: { agent_id: 'agent-owned' } };
    return { code: 0, data: {} };
  }, requestForStream(request: Frame) { requests.push(request); return { subscribe(value: Frame) { subscription = value; }, cancel: vi.fn() }; } };
  const nativeWindow = { windowId: options.windowId ?? 42, minimizeWindow: vi.fn(async (_target: { targetWindowId: number }) => { if (options.minimizeFails) throw new Error('Window unavailable'); }), setBackgroundThrottling: vi.fn(async (_enabled: boolean) => undefined) };
  const container = { isInitialized: () => true, resolveOrUndefined: (id: string) => id === 'nativeHostService' ? nativeWindow : id === 'IICubeAiChatConnectionService' ? { getDefaultClient: async () => client }
    : id === 'IICubeAuthService' && !options.missingLoginApi ? { getCurrentLoginStatusSync: () => options.loggedIn === false ? 'not-login' : 'trae' } : undefined };
  const api = { project: { async createProject(data: Frame) { requests.push({ method: 'createProject', data }); return { code: 0, data: { local_project_id: 'project-owned' } }; } }, chat: {
    async createSession(data: Frame) { requests.push({ method: 'createSession', data }); return { code: 0, data: { chat_session_id: 'session-owned' } }; },
    async getSession(data: Frame) { requests.push({ method: 'getSession', data }); return { code: 0, data: { chat_session_id: 'session-owned', local_project_id: options.nativeProject || 'project-owned', status: 5 } }; },
    async sendMessage(data: Frame) { requests.push({ method: 'sendMessage', data }); return { code: 0, data: { message_id: 'user-owned' } }; },
    async subscribe(sessionId: string, _options: unknown, params: Frame) { requests.push({ method: 'subscribe', sessionId, params });
      const stream = { onEvent(callback: unknown) { subscription = { ...subscription, onEvent: callback }; return stream; }, onComplete(callback: unknown) { subscription = { ...subscription, onComplete: callback }; return stream; }, onError(callback: unknown) { subscription = { ...subscription, onError: callback }; return stream; }, cancel: vi.fn() }; return stream; },
    async sendUserDecision(data: Frame) { requests.push({ method: 'sendUserDecision', data }); return { code: 0 }; },
    async stopSession(data: Frame) { requests.push({ method: 'stopSession', data }); return { code: 0 }; },
    async getMessages(data: Frame) { requests.push({ method: 'getMessages', data }); return { code: 0, data: { items: [{ role: 'user', message_id: 'pending-user' }] } }; },
  } };
  const [containerId, serviceId, apiId, modelId] = options.version === '3.4.44' ? [249091, 257216, 858240, 935960] : [49091, 57216, 58240, 35960];
  const fixtureModule = { __webpack_require__: (id: number) => id === containerId ? { m: { getInstance: () => container } }
    : id === serviceId ? { mc: { getInstance: () => ({ resolve: () => ({ getClient: () => api }) }) } } : id === apiId ? { u: Symbol('API') }
      : id === 294050 ? { VZ: () => ['none', 'high'], qz: () => 'high' }
      : id === modelId ? { j: (model: Frame, _name: string, effort: string) => ({
        config_name: model.name, reasoning_effort_level: options.rejectEffort ? 'high' : effort }) } : {} };
  const source = traeDesktopRendererSource('ws://127.0.0.1:1/test', 'C:/isolated', options.version).replace("await import('@byted-icube/ai-modules-chat/dist/index.mjs')", 'globalThis.fixtureModule');
  vm.runInNewContext(source, { WebSocket: FakeSocket, fixtureModule, queueMicrotask, document: { visibilityState: 'hidden', hasFocus: () => false } });
  let serial = 0;
  return { frames, requests, client, api, nativeWindow, get subscription() { return subscription; },
    async call(method: string, params: Frame = {}) {
      await vi.waitFor(() => expect(frames.some(frame => frame.ready)).toBe(true));
      const id = ++serial; socketRef.current!.emit('message', { data: JSON.stringify({ id, method, params }) });
      await vi.waitFor(() => expect(frames.some(frame => frame.id === id)).toBe(true));
      return frames.find(frame => frame.id === id)!;
    } };
}
describe('TRAE companion native protocol boundary', () => {
  it('distinguishes a missing login interface from a valid signed-out client', async () => {
    const f = fixture({ missingLoginApi: true, version: '3.4.44' });
    await vi.waitFor(() => expect(f.frames).toContainEqual({ ready: true, compatible: false, reason: 'login-unavailable' }));
    expect(f.requests).toHaveLength(0);
  });
  it.each([['3.4.18', 'low'], ['3.4.44', 'none']])('checks %s effort in native custom_model before creating an agent', async (version, effort) => {
    const f = fixture({ version });
    const model = (await f.call('models')).result.models[0];
    expect(model.reasoning_effort_config.options).toEqual([effort, 'high']);
    await f.call('create');
    const params = { sessionId: 'session-owned', modelId: model.id, effort, message: 'hello' };
    await f.call('prompt', params);
    expect(f.requests.find(request => request.method === 'sendMessage')?.data.custom_model.reasoning_effort_level).toBe(effort);
    const fail = fixture({ version, rejectEffort: true });
    expect((await fail.call('models')).result.models[0].reasoning_effort_config.options).toEqual(['high']);
    await fail.call('create');
    expect((await fail.call('prompt', params)).error).toBeTruthy();
    expect(fail.requests.some(request => request.method === 'sendMessage' || request.service === 'agent')).toBe(false);
  });
  it('minimizes only its own window once, keeps background replies unthrottled, and parks idle work', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    expect(f.nativeWindow.minimizeWindow).toHaveBeenCalledExactlyOnceWith({ targetWindowId: 42 });
    expect((await f.call('windowState')).result).toEqual({ windowId: 42, visibility: 'hidden', focused: false });
    expect(f.nativeWindow.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
    await f.call('releaseTurn');
    expect(f.nativeWindow.setBackgroundThrottling).toHaveBeenLastCalledWith(true);
    await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Background' });
    expect(f.nativeWindow.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
    f.subscription!.onEvent({ event: 'text_message', data: { content: 'Still responding' } });
    expect(f.frames.at(-1)).toMatchObject({ event: 'text_message', data: { content: 'Still responding' } });
    await f.call('releaseTurn');
    expect(f.nativeWindow.setBackgroundThrottling).toHaveBeenLastCalledWith(true);
    expect(f.nativeWindow.minimizeWindow).toHaveBeenCalledTimes(1);
  });
  it('rejects missing window ownership or failed minimize instead of claiming a background connection', async () => {
    for (const options of [{ windowId: 0 }, { minimizeFails: true }]) {
      const f = fixture(options);
      await vi.waitFor(() => expect(f.frames).toContainEqual({ ready: true, compatible: false }));
      expect(f.requests).toHaveLength(0);
      if (options.windowId === 0) expect(f.nativeWindow.minimizeWindow).not.toHaveBeenCalled();
    }
  });
  it('reuses the same native session with new turn instructions and ignores old subscription callbacks', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'First', instructions: 'Skill A', serverId: 'mcp-first' });
    const old = f.subscription!;
    old.onEvent({ event: 'done', data: { status: 'completed', reply_to_message_id: 'user-owned' } });
    expect((await f.call('releaseTurn')).result.released).toBe(true);
    expect((await f.call('bind', { sessionId: 'session-owned' })).result.sessionId).toBe('session-owned');
    expect((await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Second', instructions: 'Skill B', serverId: 'mcp-second' })).result.started).toBe(true);
    const before = f.frames.length;
    old.onEvent({ event: 'done', data: { status: 'completed', reply_to_message_id: 'user-owned' } });
    old.onComplete(); old.onError(new Error('late'));
    expect(f.frames).toHaveLength(before);
    f.subscription!.onEvent({ event: 'text_message', data: { content: 'Current' } });
    expect(f.frames.at(-1)).toMatchObject({ event: 'text_message', data: { content: 'Current' } });
    expect(f.requests.filter(request => request.method === 'createSession')).toHaveLength(1);
    expect(f.requests.filter(request => request.method === 'sendMessage').map(request => request.data.chat_session_id)).toEqual(['session-owned', 'session-owned']);
    const agents = f.requests.filter(request => request.service === 'agent' && request.method === 'create');
    expect(agents.map(request => request.data.prompt)).toEqual(['Skill A', 'Skill B']);
    expect(agents[1].data.mcp_list).toEqual([{ name: 'mcp-second', type_: 'Whitelist', disabled_tools: [] }]);
    expect((await f.call('releaseTurn')).result.released).toBe(true);
    expect(f.requests.filter(request => request.service === 'agent' && request.method === 'delete')).toHaveLength(2);
  });
  it('does not reopen turn submission after incomplete cleanup', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'First' });
    f.api.chat.stopSession = async () => { throw new Error('offline'); };
    expect((await f.call('releaseTurn')).result.released).toBe(false);
    expect((await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Must not send' })).error).toBeTruthy();
    expect(f.requests.filter(request => request.method === 'sendMessage')).toHaveLength(1);
  });
  it('reports actual logged-out state without requesting a static catalog', async () => {
    const f = fixture({ loggedIn: false }); expect((await f.call('models')).result).toEqual({ loggedIn: false, models: [] }); expect(f.requests).toHaveLength(0);
  });
  it('exports only public model metadata, never native model credentials', async () => {
    const f = fixture(); expect((await f.call('models')).result.models).toHaveLength(1); expect(JSON.stringify(f.frames)).not.toContain('never-export-key');
  });
  it('binds native project context at creation and verifies project membership on resume', async () => {
    const f = fixture(); expect((await f.call('create')).result.sessionId).toBe('session-owned');
    expect(f.requests.find(request => request.method === 'createSession')?.data.local_project_id).toBe('project-owned');
    expect((await f.call('bind', { sessionId: 'session-owned' })).result.sessionId).toBe('session-owned');
    const wrong = fixture({ nativeProject: 'other-project' }); expect((await wrong.call('bind', { sessionId: 'session-owned' })).error).toBeTruthy();
    await wrong.call('stop', { sessionId: 'session-owned' }); expect(wrong.requests.some(request => request.method === 'stopSession')).toBe(false);
  });
  it('does not send to or stop a session outside this companion', async () => {
    const f = fixture(); expect((await f.call('prompt', { sessionId: 'foreign' })).error).toBeTruthy();
    expect((await f.call('stop', { sessionId: 'foreign' })).error).toBeTruthy(); expect(f.requests).toHaveLength(0);
  });
  it('retains native stream completion and filters reasoning fields before crossing the bridge', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', agentId: 'own-agent', messageId: 'turn-owned', message: 'Hello', instructions: 'Scope', serverId: 'own-mcp' });
    f.subscription!.onEvent({ event: 'plan_item', data: { id: 'p', thought: 'private-reasoning', reasoning_content: 'private-reasoning', tool_call_info: { name: 'finish', params: { summary: 'Hello' } } } });
    f.subscription!.onEvent({ event: 'done', data: { status: 'completed', reply_to_message_id: 'user-old' } });
    expect(f.frames.some(frame => frame.event === 'done')).toBe(false);
    f.subscription!.onEvent({ event: 'done', data: { status: 'completed', reply_to_message_id: 'user-owned' } });
    expect(JSON.stringify(f.frames)).not.toContain('private-reasoning'); expect(f.frames.some(frame => frame.event === 'done' && frame.data.status === 'completed')).toBe(true);
    const agent = f.requests.find(request => request.service === 'agent' && request.method === 'create')!;
    expect(agent.data.built_in_tool_list).toEqual([]); expect(agent.data.mcp_list).toEqual([{ name: 'own-mcp', type_: 'Whitelist', disabled_tools: [] }]);
    expect(f.requests.find(request => request.method === 'sendMessage')?.data).toMatchObject({ agent_id: 'agent-owned', permission_profile_id: 'manual_approval' });
    expect(f.requests.find(request => request.method === 'subscribe')?.params).toEqual({ reply_to_message_id: 'user-owned' });
    await f.call('release'); expect(f.requests.find(request => request.service === 'agent' && request.method === 'delete')?.data).toEqual({ agent_id: 'agent-owned' });
  });
  it('stops the backend after stream failure even when its subscription has been removed', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Hello', instructions: 'Scope' });
    f.subscription!.onError(new Error('disconnected')); await f.call('release');
    expect(f.requests.find(request => request.method === 'stopSession')?.data).toEqual({ chat_session_id: 'session-owned', user_message_id: 'user-owned' });
  });
  it('cleans a late-created native agent without dispatching a prompt after cancellation', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    const original = f.client.request; let finish!: (value: Frame) => void;
    f.client.request = async request => request.service === 'agent' && request.method === 'create' ? new Promise(resolve => { finish = resolve; }) : original(request);
    const submitting = f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Hello', instructions: 'Scope' });
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const releasing = f.call('release'); await Promise.resolve();
    finish({ code: 0, data: { agent_id: 'agent-late' } });
    expect((await submitting).error).toBeTruthy(); expect((await releasing).result.released).toBe(true);
    expect(f.requests.some(request => request.method === 'sendMessage')).toBe(false);
    expect(f.requests.find(request => request.method === 'delete')?.data).toEqual({ agent_id: 'agent-late' });
  });
  it('stops a late send acknowledgment by its actual ID and never subscribes after release', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    let finish!: (value: { code: number; data: { message_id: string } }) => void;
    f.api.chat.sendMessage = async data => { f.requests.push({ method: 'sendMessage', data }); return new Promise(resolve => { finish = resolve; }); };
    const submitting = f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Hello', instructions: 'Scope' });
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const releasing = f.call('release');
    await vi.waitFor(() => expect(f.requests.some(request => request.method === 'stopSession')).toBe(true));
    finish({ code: 0, data: { message_id: 'actual-late-user' } });
    expect((await submitting).error).toBeTruthy(); expect((await releasing).result.released).toBe(true);
    expect(f.requests.some(request => request.method === 'subscribe')).toBe(false);
    expect(f.requests.filter(request => request.method === 'stopSession').at(-1)?.data).toEqual({ chat_session_id: 'session-owned', user_message_id: 'actual-late-user' });
  });
  it('reports incomplete cleanup when native stopping repeatedly fails', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Hello', instructions: 'Scope' });
    f.api.chat.stopSession = async data => { f.requests.push({ method: 'stopSession', data }); throw new Error('offline'); };
    const result = (await f.call('release')).result;
    expect(result).toMatchObject({ released: false, pendingSessions: ['session-owned'] });
    expect(f.requests.filter(request => request.method === 'stopSession')).toHaveLength(2);
    expect(f.frames.some(frame => frame.event === 'native_stop')).toBe(false);
  });
  it('does not treat an accepted stop request as a completed stop', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Hello', instructions: 'Scope' });
    f.api.chat.getSession = async data => { f.requests.push({ method: 'getSession', data }); return { code: 0, data: { chat_session_id: 'session-owned', local_project_id: 'project-owned', status: 10 } }; };
    expect((await f.call('release')).result).toMatchObject({ released: false, pendingSessions: ['session-owned'] });
    expect(f.frames.filter(frame => frame.event === 'native_stop').every(frame => frame.data.acknowledged && !frame.data.confirmed)).toBe(true);
  });
  it('reports incomplete cleanup if its own native agent could not be deleted', async () => {
    const f = fixture(); await f.call('models'); await f.call('create');
    await f.call('prompt', { sessionId: 'session-owned', modelId: '1|-|Live', message: 'Hello', instructions: 'Scope' });
    const original = f.client.request;
    f.client.request = async request => request.service === 'agent' && request.method === 'delete' ? { code: 500, data: {} } : original(request);
    expect((await f.call('release')).result).toMatchObject({ released: false, pendingAgents: 1 });
  });
  it('recovers only its bound session and checks terminal state after a precise native stop', async () => {
    const f = fixture(); await f.call('bind', { sessionId: 'session-owned' });
    expect((await f.call('recover', { sessionId: 'foreign' })).error).toBeTruthy();
    expect((await f.call('recover', { sessionId: 'session-owned' })).result).toMatchObject({ recovered: true, status: 5 });
    let state = 3;
    f.api.chat.getSession = async data => { f.requests.push({ method: 'getSession', data }); return { code: 0, data: { chat_session_id: 'session-owned', local_project_id: 'project-owned', status: state } }; };
    expect((await f.call('recover', { sessionId: 'session-owned' })).result).toMatchObject({ recovered: false, status: 3 });
    f.api.chat.stopSession = async data => { f.requests.push({ method: 'stopSession', data }); state = 4; return { code: 0 }; };
    expect((await f.call('recover', { sessionId: 'session-owned' })).result).toMatchObject({ recovered: true, status: 4 });
    expect(f.requests.filter(request => request.method === 'stopSession').every(request => request.data.chat_session_id === 'session-owned')).toBe(true);
    expect(f.requests.filter(request => request.method === 'stopSession').every(request => request.data.user_message_id === 'pending-user')).toBe(true);
  });
  it.each([false, true])('selects the newest indexed user message even when response order is reversed=%s', async reverse => {
    const f = fixture(); await f.call('bind', { sessionId: 'session-owned' });
    let status = 3;
    f.api.chat.getSession = async () => ({ code: 0, data: { chat_session_id: 'session-owned', local_project_id: 'project-owned', status } });
    const items = [{ role: 'user', message_id: 'old-user', message_index: 1 }, { role: 'user', message_id: 'latest-user', message_index: 3 }];
    f.api.chat.getMessages = async () => ({ code: 0, data: { items: reverse ? [...items].reverse() : items } });
    f.api.chat.stopSession = async data => { f.requests.push({ method: 'stopSession', data }); status = 4; return { code: 0 }; };
    expect((await f.call('recover', { sessionId: 'session-owned' })).result.recovered).toBe(true);
    expect(f.requests.filter(request => request.method === 'stopSession').map(request => request.data.user_message_id)).toEqual(['latest-user']);
  });
});

describe('TRAE persistent companion MCP registrations', () => {
  async function extensionFixture() {
    const frames: Frame[] = [], disposals: string[] = [];
    const socketRef: { current?: EventEmitter } = {};
    class Socket extends EventEmitter {
      readyState = 1;
      constructor() { super(); socketRef.current = this; queueMicrotask(() => this.emit('open')); }
      send(value: string) { frames.push(JSON.parse(value)); }
      close() { this.emit('close'); }
    }
    const vscode = { commands: { executeCommand: vi.fn(async () => {}) }, icube: { defineComponent: vi.fn(async () => {}) },
      trae: { registerMcpServerDefinition: vi.fn(async (id: string) => ({ dispose: () => { disposals.push(id); } })) } };
    const exported = {} as { activate(context: { subscriptions: unknown[] }): Promise<void> };
    vm.runInNewContext(traeDesktopExtensionSource('ws://127.0.0.1/test', 'fixture-ws', ''), {
      exports: exported, require: (id: string) => id === 'vscode' ? vscode : Socket,
    });
    await exported.activate({ subscriptions: [] });
    let serial = 0;
    return { vscode, disposals, async call(method: string, params: Frame = {}) {
      const id = ++serial; socketRef.current!.emit('message', Buffer.from(JSON.stringify({ id, method, params })));
      await vi.waitFor(() => expect(frames.some(frame => frame.id === id)).toBe(true));
      return frames.find(frame => frame.id === id)!;
    } };
  }
  it('disposes only owned per-turn servers while keeping the companion window open', async () => {
    const f = await extensionFixture();
    await f.call('registerMcp', { id: 'oxlyc-first', url: 'http://127.0.0.1:1234/mcp' });
    expect((await f.call('releaseMcp')).result.released).toBe(true);
    expect(f.disposals).toEqual(['oxlyc-first']); expect(f.vscode.commands.executeCommand).not.toHaveBeenCalled();
    await f.call('registerMcp', { id: 'oxlyc-second', url: 'http://127.0.0.1:1235/mcp' });
    await f.call('releaseMcp'); expect(f.disposals).toEqual(['oxlyc-first', 'oxlyc-second']);
  });
  it('revokes a late registration from an already-released turn', async () => {
    const f = await extensionFixture(); let complete!: (value: { dispose(): void }) => void;
    f.vscode.trae.registerMcpServerDefinition.mockImplementationOnce(async () => new Promise(resolve => { complete = resolve; }));
    const pending = f.call('registerMcp', { id: 'oxlyc-late', url: 'http://127.0.0.1:1234/mcp' });
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
    await f.call('releaseMcp'); const dispose = vi.fn(); complete({ dispose });
    expect((await pending).error).toContain('expired'); expect(dispose).toHaveBeenCalledOnce();
    expect(f.vscode.commands.executeCommand).not.toHaveBeenCalled();
  });
});
