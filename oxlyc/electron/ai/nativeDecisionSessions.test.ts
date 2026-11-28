import { describe, expect, it, vi } from 'vitest';
import { NativeDecisionSessions, nativeDecisionPrompt, type NativeDecision, type NativeDecisionWorker } from './nativeDecisionSessions';
import type { ChatMessage } from './qoderAgent/continuousSession';
import type { ChatToolCall, ToolSelection } from './qoderAgent/toolBridge';

const entry = { hostExe: 'fixture', installDir: 'fixture' };
const selection: ToolSelection = { required: false, tools: [{ type: 'function', function: { name: 'read_file', parameters: { type: 'object' } } }] };
const initial: ChatMessage[] = [{ role: 'system', content: 'role' }, { role: 'user', content: 'OLD_HISTORY' },
  { role: 'assistant', content: 'old response' }, { role: 'user', content: 'CURRENT_TASK' }];
const calls = (id: string): ChatToolCall[] => [{ id, type: 'function', function: { name: 'read_file', arguments: '{"path":"actual"}' } }];
const append = (messages: ChatMessage[], proposed: ChatToolCall[], result: string, content: string | null = null): ChatMessage[] =>
  [...messages, { role: 'assistant', content, tool_calls: proposed },
    ...proposed.map(call => ({ role: 'tool', tool_call_id: call.id, content: result }))];

function fixture(replies?: NativeDecision[], idleMs = 120000, runtimeKey?: () => string) {
  const workers: NativeDecisionWorker[] = [];
  const prompts: string[] = [];
  let ordinal = 0;
  const create = vi.fn(() => {
    let alive = true;
    const worker: NativeDecisionWorker = { get alive() { return alive; },
      run: vi.fn(async (prompt, _selection, onText) => {
        prompts.push(prompt);
        const reply = replies?.shift() ?? { content: '', calls: calls(`call_${++ordinal}`), reusable: true };
        if (reply.content) onText(reply.content);
        return reply;
      }), close: vi.fn(async () => { alive = false; }) };
    workers.push(worker); return worker;
  });
  const pool = new NativeDecisionSessions({ label: 'fixture', createWorker: create, log: () => {}, idleMs, runtimeKey });
  const run = (messages: ChatMessage[], extra: { model?: string; system?: string; tools?: ToolSelection; effort?: string; entry?: typeof entry; signal?: AbortSignal } = {}) =>
    pool.run(extra.entry ?? entry, 'FALLBACK', extra.system ?? 'role', () => {}, extra.signal ?? new AbortController().signal,
      1000, extra.tools ?? selection, extra.model ?? 'model', messages, extra.effort ?? 'low');
  return { workers, prompts, create, pool, run };
}

