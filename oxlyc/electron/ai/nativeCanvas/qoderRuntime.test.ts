import { canvasDirectoryTools } from './canvasDirectory';
import { canvasRun } from './fixtures/canvasDirectoryCall';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelInfo, Options, SDKUserMessage } from '@qoder-ai/qoder-agent-sdk';
import type { QoderQueryFactory } from '../qoderAgent/workerLaunch';
import type { NativeCanvasTurnInput } from './runtime';
import { nativeCanvasSessionStore } from './sessionStore';
import { runQoderCanvasTurn } from './qoderRuntime';
import { CREATIVE_SKILL_LOADER_TOOL, nativeCanvasToolsHash } from './toolCatalogCompatibility';
import { LEGACY_FIVE_CREATIVE_SKILL_TOOL } from './legacyFiveCreativeSkillTool';
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../shared/canvasAttachments';
import { bindFixtureBreakdownTurn, bindFixtureWritingTurn, entryMarker, referenceMarker, writingReadTool } from './fixtures/boundWriting';
afterEach(() => vi.unstubAllEnvs());
const roots: string[] = [];
const model = { value: 'fixture-model', displayName: 'Fixture', description: '', isDefault: true, efforts: ['low', 'high'] };
const tools = [{ name: 'oxlyc_read_canvas', inputSchema: { type: 'object', properties: {} } },
  { name: 'oxlyc_edit_canvas', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }];
