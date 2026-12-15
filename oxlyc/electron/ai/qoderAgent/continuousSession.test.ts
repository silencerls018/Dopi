import { describe, expect, it, vi } from 'vitest';
import { QoderContinuousSessions, type ChatMessage } from './continuousSession';
import type { QoderAgentLaunchInput, QoderAgentFrame } from './workerLaunch';
import { toolAlias, type ChatToolCall, type startToolBridge } from './toolBridge';

type BridgeConfig = Awaited<ReturnType<typeof startToolBridge>>['config'];
type Receipt = { result: { content: { text: string }[] } };

const entry = { hostExe: '/qoder', installDir: '/' };
const tools = [{ type: 'function' as const, function: { name: 'save_plan' } }];
const selection = { required: false, tools };
const initial: ChatMessage[] = [{ role: 'system', content: 'director' }, { role: 'user', content: 'write plan' }];
const append = (messages: ChatMessage[], calls: ChatToolCall[], content: string, text = ''): ChatMessage[] => [...messages,
  { role: 'assistant', content: text || null, tool_calls: calls },
  ...calls.map(call => ({ role: 'tool', tool_call_id: call.id, content }))];
async function call(input: QoderAgentLaunchInput, name = 'save_plan', args = {}) {
  const config = (input.mcpConfig as BridgeConfig).mcpServers.hermes;
  return (await fetch(config.url, { method: 'POST', headers: config.headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json() as Promise<Receipt>;
}
const untilAbort = (input: QoderAgentLaunchInput) => new Promise<void>(resolve => {
  if (input.signal?.aborted) resolve(); else input.signal?.addEventListener('abort', () => resolve(), { once: true });
});

describe('continuous Qoder tools through Hermes', () => {
  it('resumes after Hermes trims content and canonicalizes JSON, including Unicode and key order', async () => {
    const receipt = 'REAL_HERMES_RECEIPT';
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput, frame: (f: QoderAgentFrame) => void) => {
      frame({ type: 'text', text: '读取资料。\n\n' });
      const response = await call(input, 'save_plan', { z: '中文', a: { y: 1, x: true } });
      expect(response.result.content[0].text).toBe(receipt);
      frame({ type: 'text', text: 'done' });
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const run = (m: ChatMessage[]) => pool.run(entry, 'prompt', 'director', () => {}, new AbortController().signal, 1000, selection, 'Auto', m);
    try {
      const calls = (await run(initial))!;
      const canonical = calls.map(c => ({ ...c, function: { ...c.function, arguments: '{"a":{"x":true,"y":1},"z":"\\u4e2d\\u6587"}' } }));
      expect(await run(append(initial, canonical, receipt, '读取资料。'))).toBeUndefined();
      expect(worker).toHaveBeenCalledTimes(1);
    } finally { await pool.close(); }
  });

  it.each(['arguments', 'tool', 'content', 'id'])('does not reuse a session after a semantic %s change', async field => {
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput) => {
      void call(input, 'save_plan', { value: 1 }).catch(() => {}); await untilAbort(input);
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const run = (m: ChatMessage[]) => pool.run(entry, 'prompt', 'director', () => {}, new AbortController().signal, 1000, selection, 'Auto', m);
    try {
      const calls = (await run(initial))!;
      const edited = structuredClone(calls);
      const messages = append(initial, edited, 'receipt');
      if (field === 'arguments') edited[0].function.arguments = '{"value":"1"}';
      if (field === 'tool') edited[0].function.name = 'different_tool';
      if (field === 'content') messages[2].content = 'different meaning';
      if (field === 'id') edited[0].id = 'changed_id';
      await run(messages);
      expect(worker).toHaveBeenCalledTimes(2);
    } finally { await pool.close(); }
  });

  it('returns a complete stream batch before a serial native scheduler dispatches its later calls', async () => {
    const receipts: string[] = [];
    const batch = [0, 1, 2].map(index => ({ id: `stream_${index}`, type: 'function' as const,
      function: { name: 'save_plan', arguments: JSON.stringify({ index }) } }));
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput, frame: (f: QoderAgentFrame) => void) => {
      // First invocation can arrive before stdout's end-of-message boundary.
      const first = call(input, 'save_plan', { index: 0 });
      await new Promise(resolve => setTimeout(resolve, 50));
      frame({ type: 'tool_batch', calls: batch });
      receipts.push((await first).result.content[0].text);
      for (const index of [1, 2]) {
        await new Promise(resolve => setTimeout(resolve, 45));
        receipts.push((await call(input, 'save_plan', { index })).result.content[0].text);
      }
      frame({ type: 'text', text: 'done after all receipts' });
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, streamToolBatches: true, log: () => {} });
    const run = (m: ChatMessage[]) => pool.run(entry, 'prompt', 'director', () => {}, new AbortController().signal, 1000, selection, 'Auto', m);
    try {
      const calls = (await run(initial))!;
      expect(calls).toEqual(batch);
      const messages = append(initial, calls, 'unused');
      messages.slice(-3).forEach((message, index) => { message.content = `receipt_${index}`; });
      expect(await run(messages)).toBeUndefined();
      expect(receipts).toEqual(['receipt_0', 'receipt_1', 'receipt_2']);
      expect(worker).toHaveBeenCalledTimes(1);
    } finally { await pool.close(); }
  });
  it('uses a new worker after a proxy change while preserving the real tool receipt', async () => {
    let route = 'proxy';
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput, frame: (f: QoderAgentFrame) => void) => {
      if (worker.mock.calls.length === 1) { void call(input).catch(() => {}); await untilAbort(input); }
      else { expect(input.prompt).toContain('REAL_RECEIPT'); frame({ type: 'text', text: 'done' }); }
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, runtimeKey: () => route, log: () => {} });
    const run = (messages: ChatMessage[]) => pool.run(entry, JSON.stringify(messages), 'role', () => {}, new AbortController().signal, 1000, selection, 'Auto', messages);
    try {
      const proposed = (await run(initial))!;
      route = 'direct';
      expect(worker).toHaveBeenCalledTimes(1);
      await run(append(initial, proposed, 'REAL_RECEIPT'));
      expect(worker).toHaveBeenCalledTimes(2);
    } finally { await pool.close(); }
  });
  it('returns original-name proposals once and restarts with the real Hermes receipt', async () => {
    const proposal = { id: 'outer_call', type: 'function' as const, function: { name: 'save_plan', arguments: '{"text":"original"}' } };
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput, frame: (f: QoderAgentFrame) => void) => {
      expect(input.proposalTools).toEqual(tools);
      if (worker.mock.calls.length === 1) frame({ type: 'tool_proposal', calls: [proposal] });
      else {
        expect(input.prompt).toContain('real Hermes receipt');
        frame({ type: 'text', text: 'completed from receipt' });
      }
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const run = (messages: ChatMessage[]) => pool.run(entry, JSON.stringify(messages), 'role', () => {}, new AbortController().signal, 1000, selection, 'Auto', messages);
    try {
      const calls = (await run(initial))!;
      expect(calls).toEqual([proposal]);
      expect(await run(append(initial, calls, 'real Hermes receipt'))).toBeUndefined();
      expect(worker).toHaveBeenCalledTimes(2);
    } finally { await pool.close(); }
  });
  it('continues one worker beyond the old deadline while reasoning and text progress arrive', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    let emit!: (frame: QoderAgentFrame) => void, complete!: () => void;
    const worker = vi.fn(async (_entry, _input, onFrame) => {
      emit = onFrame; await new Promise<void>(resolve => { complete = resolve; });
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const text: string[] = [];
    try {
      const running = pool.run(entry, 'p', '', chunk => text.push(chunk), new AbortController().signal, 100,
        { required: false, tools: [] }, 'Flash', initial);
      for (let i = 0; i < 5; i++) {
        await vi.advanceTimersByTimeAsync(80); emit({ type: 'progress', activity: 'reasoning' });
      }
      expect(text).toEqual([]); expect(worker).toHaveBeenCalledTimes(1);
      emit({ type: 'text', text: 'finished' }); complete();
      expect(await running).toBeUndefined(); expect(text).toEqual(['finished']);
    } finally { await pool.close(); vi.useRealTimers(); }
  });
  it('rebuilds when the named conversation context changes despite otherwise identical history', async () => {
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput) => {
      void call(input).catch(() => {}); await untilAbort(input);
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const named = initial.map(message => ({ ...message, name: 'context-one' }));
    const run = (messages: ChatMessage[]) => pool.run(entry, 'prompt', 'role', () => {}, new AbortController().signal, 1000, selection, 'Auto', messages);
    try {
      const calls = (await run(named))!;
      const next = append(named, calls, 'real receipt'); next[1] = { ...next[1], name: 'context-two' };
      await run(next); expect(worker).toHaveBeenCalledTimes(2);
    } finally { await pool.close(); }
  });
  it('awaits the same closing worker when cancellation overlaps backend shutdown', async () => {
    let stopped = false, launched!: () => void;
    const started = new Promise<void>(resolve => { launched = resolve; });
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput) => {
      launched(); await untilAbort(input);
      await new Promise(resolve => setTimeout(resolve, 60)); stopped = true;
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const abort = new AbortController();
    const pending = pool.run(entry, 'prompt', 'role', () => {}, abort.signal, 1000, { required: false, tools: [] }, 'Auto', initial);
    const rejected = expect(pending).rejects.toThrow('已取消');
    await started; abort.abort(); await pool.close();
    expect(stopped).toBe(true); await rejected;
  });
  it('reuses one worker and delivers only real external results over several turns', async () => {
    const received: Receipt[] = [];
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput, frame: (f: QoderAgentFrame) => void) => {
      frame({ type: 'text', text: 'saving' });
      received.push(await call(input));
      received.push(await call(input));
      frame({ type: 'text', text: 'finished' });
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const output: string[] = [];
    const run = (m: ChatMessage[]) => pool.run(entry, 'prompt', 'director', text => output.push(text), new AbortController().signal, 1000, selection, 'Auto', m);
    try {
      const first = (await run(initial))!;
      expect(received).toEqual([]); // worker is parked, no fabricated success
      const messages = append(initial, first, '{"version":1}', 'saving');
      const second = (await run(messages))!;
      expect(received[0].result.content[0].text).toBe('{"version":1}');
      expect(await run(append(messages, second, '{"version":2}'))).toBeUndefined();
      expect(received[1].result.content[0].text).toBe('{"version":2}');
      expect(worker).toHaveBeenCalledTimes(1);
      expect(output.join('')).toBe('savingfinished');
    } finally { await pool.close(); }
  });
  it('returns parallel proposals together and waits for all corresponding results', async () => {
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput) => {
      await Promise.all([call(input, 'save_plan', { part: 1 }), call(input, 'save_plan', { part: 2 })]);
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const run = (m: ChatMessage[]) => pool.run(entry, 'prompt', 'director', () => {}, new AbortController().signal, 1000, selection, 'Auto', m);
    try {
      const calls = (await run(initial))!;
      expect(calls).toHaveLength(2);
      expect(await run(append(initial, calls, 'actual'))).toBeUndefined();
      expect(worker).toHaveBeenCalledTimes(1);
    } finally { await pool.close(); }
  });
  it('never reuses a tool id across changed history/model/tools and closes abandoned workers', async () => {
    let stopped = 0;
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput) => {
      void call(input).catch(() => {});
      await untilAbort(input); stopped++;
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, log: () => {} });
    const run = (m: ChatMessage[], model = 'Auto', s = selection, effort = 'low') => pool.run(entry, 'prompt', 'director', () => {}, new AbortController().signal, 1000, s, model, m, effort);
    try {
      let messages = initial;
      let calls = (await run(messages))!;
      messages = append(messages, calls, 'actual');
      calls = (await run(messages, 'Flash'))!;
      expect(stopped).toBe(1);
      messages = append(messages, calls, 'actual');
      messages[0] = { role: 'system', content: 'a different project' };
      calls = (await run(messages, 'Flash'))!;
      expect(stopped).toBe(2);
      await run(append(messages, calls, 'actual'), 'Flash', selection, 'high');
      expect(stopped).toBe(3);
      expect(worker).toHaveBeenCalledTimes(4);
      expect(worker.mock.calls[3][1].reasoningEffort).toBe('high');
    } finally { await pool.close(); }
    expect(stopped).toBe(4);
  });
  it('cancels an active continuation and expires abandoned tool waits', async () => {
    let stopped = 0;
    const worker = vi.fn(async (_entry, input: QoderAgentLaunchInput) => {
      void call(input).catch(() => {});
      await untilAbort(input); stopped++;
    });
    const pool = new QoderContinuousSessions({ runWorker: worker, idleMs: 30, log: () => {} });
    const controller = new AbortController();
    const run = (m: ChatMessage[]) => pool.run(entry, 'prompt', 'director', () => {}, controller.signal, 1000, selection, 'Auto', m);
    try {
      const calls = (await run(initial))!;
      const next = run(append(initial, calls, 'actual'));
      controller.abort();
      await expect(next).rejects.toThrow('已取消');
      await vi.waitFor(() => expect(stopped).toBe(1));
      const other = new AbortController();
      await pool.run(entry, 'p', 'director', () => {}, other.signal, 1000, selection, 'Auto', initial);
      await vi.waitFor(() => expect(stopped).toBe(2));
    } finally { await pool.close(); }
  });
  it('reports upstream errors and per-turn timeout instead of a false stop', async () => {
    const broken = new QoderContinuousSessions({ runWorker: async () => { throw new Error('upstream failed'); }, log: () => {} });
    await expect(broken.run(entry, 'p', '', () => {}, new AbortController().signal, 1000, selection, 'Auto', initial)).rejects.toThrow('upstream failed');
    await broken.close();
    const slow = new QoderContinuousSessions({ runWorker: async (_e, input) => untilAbort(input), log: () => {} });
    await expect(slow.run(entry, 'p', '', () => {}, new AbortController().signal, 30, selection, 'Auto', initial)).rejects.toThrow('响应超时');
    await slow.close();
  });
  it('keeps aliases stable, recognizable and inside the model tool-name limit', () => {
    expect(toolAlias('kanban_save_draft')).toBe('kanban_save_draft');
    const long = 'kanban_' + 'x'.repeat(56);
    expect(toolAlias(long).length + 'mcp__hermes__'.length).toBeLessThanOrEqual(64);
    expect(toolAlias(long)).not.toBe(toolAlias(long.slice(0, -1) + 'y'));
  });
});
