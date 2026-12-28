import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runTraeDesktopCanvasTurn } from './traeDesktopRuntime';
import { createTraeDesktopCanvasModelInventory, traeDesktopModels } from './traeDesktopModelInventory';
import type { DesktopObject, TraeDesktopBridge } from './traeDesktopBridge';
import type { NativeCanvasTurnInput } from './runtime';
import type { createTraeDesktopMcpRelay } from './traeDesktopMcpRelay';
import { createTraeDesktopPool } from './traeDesktopPool';
import { bindFixtureBreakdownTurn, bindFixtureWritingTurn, entryMarker, referenceMarker, readFixtureMcpResource } from './fixtures/boundWriting';
afterEach(() => vi.unstubAllEnvs());

const directories: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
function fixture(onPrompt: (bridge: TraeDesktopBridge) => void, receipt: DesktopObject = { started: true, messageId: 'own-message' }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-trae-desktop-unit-')); directories.push(root);
  const input: NativeCanvasTurnInput = { projectRoot: root, projectId: 'p', canvasId: 'c', threadId: 't', agent: 'traedesktop',
    message: 'hello', model: 'native-model', skills: [], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(async () => false) };
  const requests: Array<{ method: string; params: DesktopObject }> = [];
  const release = vi.fn();
  const bridge: TraeDesktopBridge = { entry: {} as TraeDesktopBridge['entry'], cleanupConfirmed: true, close: vi.fn(async () => undefined),
    async request(_target, method, params = {}) {
      requests.push({ method, params });
      if (method === 'models') return { loggedIn: true, models: [{ id: 'native-model', name: 'Native', status: true, reasoning_effort_config: { support_thinking: true, options: ['low', 'high'], default_level: 'low' } }] };
      if (method === 'registerMcp') return { serverId: 'mcp.config.ext.own' };
      if (method === 'create' || method === 'bind') return { sessionId: 'own-session' };
      if (method === 'prompt') { queueMicrotask(() => onPrompt(bridge)); return receipt; }
      return {};
    } };
  return { input, bridge, requests, release, dependencies: { connect: vi.fn(async () => bridge), beginTurn: () => release,
    createMcpClient: () => ({ listTools: async () => [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object' } }], callTool: vi.fn(async () => ({ content: [] })) }) } };
}
function answer(bridge: TraeDesktopBridge, summary = 'OK') {
  bridge.onEvent?.({ event: 'plan_item', sessionId: 'own-session', data: { id: 'final', tool_call_info: { name: 'finish', params: { summary } } } });
  bridge.onEvent?.({ event: 'done', sessionId: 'own-session', data: { status: 'completed' } });
}
describe('personal TRAE native canvas lifecycle', () => {
  it('does not treat the native Max mode capacity as a separate window control', async () => {
    const f = fixture(() => undefined);
    await expect(runTraeDesktopCanvasTurn({ ...f.input, contextWindow: 128000 }, f.dependencies)).rejects.toThrow('上下文窗口');
    expect(f.dependencies.connect).not.toHaveBeenCalled();
  });
  it('recovers after desktop login and catalog sync without retaining a five-minute negative cache', async () => {
    const f = fixture(() => undefined);
    const discover = vi.fn(async () => f.bridge.entry);
    const request = vi.spyOn(f.bridge, 'request').mockResolvedValueOnce({ loggedIn: false })
      .mockResolvedValueOnce({ loggedIn: true, models: [] }).mockRejectedValueOnce(new Error('connection failed'));
    const inventory = createTraeDesktopCanvasModelInventory({ discover, connect: f.dependencies.connect });
    expect(await inventory()).toMatchObject({ installed: true, loggedIn: false });
    expect(await inventory()).toMatchObject({ installed: true, loggedIn: true, models: [], message: expect.stringContaining('模型') });
    expect(await inventory()).toMatchObject({ installed: true, loggedIn: false, message: 'connection failed' });
    const success = await inventory();
    expect(success).toMatchObject({ loggedIn: true, models: [{ id: 'native-model' }] });
    expect(await inventory()).toEqual(success);
    expect(request).toHaveBeenCalledTimes(4);
    expect(f.bridge.close).toHaveBeenCalledTimes(4);
  });
  it('verifies again when an older desktop read was still pending at sign-in', async () => {
    const f = fixture(() => undefined);
    const discover = vi.fn(async () => f.bridge.entry);
    vi.spyOn(f.bridge, 'request').mockResolvedValueOnce({ loggedIn: false });
    const inventory = createTraeDesktopCanvasModelInventory({ discover, connect: f.dependencies.connect });
    const [before, first, second] = await Promise.all([inventory(), inventory(true), inventory(true)]);
    expect(before.loggedIn).toBe(false);
    expect(first.loggedIn && second.loggedIn).toBe(true);
    expect(discover).toHaveBeenCalledTimes(2);
    expect(discover).toHaveBeenLastCalledWith({ force: true });
  });
  it('makes the session available for continuation after the desktop accepts the prompt', async () => {
    const f = fixture(() => undefined);
    const submitted = vi.fn(), ready = vi.fn();
    const running = runTraeDesktopCanvasTurn({ ...f.input, onPromptSubmitted: submitted, onSteerReady: ready }, f.dependencies);
    await vi.waitFor(() => expect(submitted).toHaveBeenCalledOnce());
    expect(ready).not.toHaveBeenCalled();
    expect(f.requests.some(row => row.method === 'prompt')).toBe(true);
    answer(f.bridge);
    await running;
  });
  it.each([{ started: true }, { messageId: 'own-message' }])('does not acknowledge an incomplete desktop receipt %j', async receipt => {
    const f = fixture(() => undefined, receipt), submitted = vi.fn(), ready = vi.fn();
    await expect(runTraeDesktopCanvasTurn({ ...f.input, onPromptSubmitted: submitted, onSteerReady: ready }, f.dependencies)).rejects.toThrow('未确认接收');
    expect(submitted).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
  });
  it.each(['', '{"rows":[]}'])('uses only the answer following a breakdown tool read (answer=%s)', async final => {
    const f = fixture(() => undefined);
    bindFixtureBreakdownTurn(f.input);
    const running = runTraeDesktopCanvasTurn(f.input, f.dependencies);
    try {
      await vi.waitFor(() => expect(f.requests.some(row => row.method === 'prompt')).toBe(true));
      const emitText = (content: string) => f.bridge.onEvent?.({ event: 'text_message', sessionId: 'own-session', data: { content } });
      emitText('先读取规则。');
      const reg = f.requests.find(row => row.method === 'registerMcp')!.params;
      await readFixtureMcpResource(String(reg.url), reg.headers as Record<string, string>, 'SKILL.md',
        { chatSessionId: 'own-session', messageId: 'own-message', callId: 'read' });
      if (final) emitText(final);
      f.bridge.onEvent?.({ event: 'done', sessionId: 'own-session', data: { status: 'completed' } });
      if (final) await expect(running).resolves.toEqual({ text: final });
      else await expect(running).rejects.toThrow('没有返回可交付正文');
    } finally { answer(f.bridge); await running.catch(() => undefined); }
  });
  it('opens the selected writing package through the session-owned desktop relay', async () => {
    const f = fixture(() => undefined), execution = bindFixtureWritingTurn(f.input);
    const running = runTraeDesktopCanvasTurn(f.input, f.dependencies);
    try {
      await vi.waitFor(() => expect(f.requests.some(row => row.method === 'prompt')).toBe(true));
      expect(JSON.stringify(f.requests.find(row => row.method === 'prompt')!.params)).not.toContain(entryMarker);
      const reg = f.requests.find(row => row.method === 'registerMcp')!.params;
      const read = (file: string) => readFixtureMcpResource(String(reg.url), reg.headers as Record<string, string>, file,
        { chatSessionId: 'own-session', messageId: 'own-message', callId: file });
      expect(await read('SKILL.md')).toContain(entryMarker);
      expect(await read('references/rule.md')).toBe(referenceMarker);
      execution.assertWritingEntryRead();
    } finally { answer(f.bridge); await running; }
  });
  it('keeps one window across completed turns while renewing scoped MCP and preserving the native thread', async () => {
    const f = fixture(answer);
    f.bridge.releaseTurn = vi.fn(async () => { f.bridge.cleanupConfirmed = true; });
    const pool = createTraeDesktopPool({ connect: f.dependencies.connect });
    try {
      const dependencies = { ...f.dependencies, connect: pool.acquire };
      expect(await runTraeDesktopCanvasTurn(f.input, dependencies)).toEqual({ text: 'OK' });
      expect(await runTraeDesktopCanvasTurn(f.input, dependencies)).toEqual({ text: 'OK' });
      expect(f.dependencies.connect).toHaveBeenCalledOnce(); expect(f.bridge.close).not.toHaveBeenCalled();
      expect(f.bridge.releaseTurn).toHaveBeenCalledTimes(2); expect(f.release).toHaveBeenCalledTimes(2);
      expect(f.requests.filter(request => request.method === 'create')).toHaveLength(1);
      expect(f.requests.find(request => request.method === 'bind')?.params).toEqual({ sessionId: 'own-session' });
      const servers = f.requests.filter(request => request.method === 'registerMcp').map(request => request.params.id);
      expect(servers).toHaveLength(2); expect(new Set(servers).size).toBe(2);
    } finally { await pool.close(); }
    expect(f.bridge.close).toHaveBeenCalledOnce();
  });
  it('uses the requested model and real advertised effort, and isolates foreign events', async () => {
    const f = fixture(bridge => { bridge.onEvent?.({ event: 'done', sessionId: 'foreign-session', data: { status: 'failed' } }); answer(bridge); });
    expect(await runTraeDesktopCanvasTurn(f.input, f.dependencies)).toEqual({ text: 'OK' });
    expect(f.requests.find(request => request.method === 'prompt')?.params).toMatchObject({ modelId: 'native-model', effort: 'low', message: 'hello' });
    expect(f.release).toHaveBeenCalledOnce(); expect(f.bridge.close).toHaveBeenCalledOnce();
  });
  it('does not send unsupported reasoning effort', async () => {
    const f = fixture(answer); f.input.reasoningEffort = 'medium';
    await expect(runTraeDesktopCanvasTurn(f.input, f.dependencies)).rejects.toThrow('不支持');
    expect(f.requests.some(request => request.method === 'prompt')).toBe(false); expect(f.release).toHaveBeenCalledOnce();
  });
  it('retains an unconfirmed native turn and blocks silent continuation after cleanup failure', async () => {
    const f = fixture(answer); f.bridge.cleanupConfirmed = false;
    await expect(runTraeDesktopCanvasTurn(f.input, f.dependencies)).rejects.toThrow('清理尚未确认');
    const count = f.requests.filter(request => request.method === 'prompt').length;
    await expect(runTraeDesktopCanvasTurn(f.input, f.dependencies)).rejects.toThrow('本对话已暂停续发');
    expect(f.requests.filter(request => request.method === 'prompt')).toHaveLength(count);
    expect(f.requests.some(request => request.method === 'recover')).toBe(true);
    expect(f.release).toHaveBeenCalledTimes(2);
  });
  it('recovers a previously unconfirmed turn only after its native terminal state is verified', async () => {
    const f = fixture(answer); f.bridge.cleanupConfirmed = false;
    await expect(runTraeDesktopCanvasTurn(f.input, f.dependencies)).rejects.toThrow('清理尚未确认');
    f.bridge.cleanupConfirmed = true;
    const original = f.bridge.request;
    f.bridge.request = async (target, method, params) => method === 'recover' ? { recovered: true, status: 4 } : original(target, method, params);
    expect(await runTraeDesktopCanvasTurn(f.input, f.dependencies)).toEqual({ text: 'OK' });
    expect(f.requests.filter(request => request.method === 'prompt')).toHaveLength(2);
  });
  it('allows the same native chat to continue after acknowledged cleanup', async () => {
    const f = fixture(answer);
    await runTraeDesktopCanvasTurn(f.input, f.dependencies);
    await runTraeDesktopCanvasTurn(f.input, f.dependencies);
    expect(f.requests.filter(request => request.method === 'create')).toHaveLength(1);
    expect(f.requests.filter(request => request.method === 'bind')).toHaveLength(1);
  });
  it('fails promptly when the companion disconnects and releases the canvas', async () => {
    const f = fixture(bridge => bridge.onEvent?.({ event: 'bridge_error', error: 'window closed' }));
    await expect(runTraeDesktopCanvasTurn(f.input, f.dependencies)).rejects.toThrow('window closed');
    expect(f.release).toHaveBeenCalledOnce(); expect(f.requests.some(request => request.method === 'stop')).toBe(true);
  });
  it('requires an explicit successful end state and a nonempty answer', async () => {
    const f = fixture(bridge => bridge.onEvent?.({ event: 'stream_complete', sessionId: 'own-session' }));
    await expect(runTraeDesktopCanvasTurn(f.input, f.dependencies)).rejects.toThrow('未确认完成');
    const empty = fixture(bridge => bridge.onEvent?.({ event: 'done', sessionId: 'own-session', data: { status: 'completed' } }));
    await expect(runTraeDesktopCanvasTurn(empty.input, empty.dependencies)).rejects.toThrow('没有返回');
  });
  it.each([
    { confirm_info: { confirm_status: 'unconfirmed', block_level: 'immutable_safety_deny' } },
    { confirm_info: { confirm_status: 'unconfirmed', block_level: 'enterprise_command_blacklist' } },
    { hooks_permission_result: { decision: 'ask' } },
  ])('refuses unsupported hooks and immutable native policy blocks without offering an override', async permission => {
    const f = fixture(bridge => bridge.onEvent?.({ event: 'plan_item', sessionId: 'own-session', data: {
      id: 'denied', tool_call_info: { name: 'blocked-tool', params: {} }, ...permission } }));
    await expect(runTraeDesktopCanvasTurn(f.input, f.dependencies)).rejects.toThrow(/安全策略|Hook/);
    expect(f.input.onApproval).not.toHaveBeenCalled(); expect(f.requests.some(request => request.method === 'decision')).toBe(false);
    expect(f.release).toHaveBeenCalledOnce();
  });
  it('waits for an explicit auto-review fallback before requesting a manual decision', async () => {
    let start!: () => void;
    const ready = new Promise<void>(resolve => { start = resolve; }), f = fixture(() => start());
    f.input.nativePermissionMode = 'interactive';
    f.input.onApproval = vi.fn(async () => true);
    const pending = runTraeDesktopCanvasTurn(f.input, f.dependencies); await ready;
    const review = (decision: string, fallback = false) => f.bridge.onEvent?.({ event: 'plan_item', sessionId: 'own-session', data: {
      id: 'review', tool_call_info: { name: 'run_mcp', params: {} }, confirm_info: { confirm_status: 'unconfirmed',
        auto_review_result: { decision, fallback_to_manual_confirmation: fallback } } } });
    review('reviewing'); review('deny'); await Promise.resolve();
    expect(f.input.onApproval).not.toHaveBeenCalled(); expect(f.requests.some(request => request.method === 'decision')).toBe(false);
    review('deny', true);
    await vi.waitFor(() => expect(f.requests.filter(request => request.method === 'decision')).toHaveLength(1));
    expect(f.requests.find(request => request.method === 'decision')?.params).toMatchObject({
      sessionId: 'own-session', decision: { plan_item_id: 'review', type: 'tool_confirm', decision: 'confirm' } });
    answer(f.bridge); expect(await pending).toEqual({ text: 'OK' });
  });
  it('uses final summary snapshots once and excludes hidden or child-agent thoughts', async () => {
    const f = fixture(bridge => {
      bridge.onEvent?.({ event: 'plan_item', sessionId: 'own-session', data: { id: 'child', parent_agent_run_ids: ['parent'], tool_call_info: { name: 'finish', params: { summary: 'private child' } } } });
      bridge.onEvent?.({ event: 'plan_item', sessionId: 'own-session', data: { id: 'final', tool_call_info: { name: 'finish', params: { summary: 'O' } } } });
      answer(bridge);
    });
    expect(await runTraeDesktopCanvasTurn(f.input, f.dependencies)).toEqual({ text: 'OK' });
  });
  it('removes a subsequently hidden finish and delivers only the last visible final answer', async () => {
    const f = fixture(bridge => {
      const finish = (id: string, summary: string, hide = false) => bridge.onEvent?.({ event: 'plan_item', sessionId: 'own-session',
        data: { id, hide, tool_call_info: { name: 'finish', params: { summary } } } });
      finish('old', 'superseded answer'); finish('last', 'final answer'); finish('hidden', 'not deliverable'); finish('hidden', 'not deliverable', true);
      bridge.onEvent?.({ event: 'done', sessionId: 'own-session', data: { status: 'completed' } });
    });
    expect(await runTraeDesktopCanvasTurn(f.input, f.dependencies)).toEqual({ text: 'final answer' });
  });
  it('waits for overlapping tools and approvals, then accepts a late native reply after the notice', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    let started!: () => void, approve!: (decision: boolean) => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    const f = fixture(() => started());
    f.input.nativePermissionMode = 'interactive';
    f.input.onApproval = vi.fn(() => new Promise<boolean>(resolve => { approve = resolve; }));
    let activity!: NonNullable<Parameters<typeof createTraeDesktopMcpRelay>[3]>;
    const createRelay: typeof createTraeDesktopMcpRelay = async (_client, _tools, _signal, onActivity) => {
      activity = onActivity!; return { url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'test' }, close: vi.fn() };
    };
    const pending = runTraeDesktopCanvasTurn(f.input, { ...f.dependencies, createRelay, timeoutMs: 60_000 });
    await ready;
    activity('long-generation', true); activity('host-confirmation', true);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(f.release).not.toHaveBeenCalled();
    f.bridge.onEvent?.({ event: 'plan_item', sessionId: 'own-session', data: { id: 'approval',
      tool_call_info: { name: 'safe-tool', params: {} }, confirm_info: { confirm_status: 'unconfirmed' } } });
    activity('host-confirmation', false);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(f.release).not.toHaveBeenCalled();
    approve(false); await vi.advanceTimersByTimeAsync(0);
    expect(f.requests.filter(request => request.method === 'decision')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(f.release).not.toHaveBeenCalled();
    activity('long-generation', false);
    await vi.advanceTimersByTimeAsync(59_999); expect(f.release).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.input.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 TRAE CN') });
    expect(f.release).not.toHaveBeenCalled(); expect(f.requests.some(request => request.method === 'stop')).toBe(false);
    answer(f.bridge);
    await expect(pending).resolves.toEqual({ text: 'OK' });
    expect(f.release).toHaveBeenCalledOnce();
  });
  it('keeps native identity on a new bridge and passes a changed current Skill catalog', async () => {
    const f = fixture(answer); await runTraeDesktopCanvasTurn(f.input, f.dependencies);
    const packageDir = path.join(f.input.projectRoot, 'skill'); fs.mkdirSync(packageDir); const file = path.join(packageDir, 'SKILL.md');
    fs.writeFileSync(file, '---\nname: test-skill\ndescription: Test selected skill\n---\nUse this Skill only when selected.');
    f.input.skills = [{ id: 'test-skill', name: 'Test', path: file }];
    expect(await runTraeDesktopCanvasTurn(f.input, f.dependencies)).toEqual({ text: 'OK' });
    expect(f.requests.filter(request => request.method === 'create')).toHaveLength(1);
    expect(f.requests.find(request => request.method === 'bind')?.params).toEqual({ sessionId: 'own-session' });
    const prompts = f.requests.filter(request => request.method === 'prompt'); expect(prompts[1]?.params.instructions).toContain('skillId=test-skill');
  });
});
describe('personal TRAE reasoning metadata', () => {
  it('requires live login and the public supported/default tuple, never invents medium', () => {
    expect(traeDesktopModels({ loggedIn: false, models: [{ id: 'm', name: 'M' }] })).toEqual([]);
    expect(traeDesktopModels({ loggedIn: true, models: [{ id: 'm', name: 'M', reasoning_effort_options: ['medium'] }] })).toEqual([{ id: 'm', name: 'M' }]);
    expect(traeDesktopModels({ loggedIn: true, models: [{ id: 'm', name: 'M', reasoning_effort_config: { support_thinking: true, options: ['high'], default_level: 'high' } }] })[0])
      .toMatchObject({ reasoningEfforts: ['high'], defaultReasoningEffort: 'high' });
  });
});