const entry = { hostExe: process.execPath, installDir: '/fixture' };
function input() {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-unit-')); roots.push(projectRoot);
  return { agent: 'qoder', projectRoot, projectId: 'project', canvasId: 'canvas', threadId: 'chat', model: model.value,
    message: '中文 task', skills: [], signal: new AbortController().signal, onEvent: vi.fn(), onApproval: vi.fn(async () => true) } satisfies NativeCanvasTurnInput;
}
function fixture(run?: (options: Options, message: SDKUserMessage) => Promise<void>, stream = true, queue = false, models: ModelInfo[] = [model],
  messages = { streamed: '完成。', final: '完成。' }) {
  let options!: Options, message!: SDKUserMessage;
  const close = vi.fn(async () => {}), requests: string[] = [];
  async function call(method: string, params?: unknown) {
    const server = options.mcpServers!.oxlyc_canvas;
    if (server.type !== 'http') throw new Error('Wrong MCP transport');
    requests.push(method);
    const response = await fetch(server.url, { method: 'POST', headers: { ...server.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: requests.length, method, params }) });
    return response.json();
  }
  const createQuery: QoderQueryFactory = (value => {
    options = value.options!;
    const iterator = (async function* () {
      for await (const item of value.prompt as AsyncIterable<SDKUserMessage>) { message = item; break; }
      const id = options.resume || options.sessionId;
      yield { type: 'system', subtype: 'init', session_id: id };
      while (queue && !options.abortController!.signal.aborted) {
        yield { type: 'system', subtype: 'model_queue_status', status: 'queued', queue_count: 8 };
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      await run?.(options, message);
      if (stream) {
        yield { type: 'stream_event', event: { type: 'message_start' } };
        yield { type: 'stream_event', event: { delta: { type: 'text_delta', text: messages.streamed } } };
        yield { type: 'assistant', message: { content: [{ type: 'text', text: messages.streamed }] } };
      }
      yield { type: 'result', subtype: 'success', is_error: false, session_id: id, result: messages.final, usage: { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 3 } };
    })();
    return Object.assign(iterator, { close, initializationResult: async () => {
      if (options.mcpServers?.oxlyc_canvas) await call('tools/list');
      return { models };
    } });
  }) as QoderQueryFactory;
  return { createQuery, close, call, get options() { return options; }, get message() { return message; } };
}
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });
describe('native Qoder canvas lifecycle', () => {
  it('resumes one Qoder session across writing, canvas editing and follow-ups without keeping idle tools', async () => {
    const data = input(), store = nativeCanvasSessionStore(data);
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: '已核对节点' }] }));
    const createMcpClient = vi.fn(() => ({ listTools: async () => tools, callTool }));
    let nativeId: string | undefined;
    const turns = [
      { message: '写一首关于西湖的诗', plain: true },
      { message: '换成五言', plain: true },
      { message: '读取选中的节点', plain: false },
      { message: '改写提示词', plain: true },
      { message: '再短一点', plain: true },
      { message: '核对当前选中的节点', plain: false },
    ];
    for (const { message, plain } of turns) {
      const f = fixture(async options => {
        expect(options.strictMcpConfig).toBe(true);
        expect(options.tools).toEqual([]);
        expect(options.allowedMcpServerNames).toEqual(plain ? [] : ['oxlyc_canvas']);
        expect(Object.keys(options.mcpServers!)).toEqual(plain ? [] : ['oxlyc_canvas']);
        const request = { signal: data.signal, toolUseID: 'call' };
        if (plain) {
          expect(options.systemPrompt).not.toContain('old-selection');
          expect(options.allowedTools).toEqual([]);
          expect(await options.canUseTool!('mcp__oxlyc_canvas__oxlyc_canvas_run', {}, request)).toMatchObject({ behavior: 'deny' });
          expect(await options.canUseTool!('Bash', {}, request)).toMatchObject({ behavior: 'deny' });
        } else {
          expect(options.systemPrompt).toContain('old-selection');
          const result = await f.call('tools/call', canvasRun('oxlyc_read_canvas'));
          expect(result.result.content[0].text).toBe('已核对节点');
        }
      });
      createMcpClient.mockClear();
      await runQoderCanvasTurn({ ...data, selectedNodeIds: ['old-selection'], message,
        ...(plain && { assetFeedback: 'independent' as const }),
      }, { resolveEntry: () => entry, createMcpClient, createQuery: f.createQuery });
      expect(f.message.message.content).toEqual([{ type: 'text', text: message }]);
      expect(createMcpClient).toHaveBeenCalledTimes(plain ? 0 : 1);
      expect(f.options.resume).toBe(nativeId);
      nativeId ??= f.options.sessionId;
      expect(nativeId).toBeTruthy();
      expect(store.read()).toMatchObject({ nativeThreadId: nativeId, toolsHash: nativeCanvasToolsHash(canvasDirectoryTools) });
    }
    expect(callTool).toHaveBeenCalledTimes(2);
  });
  it('does not accept an unrecognized catalog just because the new request is plain writing', async () => {
    const data = input(), store = nativeCanvasSessionStore(data), f = fixture();
    store.write('existing-session', 'unrecognized');
    const original = store.read();
    await expect(runQoderCanvasTurn({ ...data, message: '写一首诗', assetFeedback: 'independent' }, {
      resolveEntry: () => entry, createQuery: f.createQuery,
      createMcpClient: () => ({ listTools: async () => tools, callTool: vi.fn() }),
    })).rejects.toThrow('画布工具已更新');
    expect(f.options).toBeUndefined();
    expect(store.read()).toEqual(original);
  });
  it('retains the independent task relay when a document must be read', async () => {
    const data = input(), f = fixture();
    await runQoderCanvasTurn({ ...data, message: '总结附件', assetFeedback: 'independent',
      attachments: [{ id: 'file-1', fileName: 'note.txt', contentType: 'text/plain', url: 'oxlyc-local://asset/note', kind: 'file' }],
    }, { resolveEntry: () => entry, createQuery: f.createQuery });
    expect(f.options.allowedMcpServerNames).toEqual(['oxlyc_canvas']);
    expect(f.options.allowedTools).toContain('mcp__oxlyc_canvas__oxlyc_canvas_run');
  });
  it('does not open a turn if cancelled during client discovery', async () => {
    const data = input(), f = fixture(), controller = new AbortController(), beginTurn = vi.fn(() => vi.fn());
    await expect(runQoderCanvasTurn({ ...data, signal: controller.signal }, {
      beginTurn, createQuery: f.createQuery, resolveEntry: () => { controller.abort(); return entry; },
    })).rejects.toThrow();
    expect(beginTurn).not.toHaveBeenCalled();
    expect(f.options).toBeUndefined();
  });
  it('refuses model requests for another main session even after a successful init', async () => {
    const data = input();
    const f = fixture(async options => {
      await options.resolveModel!({ purpose: 'main', sessionId: 'foreign', turnIndex: 1, availableModels: [model] });
    });
    await expect(runQoderCanvasTurn(data, { createQuery: f.createQuery, resolveEntry: () => entry })).rejects.toThrow('会话');
    expect(f.close).toHaveBeenCalledOnce();
  });
  it('ignores unrelated stream and fallback text in a resumed conversation', async () => {
    const data = input(), f = fixture();
    nativeCanvasSessionStore(data).write('existing-session', nativeCanvasToolsHash(canvasDirectoryTools));
    const createQuery: QoderQueryFactory = options => {
      const original = f.createQuery(options);
      const iterator = (async function* () {
        for await (const frame of original) {
          yield frame;
          if (frame.type !== 'system' || frame.subtype !== 'init') continue;
          yield { type: 'assistant', session_id: 'foreign', message: { content: [{ type: 'text', text: '旧回复' }] } };
          yield { type: 'stream_event', session_id: 'foreign', event: { delta: { type: 'text_delta', text: '迟到内容' } } };
        }
      })();
      return Object.assign(iterator, { close: original.close, initializationResult: original.initializationResult }) as ReturnType<QoderQueryFactory>;
    };
    const result = await runQoderCanvasTurn(data, { createQuery, resolveEntry: () => entry });
    expect(f.options.resume).toBe('existing-session');
    expect(result.text).toBe('完成。');
    expect(data.onEvent.mock.calls.flatMap(([event]) => event.type === 'content-delta' ? [event.delta] : [])).toEqual(['完成。']);
  });
  it.each(['started', 'discarded', 'cancelled', 'stalled', 'unconfirmed', 'write-error', 'timeout'] as const)('uses non-interrupting input and waits for its matching %s receipt', async state => {
    const f = fixture(), ready = vi.fn<NonNullable<NativeCanvasTurnInput['onSteerReady']>>(), submitted = vi.fn();
    let post!: (message: SDKUserMessage) => void, release!: () => void;
    const incoming = new Promise<SDKUserMessage>(resolve => { post = resolve; });
    const releaseReceipt = new Promise<void>(resolve => { release = resolve; });
    const createQuery: QoderQueryFactory = options => {
      const original = f.createQuery(options);
      const iterator = (async function* () {
        for await (const frame of original) {
          yield frame.type === 'system' && frame.subtype === 'init' && state !== 'stalled' ? { ...frame, capabilities: ['msg_lifecycle_v1'] } : frame;
          if (frame.type !== 'system' || frame.subtype !== 'init') continue;
          expect(ready).not.toHaveBeenCalled();
          yield { type: 'command_lifecycle' as const, uuid: 'initial', session_id: frame.session_id,
            command_uuid: f.message!.uuid!, state: 'started' as const };
          const message = await incoming;
          const receipt = { type: 'command_lifecycle' as const, uuid: 'event', session_id: frame.session_id, command_uuid: message.uuid! };
          yield { ...receipt, state: 'queued' as const };
          yield { ...receipt, command_uuid: 'another-command', state: 'completed' as const };
          yield { ...receipt, session_id: 'other-session', state: 'completed' as const };
          await releaseReceipt;
          if (state !== 'unconfirmed' && state !== 'write-error') yield { ...receipt, state: state === 'stalled' || state === 'timeout' ? 'completed' as const : state };
        }
      })();
      return Object.assign(iterator, { close: original.close, initializationResult: async () => ({
        ...await original.initializationResult(), capabilities: state === 'stalled' ? ['msg_lifecycle_v1'] : undefined,
      }),
        streamInput: async (source: AsyncIterable<SDKUserMessage>) => {
          for await (const item of source) post(item);
          if (state === 'stalled' || state === 'unconfirmed') await new Promise<void>(() => {});
          if (state === 'write-error') { await releaseReceipt; throw new Error('write failed'); }
        },
      }) as ReturnType<QoderQueryFactory>;
    };
    const pending = runQoderCanvasTurn({ ...input(), onSteerReady: ready, onPromptSubmitted: submitted },
      { resolveEntry: () => entry, createQuery, steerTimeoutMs: state === 'timeout' ? 150 : undefined,
        createMcpClient: () => ({ listTools: async () => tools, callTool: vi.fn() }) });
    await vi.waitFor(() => expect(ready.mock.calls.some(([handler]) => !!handler)).toBe(true));
    const steer = ready.mock.calls.find(([handler]) => handler)![0]!;
    const outcome = vi.fn();
    const delivered = steer('queued-1', '保留道具').then(() => outcome(true), () => outcome(false));
    expect(await incoming).toMatchObject({ uuid: 'queued-1', priority: 'next', shouldQuery: false, client_composed: true,
      session_id: f.options.sessionId, message: { role: 'user', content: '保留道具' } });
    await new Promise(resolve => setImmediate(resolve));
    expect(outcome).not.toHaveBeenCalled();
    await expect(steer('queued-1', '保留道具')).rejects.toThrow('等待');
    if (state === 'timeout') await delivered;
    release();
    await pending;
    await vi.waitFor(() => expect(outcome).toHaveBeenCalledWith(state === 'started' || state === 'stalled'));
    await delivered;
    expect(outcome).toHaveBeenCalledOnce();
    expect(submitted).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenLastCalledWith(null);
    await expect(steer('late', '补充')).rejects.toThrow();
  });
  it.each([
    { preview: true, final: '雨后路面。', expected: '雨后路面。' },
    { preview: true, final: '', expected: '' },
    { preview: false, final: '雨后路面。', expected: '雨后路面。' },
    { preview: false, final: '先读取写作规则。雨后路面。', expected: '先读取写作规则。雨后路面。' },
    { preview: false, final: '', expected: '先读取写作规则。' },
    { preview: false, breakdown: true, final: '雨后路面。', expected: '雨后路面。' },
  ])('selects the verified Qoder final for drama output (preview=$preview, final="$final")', async ({ preview, breakdown, final, expected }) => {
    const data: NativeCanvasTurnInput = input();
    if (breakdown) bindFixtureBreakdownTurn(data);
    if (preview) {
      data.threadId = 'drama-draft-12345678-1234-1234-1234-123456789abc';
      bindFixtureWritingTurn(data);
    }
    const f = fixture(undefined, true, false, [model], { streamed: '先读取写作规则。', final });
    const result = await runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: f.createQuery,
      createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }) });
    expect(result.text).toBe(expected);
    const deltas = vi.mocked(data.onEvent).mock.calls.flatMap(([event]) => event.type === 'content-delta' ? [event.delta] : []);
    const revised = !preview && !breakdown && final && !final.startsWith('先读取写作规则。');
    expect(deltas.join('')).toBe(revised ? '先读取写作规则。' : expected);
  });
  it.each(['preview', 'breakdown', 'feedback', 'music'])('only advertises host tools for %s', async mode => {
    const data: NativeCanvasTurnInput = input();
    if (mode === 'preview') {
      data.threadId = 'drama-draft-' + crypto.randomUUID();
      bindFixtureWritingTurn(data);
    } else if (mode === 'breakdown') bindFixtureBreakdownTurn(data);
    else if (mode === 'music') {
      data.scope = 'music';
      data.execution = { instructions: '交付正文', beginTurn: () => () => {}, mcpClient: { listTools: async () => [], callTool: vi.fn() } };
    } else data.assetFeedback = 'inspect';
    const f = fixture(async options => {
      expect(options.tools).toEqual([]);
      expect(options.systemPrompt).not.toMatch(/Use the isolated|scripts and deliverables|user-selected Skill at/);
      expect(options.settings?.permissions?.ask).toBeUndefined();
      const request = { signal: data.signal, toolUseID: 'op' };
      for (const tool of ['Bash', 'Write', 'Edit', 'Read', 'mcp__fake__oxlyc_read_draft_skill'])
        expect(await options.canUseTool!(tool, {}, request)).toMatchObject({ behavior: 'deny' });
      if (mode === 'preview' || mode === 'breakdown') {
        const read = 'mcp__oxlyc_canvas__' + writingReadTool;
        expect(options.allowedTools).toContain(read);
        expect(await options.canUseTool!(read, { path: '.' }, request)).toMatchObject({ behavior: 'allow' });
      }
      expect(data.onApproval).not.toHaveBeenCalled();
    });
    await runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: f.createQuery,
      createMcpClient: () => ({ listTools: async () => tools, callTool: vi.fn() }) });
  });
  it('opens the bound writing package from its advertised MCP tool', async () => {
    const data: NativeCanvasTurnInput = input(), execution = bindFixtureWritingTurn(data);
    const f = fixture(async (_options, message) => {
      expect(JSON.stringify(message)).not.toContain(entryMarker);
      const read = async (file: string) => JSON.parse((await f.call('tools/call', { name: writingReadTool, arguments: { path: file } })).result.content[0].text).content;
      expect(await read('SKILL.md')).toContain(entryMarker);
      expect(await read('references/rule.md')).toBe(referenceMarker);
    });
    await runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: f.createQuery });
    execution.assertWritingEntryRead();
  });
  it('passes daemon context tiers and explicit disable together even when maxInputTokens only describes the base tier', async () => {
    const data = input(), native = { ...model, supportsDisabled: true, availableContextWindows: [200_000, 400_000, 1_000_000],
      defaultContextWindow: 200_000, maxInputTokens: 180_000 };
    const f = fixture(async options => {
      const context = { purpose: 'main' as const, sessionId: options.sessionId!, turnIndex: 0, availableModels: [native] };
      expect(await options.resolveModel!(context)).toEqual({ model: model.value, parameters: { reasoningEffort: 'none', contextWindow: 400_000 } });
      expect(() => options.resolveModel!({ ...context, availableModels: [{ ...native, supportsDisabled: false }] })).toThrow('不支持');
      expect(() => options.resolveModel!({ ...context, availableModels: [{ ...native, availableContextWindows: undefined }] })).toThrow('本轮未发送');
    }, true, false, [native]);
    await runQoderCanvasTurn({ ...data, contextWindow: 400_000, reasoningEffort: 'none' }, {
      resolveEntry: () => entry, createQuery: f.createQuery, createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }),
    });
  });
  it('applies the chosen context on resume and returns to the declared default for automatic', async () => {
    const data = input(), native = { ...model, context_config: { base: { token_count: 512_000, is_default: true }, extended: { token_count: 1_000_000 } } };
    const deps = { resolveEntry: () => entry, createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }) };
    for (const contextWindow of [1_000_000, 512_000, undefined]) {
      const f = fixture(async options => {
        const context = { purpose: 'main' as const, sessionId: options.resume || options.sessionId!, turnIndex: 0, availableModels: [native], resolvedModel: 'old' };
        expect(await options.resolveModel!(context)).toEqual({ model: model.value, parameters: { contextWindow: contextWindow ?? 512_000 } });
        if (contextWindow) expect(() => options.resolveModel!({ ...context, availableModels: [model] })).toThrow('本轮未发送');
      }, true, false, [native]);
      await runQoderCanvasTurn({ ...data, contextWindow }, { ...deps, createQuery: f.createQuery });
    }
    const rejected = fixture();
    await expect(runQoderCanvasTurn({ ...data, contextWindow: 1_000_000 }, { ...deps, createQuery: rejected.createQuery })).rejects.toThrow('本轮未发送');
    expect(rejected.message).toBeUndefined();
  });
  it.each(['absent', 'five-name-enum', 'stable-loader'] as const)('adds attachment reads to the %s catalog on the saved conversation across turns', async legacy => {
    const data = input();
    const loader = { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } };
    const deps = { resolveEntry: () => entry, createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }) };
    nativeCanvasSessionStore(data).write('legacy-qoder-chat', nativeCanvasToolsHash([...tools, ...(legacy === 'five-name-enum' ? [LEGACY_FIVE_CREATIVE_SKILL_TOOL] : legacy === 'stable-loader' ? [loader] : [])]));
    const original = nativeCanvasSessionStore(data).read()!;
    const added = [...tools, loader, { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: { type: 'object' } }];
    for (let turn = 0; turn < 2; turn++) {
      const attachmentResult = { content: [{ type: 'text', text: 'ATTACHMENT_BODY' }, { type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' }] };
      const callTool = vi.fn(async (name: string) => name === CANVAS_CHAT_ATTACHMENT_TOOL ? attachmentResult : { content: [{ type: 'text', text: 'SKILL_BODY' }] });
      const next = fixture(async () => {
        expect((await next.call('tools/call', canvasRun(CREATIVE_SKILL_LOADER_TOOL, { name: 'scene-reference' }))).result.content[0].text)
          .toBe('SKILL_BODY');
        expect((await next.call('tools/call', canvasRun(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: 'attached-1' }))).result).toEqual(attachmentResult);
      });
      await runQoderCanvasTurn(data, { ...deps, createQuery: next.createQuery, createMcpClient: () => ({ listTools: async () => added, callTool }) });
      expect(next.options.resume).toBe(original.nativeThreadId);
      expect(nativeCanvasSessionStore(data).read()).toMatchObject({ nativeThreadId: original.nativeThreadId, toolsHash: nativeCanvasToolsHash(canvasDirectoryTools) });
      expect(callTool).toHaveBeenCalledTimes(2);
      expect(callTool).toHaveBeenCalledWith(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: 'attached-1' });
      expect(JSON.stringify(next.message)).not.toContain('SKILL_BODY');
      expect(JSON.stringify(next.message)).not.toContain('ATTACHMENT_BODY');
      expect(next.close).toHaveBeenCalledOnce();
    }
  });

  it('preserves the previous catalog if attachment upgrade fails before native initialization', async () => {
    const data = input(), first = fixture();
    const before = [...tools, { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } }];
    await runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: first.createQuery,
      createMcpClient: () => ({ listTools: async () => before, callTool: async () => ({}) }) });
    nativeCanvasSessionStore(data).write(nativeCanvasSessionStore(data).read()!.nativeThreadId, nativeCanvasToolsHash(before));
    const original = nativeCanvasSessionStore(data).read()!;
    const createQuery = vi.fn(() => { throw new Error('native initialization failed'); }) as QoderQueryFactory;
    await expect(runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery,
      createMcpClient: () => ({ listTools: async () => [...before, { name: CANVAS_CHAT_ATTACHMENT_TOOL, inputSchema: {} }], callTool: async () => ({}) }) }))
      .rejects.toThrow('native initialization failed');
    expect(nativeCanvasSessionStore(data).read()).toEqual(original);
  });

  it.each(['other-change', 'execution-extension', 'music'] as const)('does not migrate any other tool change or extension: %s', async variation => {
    const data: NativeCanvasTurnInput = input();
    const deps = { resolveEntry: () => entry, createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }) };
    if (variation === 'music') {
      data.scope = 'music'; const blocked = fixture();
      await expect(runQoderCanvasTurn(data, { ...deps, createQuery: blocked.createQuery })).rejects.toThrow('非画布任务');
      expect(blocked.options).toBeUndefined(); return;
    }
    await runQoderCanvasTurn(data, { ...deps, createQuery: fixture().createQuery });
    nativeCanvasSessionStore(data).write(nativeCanvasSessionStore(data).read()!.nativeThreadId, nativeCanvasToolsHash(tools));
    const original = nativeCanvasSessionStore(data).read();
    const added = [...tools.map((tool, index) => index === 0 && variation === 'other-change' ? { ...tool, description: 'changed' } : tool),
      { name: CREATIVE_SKILL_LOADER_TOOL, inputSchema: { type: 'object' } }];
    const mcp = { listTools: async () => added, callTool: async () => ({}) };
    if (variation === 'execution-extension') data.execution = { instructions: 'extension', mcpClient: mcp, beginTurn: () => () => undefined };
    const next = fixture();
    await expect(runQoderCanvasTurn(data, { ...deps, createQuery: next.createQuery, createMcpClient: () => mcp })).rejects.toThrow('画布工具已更新');
    expect(next.options).toBeUndefined(); expect(nativeCanvasSessionStore(data).read()).toEqual(original);
  });

  it('lets the native SDK consume real read/edit receipts and keeps its native identity on cold resume', async () => {
    const data = input(), receipts: string[] = [];
    const f = fixture(async () => {
      await f.call('tools/call', canvasRun('oxlyc_read_canvas'));
      const edited = await f.call('tools/call', canvasRun('oxlyc_edit_canvas', { text: '你好' }));
      expect(edited.result.content[0].text).toBe('receipt');
    });
    const deps = { resolveEntry: () => entry, createQuery: f.createQuery, createMcpClient: () => ({ listTools: async () => tools,
      callTool: async (name: string) => { receipts.push(name); return { content: [{ type: 'text', text: 'receipt' }] }; } }) };
    expect(await runQoderCanvasTurn(data, deps)).toMatchObject({ text: '完成。', usage: { promptTokens: 10, completionTokens: 2 } });
    expect(receipts).toEqual(['oxlyc_read_canvas', 'oxlyc_edit_canvas']);
    const saved = nativeCanvasSessionStore(data).read()!;
    const again = fixture(); await runQoderCanvasTurn(data, { ...deps, createQuery: again.createQuery });
    expect(again.options.resume).toBe(saved.nativeThreadId); expect(again.options.sessionId).toBeUndefined();
    expect(f.options).toMatchObject({ persistSession: true, settingSources: [], skills: [], plugins: [], memory: {}, strictMcpConfig: true,
      allowedMcpServerNames: ['oxlyc_canvas'], tools: [] });
    expect(Object.keys(f.options.mcpServers!)).toEqual(['oxlyc_canvas']); expect(f.options.systemPrompt).not.toContain('Hermes');
    expect(f.message.message.content).toEqual(expect.arrayContaining([{ type: 'text', text: data.message }]));
    expect(f.close).toHaveBeenCalledOnce();
  });
  it('enforces this turn model/effort through the native policy, including a changed selection on resume', async () => {
    const data: NativeCanvasTurnInput = { ...input(), reasoningEffort: 'low' };
    const verify = (effort: string) => fixture(async options => {
      expect(await options.resolveModel!({ purpose: 'main', sessionId: options.resume || options.sessionId!, turnIndex: 0,
        availableModels: [model], resolvedModel: 'old-model' })).toEqual({ model: model.value, parameters: { reasoningEffort: effort } });
    });
    const first = verify('low'), deps = { resolveEntry: () => entry, createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }) };
    await runQoderCanvasTurn(data, { ...deps, createQuery: first.createQuery });
    const second = verify('high'); await runQoderCanvasTurn({ ...data, reasoningEffort: 'high' }, { ...deps, createQuery: second.createQuery });
    const bad = fixture(); await expect(runQoderCanvasTurn({ ...data, reasoningEffort: 'max' }, { ...deps, createQuery: bad.createQuery })).rejects.toThrow('不支持');
    expect(bad.message).toBeUndefined();
  });
  it('carries only selected Skill resources for this turn and clears selection on resume', async () => {
    const data: NativeCanvasTurnInput = input();
    const source = path.join(data.projectRoot, 'source-skill'); fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: test-skill\ndescription: A selected test skill\n---\nRead refs.txt.');
    fs.writeFileSync(path.join(source, 'refs.txt'), 'reference-secret-fixture');
    data.skills = [{ id: 'selected', name: 'test-skill', path: path.join(source, 'SKILL.md') }];
    const f = fixture(), deps = { resolveEntry: () => entry, createQuery: f.createQuery, createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }) };
    await runQoderCanvasTurn(data, deps);
    expect(f.message.message.content).toEqual([{ type: 'text', text: data.message }]);
    expect(f.options.systemPrompt).toContain('Read refs.txt.');
    expect(f.options.systemPrompt).not.toContain(source);
    expect(data.onEvent).toHaveBeenCalledWith({ type: 'skill-loaded', skillId: 'selected' });
    const second = fixture(); await runQoderCanvasTurn({ ...data, skills: [] }, { ...deps, createQuery: second.createQuery });
    expect(second.message.message.content).toEqual([{ type: 'text', text: data.message }]);
    expect(second.options.systemPrompt).toContain('Current selected Skills: []');
  });
  it('maps native file/command approval to a single permission and rejects unknown builtins', async () => {
    const data = { ...input(), nativePermissionMode: 'interactive' as const };
    const f = fixture(async options => {
      const request = { signal: data.signal, toolUseID: 'id' };
      expect(await options.canUseTool!('Bash', { command: 'run selected script' }, request)).toMatchObject({ behavior: 'allow', permissionScope: 'once' });
      data.onApproval.mockResolvedValue(false);
      expect(await options.canUseTool!('Write', { file_path: 'output.txt' }, request)).toMatchObject({ behavior: 'deny' });
      expect(await options.canUseTool!('Agent', {}, request)).toMatchObject({ behavior: 'deny' });
    });
    await runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: f.createQuery, createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }) });
    expect(data.onApproval.mock.calls.map(call => call[0].kind)).toEqual(['command', 'file']);
  });
  it('revokes the lease synchronously on cancellation before a delayed SDK close or tool receipt', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal;
    let lease = false, finish!: () => void, received!: () => void;
    const started = new Promise<void>(resolve => { received = resolve; });
    const late = new Promise<void>(resolve => { finish = resolve; });
    const f = fixture(async () => { await f.call('tools/call', canvasRun('oxlyc_edit_canvas')); });
    f.close.mockImplementation(async () => { await late; });
    const turn = runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: f.createQuery,
      beginTurn: () => { lease = true; return () => { lease = false; }; }, createMcpClient: () => ({ listTools: async () => tools,
        callTool: async () => { received(); await late; expect(lease).toBe(false); return {}; } }) });
    const failed = expect(turn).rejects.toThrow();
    await started; controller.abort(); expect(lease).toBe(false); finish(); await failed;
  });
  it('preserves a legacy session if cancelled while checking its old tool catalog', async () => {
    const data = input(), controller = new AbortController(); data.signal = controller.signal;
    const store = nativeCanvasSessionStore(data);
    store.write('legacy-qoder-chat', nativeCanvasToolsHash(tools));
    const original = store.read();
    const f = fixture();
    await expect(runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: f.createQuery,
      createMcpClient: () => ({ listTools: async () => { controller.abort(); return tools; }, callTool: async () => ({}) }) })).rejects.toThrow();
    expect(f.options).toBeUndefined(); expect(store.read()).toEqual(original);
  });
  it('keeps a queued model active until the user stops it', async () => {
    const data = input(), release = vi.fn(), f = fixture(undefined, false, true);
    const control = new AbortController(); data.signal = control.signal;
    const pending = runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: f.createQuery, timeoutMs: 80,
      beginTurn: () => release, createMcpClient: () => ({ listTools: async () => tools, callTool: async () => ({}) }) });
    await vi.waitFor(() => expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: expect.stringContaining('仍在等待 Qoder') }));
    expect(release).not.toHaveBeenCalled();
    const stopped = expect(pending).rejects.toThrow('已停止');
    control.abort(); await stopped;
    expect(data.onEvent).toHaveBeenCalledWith({ type: 'runtime-status', label: 'Qoder 模型正在排队' });
    expect(release).toHaveBeenCalledOnce(); expect(f.options.abortController!.signal.aborted).toBe(true); expect(f.close).toHaveBeenCalledOnce();
  });
  it('passes generation-model listing through the bounded shared native catalog', async () => {
    const data = input(), calls = vi.fn(async () => ({ content: [{ type: 'text', text: JSON.stringify({ models: Array.from({ length: 26 }, (_, index) => ({
      vendor: 'fixture', vendorName: 'Fixture', modelKey: `model-${index}`, kind: 'image', label: `Image ${index}` })) }) }] }));
    const f = fixture(async () => {
      const response = await f.call('tools/call', canvasRun('oxlyc_list_models', { kind: 'image' }));
      const page = JSON.parse(response.result.content[0].text);
      expect(page.models).toHaveLength(20); expect(page.nextOffset).toBe(20); expect(page.total).toBe(26);
    });
    await runQoderCanvasTurn(data, { resolveEntry: () => entry, createQuery: f.createQuery,
      createMcpClient: () => ({ listTools: async () => [{ name: 'oxlyc_list_models', inputSchema: { type: 'object', properties: {} } }], callTool: calls }) });
    expect(calls).toHaveBeenCalledWith('oxlyc_list_models', {});
  });
});
