import { describe, expect, it, vi } from 'vitest';
import { ProcessTransport } from '@qoder-ai/qoder-agent-sdk';
import { buildQoderAgentEnv, buildQoderSdkOptions, checkQoderAgentLogin, runQoderAgentText,
  type QoderAgentFrame, type QoderQueryFactory } from './workerLaunch';

const entry = { hostExe: '/x/Qoder.exe', runtimeScript: '/x/runtime.mjs', installDir: '/x' };
const tool = (name: string) => ({ type: 'function' as const, function: { name } });
const event = (event: unknown) => ({ type: 'stream_event', event });
const result = { type: 'result', subtype: 'success', is_error: false };
const assistant = (name: string, input: unknown) => ({ type: 'assistant', message: {
  content: [{ type: 'tool_use', name, input }] } });
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function fixture(messages: AsyncIterable<unknown> | unknown[]) {
  const close = vi.fn(async () => {});
  const create = vi.fn(() => Object.assign((async function* () { yield* messages; })(), { close }));
  return { create: create as unknown as QoderQueryFactory, close };
}

describe('official Qoder SDK transport', () => {
  it('uses read-only local auth, existing runtime, full system prompt and only Hermes facade tools', async () => {
    const controller = new AbortController();
    const persona = '你是导演。'.repeat(10000);
    const facade = { type: 'http', url: 'http://127.0.0.1:1234/mcp', headers: { Authorization: 'Bearer ephemeral' } };
    const options = buildQoderSdkOptions(entry, { prompt: 'task', systemPromptAppend: persona,
      model: 'Qwen3.8-Flash', reasoningEffort: 'high', proposalTools: [tool('tool_search')],
      mcpConfig: { mcpServers: { hermes: facade, unrelated: { command: 'unwanted' } } } }, controller);
    expect(options).toMatchObject({ auth: { type: 'qodercli' }, pathToQoderCLIExecutable: entry.runtimeScript,
      persistSession: false, systemPrompt: persona, model: 'Qwen3.8-Flash',
      tools: [], skills: [], plugins: [], settingSources: [], memory: {}, strictMcpConfig: true,
      mcpServers: { hermes: facade }, allowedMcpServerNames: ['hermes'], allowedTools: ['mcp__hermes__tool_search'],
      permissionMode: 'default', extraArgs: { 'reasoning-effort': 'high' } });
    expect(options.transport).toBe(ProcessTransport.default);
    expect(Object.keys(options.mcpServers!)).toEqual(['hermes']);
    expect(options.resume).toBeUndefined(); expect(options.continue).toBeUndefined();
    expect(await options.canUseTool!('Bash', {}, {} as never)).toMatchObject({ behavior: 'deny' });
    expect(await options.canUseTool!('mcp__hermes__tool_search', { query: 'x' }, {} as never))
      .toMatchObject({ behavior: 'allow', updatedInput: { query: 'x' } });
  });

  it('clears inherited one-shot SDK auth state without changing the parent environment', () => {
    const base = { QODER_SDK_AUTH_PAYLOAD_FILE: 'stale.json', QODER_AGENT_SDK_ENTRYPOINT: 'stale' };
    const env = buildQoderAgentEnv(entry, undefined, base);
    expect(env.QODER_SDK_AUTH_PAYLOAD_FILE).toBeUndefined();
    expect(env.QODER_AGENT_SDK_ENTRYPOINT).toBeUndefined();
    expect(base.QODER_SDK_AUTH_PAYLOAD_FILE).toBe('stale.json');
  });

  it('closes through SDK on success without waiting for a lingering native process', async () => {
    const f = fixture([result]);
    await runQoderAgentText(entry, { prompt: 'task' }, () => {}, f.create);
    expect(f.close).toHaveBeenCalledOnce();
  });

  it('does not silently accept EOF without a terminal receipt', async () => {
    const f = fixture([]);
    await expect(runQoderAgentText(entry, { prompt: 'task' }, () => {}, f.create)).rejects.toThrow('未返回完成结果');
    expect(f.close).toHaveBeenCalledOnce();
  });

  it('retains its child until actual exit after SDK close returns', async () => {
    let exited = false;
    const close = vi.fn(async () => {});
    const create: QoderQueryFactory = ({ options }) => {
      const child = options!.spawnQoderCLIProcess!({ command: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 80)'], env: process.env, signal: new AbortController().signal });
      child.once('exit', () => { exited = true; });
      return Object.assign((async function* () { yield result; })(), { close }) as never;
    };
    await runQoderAgentText({ hostExe: process.execPath, installDir: '.' }, { prompt: 'task' }, () => {}, create);
    expect(close).toHaveBeenCalledOnce(); expect(exited).toBe(true);
  });

  it('forwards upstream errors and translates login errors, then closes', async () => {
    for (const message of ['upstream 403', 'No qodercli login found']) {
      const f = fixture([{ type: 'result', is_error: true, errors: [message] }]);
      await expect(runQoderAgentText(entry, { prompt: 'task' }, () => {}, f.create))
        .rejects.toThrow(message.startsWith('No') ? 'Qoder 尚未登录' : message);
      expect(f.close).toHaveBeenCalledOnce();
    }
  });

  it.each(['abort', 'inactivity'])('closes an idle SDK query on %s with the right reason', async reason => {
    const abort = new AbortController();
    const close = vi.fn(async () => {});
    const create: QoderQueryFactory = ({ options }) => ({
      close,
      [Symbol.asyncIterator]() { return this; },
      async next() {
        const signal = options!.abortController!.signal;
        if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        return { done: true, value: undefined };
      },
    }) as unknown as ReturnType<QoderQueryFactory>;
    const running = runQoderAgentText(entry, { prompt: 'task', signal: abort.signal, timeoutMs: 20 }, () => {}, create);
    const rejected = expect(running).rejects.toThrow(reason === 'abort' ? '已取消' : '连续没有有效进展');
    if (reason === 'abort') abort.abort();
    await rejected; expect(close).toHaveBeenCalledOnce();
  });

  it('does not launch an already cancelled request', async () => {
    const controller = new AbortController(); controller.abort();
    const f = fixture([result]);
    await expect(runQoderAgentText(entry, { prompt: 'task', signal: controller.signal }, () => {}, f.create)).rejects.toThrow('已取消');
    expect(f.create).not.toHaveBeenCalled();
  });

  it('reads the SDK catalog without submitting a user message or modifying login state', async () => {
    const close = vi.fn(async () => {});
    const create = vi.fn(({ prompt }) => {
      expect(typeof prompt).not.toBe('string');
      return { initializationResult: async () => ({}), close,
        getAvailableModels: async () => [{ value: 'new-model' }, { value: 'disabled', isEnabled: false }] };
    });
    expect(await checkQoderAgentLogin(entry, create as never)).toEqual({ installed: true, loggedIn: true, message: '', models: ['new-model'] });
    expect(close).toHaveBeenCalledOnce();
  });

  it('accepts only the chosen model’s current SDK capabilities for the account text bridge', async () => {
    const model = { value: 'model-fast', displayName: 'Fast', description: '', efforts: ['low', 'high'] };
    const options = buildQoderSdkOptions(entry, { prompt: '', model: 'Fast', reasoningEffort: 'low' }, new AbortController());
    const context = { purpose: 'main' as const, turnIndex: 0, sessionId: 'session', availableModels: [model] };
    expect(await options.resolveModel!(context)).toEqual({ model: 'model-fast', parameters: { reasoningEffort: 'low' } });
    expect(() => options.resolveModel!({ ...context, availableModels: [{ ...model, efforts: ['high'] }] })).toThrow('不支持');
    expect(() => options.resolveModel!({ ...context, availableModels: [{ ...model, isEnabled: false }] })).toThrow('不可用');
  });
});

describe('typed SDK messages and Hermes ownership', () => {
  it('preserves public thinking once per message, including mixed assistant fallback blocks', async () => {
    const frames: QoderAgentFrame[] = [];
    const f = fixture([
      event({ type: 'message_start' }),
      event({ delta: { type: 'thinking_delta', thinking: '公开分析一' } }),
      { type: 'assistant', message: { content: [{ type: 'thinking', thinking: '公开分析一' }, { type: 'text', text: '回答一' }] } },
      event({ type: 'message_start' }),
      { type: 'assistant', message: { content: [{ type: 'thinking', thinking: '公开分析二' }, { type: 'text', text: '回答二' }] } },
      result,
    ]);
    await runQoderAgentText(entry, { prompt: 'task' }, frame => frames.push(frame), f.create);
    expect(frames.filter(f => f.type === 'reasoning').map(f => f.text)).toEqual(['公开分析一', '公开分析二']);
    expect(frames.filter(f => f.type === 'text').map(f => f.text)).toEqual(['回答一', '回答二']);
  });
  it('forwards only explicit queue/retry/compaction metadata and strips unrelated fields', async () => {
    const frames: QoderAgentFrame[] = [];
    const f = fixture([
      { type: 'system', subtype: 'model_queue_status', status: 'queued', request_set_id: 'cycle',
        queue_count: 12, queue_wait_elapsed_ms: 5000, queue_max_wait_ms: 90000, prompt: 'must not leak' },
      { type: 'system', subtype: 'model_queue_status', status: 'ready' },
      { type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 3, retry_delay_ms: 2000, error: 'secret raw error' },
      { type: 'system', subtype: 'status', status: 'compacting' },
      { type: 'system', subtype: 'command_lifecycle', status: 'queued' },
      { type: 'system', subtype: 'heartbeat' }, result,
    ]);
    await runQoderAgentText(entry, { prompt: 'task' }, frame => frames.push(frame), f.create);
    expect(frames.map(f => f.type === 'activity' && f.activity.phase)).toEqual(['queued', 'waiting', 'retrying', 'compacting']);
    expect(frames[0]).toMatchObject({ activity: { queueCount: 12, queueElapsedMs: 5000 } });
    expect(JSON.stringify(frames)).not.toMatch(/must not leak|secret raw error/);
  });
  it.each(['tool_search', 'message_agent'])('returns original %s proposals to Hermes before native retry', async name => {
    const f = fixture([assistant(name, { text: '中文' }), event({ delta: { type: 'text_delta', text: 'must not leak' } })]);
    const frames: QoderAgentFrame[] = [];
    await runQoderAgentText(entry, { prompt: 'task', proposalTools: [tool(name)] }, frame => frames.push(frame), f.create);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ type: 'tool_proposal', calls: [{ function: { name, arguments: '{"text":"中文"}' } }] });
    expect(f.close).toHaveBeenCalledOnce();
  });

  it.each([false, true])('captures all three staggered tools once at the message boundary (original: %s)', async original => {
    const frames: QoderAgentFrame[] = [];
    const batches = () => frames.filter(f => f.type === 'tool_batch' || f.type === 'tool_proposal');
    const f = fixture((async function* () {
      yield event({ type: 'message_start' });
      for (let index = 0; index < 3; index++) {
        yield event({ type: 'content_block_start', index, content_block: { type: 'tool_use',
          name: original ? 'skill_view' : 'mcp__hermes__skill_view', input: {} } });
        yield event({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: '{"path":' } });
        yield event({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: `"${index}.md"}` } });
        yield event({ type: 'content_block_stop', index });
        await delay(45);
        expect(batches()).toHaveLength(0);
      }
      yield event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } });
      yield event({ type: 'message_stop' });
      yield assistant('skill_view', { path: 'duplicate' });
      yield result;
    })());
    await runQoderAgentText(entry, { prompt: 'task', proposalTools: [tool('skill_view')] }, frame => frames.push(frame), f.create);
    expect(batches()).toHaveLength(1);
    expect(batches()[0]).toMatchObject({ type: original ? 'tool_proposal' : 'tool_batch', calls: [0, 1, 2].map(i =>
      ({ function: { name: 'skill_view', arguments: `{"path":"${i}.md"}` } })) });
  });

  it.each([undefined, []])('does not expose excluded tools', async proposalTools => {
    const f = fixture([assistant('message_agent', {}), result]);
    const frames: QoderAgentFrame[] = [];
    await runQoderAgentText(entry, { prompt: 'task', proposalTools }, f => frames.push(f), f.create);
    expect(frames.filter(f => f.type === 'tool_proposal' || f.type === 'tool_batch')).toEqual([]);
  });

  it.each(['incomplete', 'invalid'])('rejects %s tool arguments without executing a partial batch', async kind => {
    const f = fixture([event({ type: 'message_start' }), event({ type: 'content_block_start', index: 0,
      content_block: { type: 'tool_use', name: 'skill_view', input: {} } }),
    ...(kind === 'invalid' ? [event({ type: 'content_block_delta', index: 0,
      delta: { type: 'input_json_delta', partial_json: 'broken' } })] : []),
    event({ type: 'content_block_stop', index: 0 }), result]);
    const frames: QoderAgentFrame[] = [];
    await expect(runQoderAgentText(entry, { prompt: 'task', proposalTools: [tool('skill_view')] }, f => frames.push(f), f.create))
      .rejects.toThrow(kind === 'invalid' ? '不是有效 JSON' : '缺少消息结束标记');
    expect(frames.filter(f => f.type === 'tool_proposal' || f.type === 'tool_batch')).toEqual([]);
  });

  it('deduplicates assistant text snapshots and resets at the next model message', async () => {
    const f = fixture([event({ type: 'message_start' }), event({ delta: { type: 'text_delta', text: 'one' } }),
      { type: 'assistant', message: { content: [{ text: 'one' }] } }, event({ type: 'message_start' }),
      { type: 'assistant', message: { content: [{ text: 'two' }] } }, result]);
    const text: string[] = [];
    await runQoderAgentText(entry, { prompt: 'task' }, frame => { if (frame.type === 'text') text.push(frame.text); }, f.create);
    expect(text).toEqual(['one', 'two']);
  });
});