describe('native decision sessions through the real Hermes transcript', () => {
  it('reuses after Hermes trims content and re-encodes Unicode/key order in tool arguments', async () => {
    const proposal = [{ ...calls('unicode')[0], function: { name: 'read_file', arguments: '{"path":"中文","nested":{"b":2,"a":1}}' } }];
    const f = fixture([{ content: '读取文件。\n', calls: proposal, reusable: true }]);
    try {
      await f.run(initial);
      const encoded = [{ ...proposal[0], function: { ...proposal[0].function,
        arguments: '{"nested": { "a": 1, "b": 2 }, "path":"\\u4e2d\\u6587"}' } }];
      await f.run(append(initial, encoded, 'REAL_RESULT', '读取文件。'));
      expect(f.create).toHaveBeenCalledTimes(1);
      expect(f.prompts[1]).not.toContain('OLD_HISTORY');
      expect(f.prompts[1]).toContain('REAL_RESULT');
    } finally { await f.pool.close(); }
  });
  it.each(['id', 'tool', 'arguments', 'content'])('still restarts after a semantic assistant %s change', async field => {
    const f = fixture([{ content: 'original', calls: calls('original'), reusable: true }]);
    try {
      const proposed = (await f.run(initial))!;
      const changed = structuredClone(proposed);
      if (field === 'id') changed[0].id = 'different';
      if (field === 'tool') changed[0].function.name = 'another_tool';
      if (field === 'arguments') changed[0].function.arguments = '{"path":"different"}';
      await f.run(append(initial, changed, 'REAL_RESULT', field === 'content' ? 'different' : 'original'));
      expect(f.create).toHaveBeenCalledTimes(2);
      expect(f.prompts[1]).toContain('OLD_HISTORY');
    } finally { await f.pool.close(); }
  });
  it('finishes an active request on its original route and rebuilds the next continuation after a network change', async () => {
    let route = 'proxy';
    const f = fixture(undefined, 120000, () => route);
    try {
      const first = (await f.run(initial))!;
      let release!: (decision: NativeDecision) => void;
      f.workers[0].run = vi.fn(() => new Promise(resolve => { release = resolve; }));
      const next = append(initial, first, 'FIRST_RESULT');
      const active = f.run(next);
      route = 'direct';
      expect(f.workers[0].alive).toBe(true);
      release({ content: '', calls: calls('second'), reusable: true });
      const second = (await active)!;
      expect(f.workers[0].alive).toBe(true);
      await f.run(append(next, second, 'SECOND_RESULT', ''));
      expect(f.create).toHaveBeenCalledTimes(2);
      expect(f.workers[0].alive).toBe(false);
      expect(f.prompts.at(-1)).toContain('SECOND_RESULT');
    } finally { await f.pool.close(); }
  });
  it('sends the initial history once, then only host-assigned calls and real new results, and closes on final answer', async () => {
    const f = fixture([{ content: 'proposal', calls: calls('call_first'), reusable: true },
      { content: '', calls: calls('call_second'), reusable: true }, { content: 'finished', calls: [], reusable: true }]);
    try {
      const first = (await f.run(initial))!;
      const next = append(initial, first, 'REAL_FIRST_RESULT', 'proposal');
      const second = (await f.run(next))!;
      expect(await f.run(append(next, second, 'REAL_SECOND_RESULT', ''))).toBeUndefined();
      expect(f.create).toHaveBeenCalledTimes(1);
      expect(f.prompts[0].match(/CURRENT_TASK/g)).toHaveLength(1);
      expect(f.prompts[1]).not.toContain('OLD_HISTORY');
      expect(f.prompts[1]).not.toContain('CURRENT_TASK');
      expect(f.prompts[1]).toContain('call_first');
      expect(f.prompts[1]).toContain('REAL_FIRST_RESULT');
      expect(f.prompts[2]).not.toContain('REAL_FIRST_RESULT');
      expect(f.prompts[2]).toContain('REAL_SECOND_RESULT');
      expect(f.workers[0].alive).toBe(false);
    } finally { await f.pool.close(); }
  });
  it.each(['entry', 'system', 'model', 'effort', 'tools', 'history'])('restarts rather than sharing a changed %s', async change => {
    const f = fixture();
    try {
      const proposed = (await f.run(initial))!;
      const next = append(initial, proposed, 'REAL_RESULT');
      const extra: Parameters<typeof f.run>[1] = {};
      if (change === 'entry') extra.entry = { ...entry, hostExe: 'another' };
      if (change === 'system') extra.system = 'different role';
      if (change === 'model') extra.model = 'another model';
      if (change === 'effort') extra.effort = 'max';
      if (change === 'tools') extra.tools = { ...selection, tools: [{ type: 'function', function: { name: 'other_tool' } }] };
      if (change === 'history') next[0] = { role: 'system', content: 'different project' };
      await f.run(next, extra);
      expect(f.create).toHaveBeenCalledTimes(2);
      expect(f.workers[0].alive).toBe(false);
      expect(f.prompts[1]).toContain('CURRENT_TASK');
    } finally { await f.pool.close(); }
  });
  it('keeps a process when tool_choice changes after a required initial proposal', async () => {
    const f = fixture();
    try {
      const proposed = (await f.run(initial, { tools: { ...selection, required: true } }))!;
      await f.run(append(initial, proposed, 'REAL_RESULT'));
      expect(f.create).toHaveBeenCalledTimes(1);
      expect(f.prompts[1]).not.toContain('OLD_HISTORY');
    } finally { await f.pool.close(); }
  });
  it('requires all distinct parallel results and does not resume on incomplete or spoofed call IDs', async () => {
    const f = fixture([{ content: '', calls: [...calls('call_a'), ...calls('call_b')], reusable: true }]);
    try {
      const proposed = (await f.run(initial))!;
      const next = append(initial, proposed, 'REAL');
      next[next.length - 1] = { role: 'tool', tool_call_id: 'call_a', content: 'DUPLICATED_ID' };
      await f.run(next);
      expect(f.create).toHaveBeenCalledTimes(2);
      expect(f.workers[0].alive).toBe(false);
    } finally { await f.pool.close(); }
  });
  it('never retains a worker after early raw-tool capture and never carries state into another user task', async () => {
    const f = fixture([{ content: '', calls: calls('raw'), reusable: false }]);
    try {
      const proposed = (await f.run(initial))!;
      expect(f.workers[0].alive).toBe(false);
      await f.run(append(initial, proposed, 'REAL'));
      await f.run([...initial, { role: 'user', content: 'NEW_TASK' }]);
      expect(f.create).toHaveBeenCalledTimes(3);
    } finally { await f.pool.close(); }
  });
  it('rejects concurrent replay while the same continuation is running', async () => {
    const f = fixture();
    let release!: (value: NativeDecision) => void;
    try {
      const proposed = (await f.run(initial))!;
      f.workers[0].run = vi.fn(() => new Promise(resolve => { release = resolve; }));
      const next = append(initial, proposed, 'REAL');
      const running = f.run(next);
      await expect(f.run(next)).rejects.toThrow('已有请求');
      release({ content: '', calls: [], reusable: true });
      await running;
      expect(f.create).toHaveBeenCalledTimes(1);
    } finally { await f.pool.close(); }
  });
  it('reclaims an idle tool wait and rejects all new requests after shutdown', async () => {
    const f = fixture(undefined, 15);
    await f.run(initial);
    await vi.waitFor(() => expect(f.workers[0].alive).toBe(false));
    await f.pool.close();
    await expect(f.run(initial)).rejects.toThrow('已取消');
  });
  it('cancels active workers without retaining the failed continuation', async () => {
    const f = fixture();
    const controller = new AbortController();
    try {
      const proposed = (await f.run(initial))!;
      f.workers[0].run = vi.fn((_p, _s, _t, signal) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('已取消')), { once: true });
      }));
      const running = f.run(append(initial, proposed, 'REAL'), { signal: controller.signal });
      controller.abort();
      await expect(running).rejects.toThrow('已取消');
      expect(f.workers[0].alive).toBe(false);
    } finally { await f.pool.close(); }
  });
  it('preserves structured content and tool identity once without mixing system instructions into data', () => {
    const messages: ChatMessage[] = [{ role: 'system', content: 'SYSTEM_SECRET' },
      { role: 'user', content: [{ type: 'text', text: 'USER_ONCE' }, { type: 'image_url', image_url: { url: 'fixture:image' } }] },
      ...append([], calls('real_id'), 'REAL_RESULT')];
    const text = nativeDecisionPrompt(messages, 'DUPLICATE_FALLBACK');
    expect(text).not.toContain('SYSTEM_SECRET');
    expect(text).not.toContain('DUPLICATE_FALLBACK');
    expect(text.match(/USER_ONCE/g)).toHaveLength(1);
    expect(text).toContain('fixture:image');
    expect(text).toContain('real_id');
    expect(text).toContain('REAL_RESULT');
  });
  it('separates the current user turn from completed history without dropping either', () => {
    const history: ChatMessage[] = [{ role: 'user', content: 'OLD_TASK' }, { role: 'assistant', content: 'OLD_DONE' }];
    const current: ChatMessage[] = [{ role: 'user', content: 'REPAIR_EXISTING_NODE' }, ...append([], calls('repair_id'), 'REAL_REPAIR_RESULT')];
    const text = nativeDecisionPrompt([...history, ...current], 'FALLBACK');
    const payload = JSON.parse(text.slice(text.indexOf('{')));
    expect(payload.history_before_current_turn).toEqual(history);
    expect(payload.current_turn).toEqual(current);
    expect(text.match(/REPAIR_EXISTING_NODE/g)).toHaveLength(1);
  });
  it('waits for cancellation cleanup already in progress when HTTP shutdown starts', async () => {
    const f = fixture(), controller = new AbortController();
    const proposed = (await f.run(initial))!;
    let release!: () => void;
    f.workers[0].close = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    f.workers[0].run = vi.fn((_p, _s, _t, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('已取消')), { once: true });
    }));
    const running = f.run(append(initial, proposed, 'REAL'), { signal: controller.signal });
    const rejected = expect(running).rejects.toThrow('已取消');
    controller.abort();
    let closed = false;
    const closing = f.pool.close().then(() => { closed = true; });
    await Promise.resolve();
    expect(closed).toBe(false);
    expect(f.workers[0].close).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([closing, rejected]);
    expect(closed).toBe(true);
  });
});
