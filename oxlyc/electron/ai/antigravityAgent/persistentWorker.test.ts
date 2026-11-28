import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createAntigravityDecisionWorker } from './workerLaunch';
import type { ToolSelection } from '../qoderAgent/toolBridge';

const tools: ToolSelection = { required: false, tools: [{ type: 'function', function: { name: 'read_file' } }] };
function fixture() {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr, exitCode: null as number | null,
    signalCode: null as string | null, kill: vi.fn(() => { child.exitCode = 0; child.emit('close', 0); return true; }) });
  const inputs: string[] = [];
  stdin.on('data', chunk => inputs.push(chunk.toString()));
  let agent = '';
  const launch = vi.fn((_bin: string, _args: string[], options: { cwd: string }) => {
    agent = readFileSync(path.join(options.cwd, '.agents/agents/oxlyc-model/agent.md'), 'utf8');
    return child;
  }) as never;
  const frame = (value: unknown) => stdout.write(JSON.stringify(value) + '\n');
  const result = (output: unknown, status = 'SUCCESS') => frame({ event: 'result', result: { status, structured_output: output, error: 'upstream error' } });
  return { child, inputs, launch, frame, result, agent: () => agent };
}

describe('persistent Antigravity stream-json driver', () => {
  it('keeps generating structured proposals beyond the original deadline while chunks arrive', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const f = fixture(), text: string[] = [];
    const worker = createAntigravityDecisionWorker({ hostExe: 'agy', installDir: '/' }, 'role', tools, undefined, undefined, f.launch);
    try {
      const running = worker.run('task', tools, value => text.push(value), new AbortController().signal, 100);
      for (let i = 0; i < 4; i++) {
        await vi.advanceTimersByTimeAsync(80);
        f.frame({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'unvalidated' } });
      }
      expect(text).toEqual([]);
      f.result({ content: 'plan', tool_calls: [{ name: 'read_file', arguments: { path: 'actual' } }] });
      expect((await running).calls).toHaveLength(1); expect(worker.alive).toBe(true);
    } finally { await worker.close(); vi.useRealTimers(); }
  });
  it('does not renew waiting on unrelated heartbeat frames', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const f = fixture();
    const worker = createAntigravityDecisionWorker({ hostExe: 'agy', installDir: '/' }, 'role', tools, undefined, undefined, f.launch);
    try {
      const running = worker.run('task', tools, () => {}, new AbortController().signal, 100);
      const rejected = expect(running).rejects.toThrow('没有有效进展');
      await vi.advanceTimersByTimeAsync(80); f.frame({ event: 'heartbeat' });
      await vi.advanceTimersByTimeAsync(21); await rejected; expect(worker.alive).toBe(false);
    } finally { await worker.close(); vi.useRealTimers(); }
  });
  it('keeps stdin open after each result and sends the role contract only once', async () => {
    const f = fixture();
    const worker = createAntigravityDecisionWorker({ hostExe: 'agy', installDir: '/' }, 'ROLE_ONCE', tools, 'Gemini', undefined, f.launch);
    const text: string[] = [];
    try {
      const first = worker.run('INITIAL_HISTORY', tools, value => text.push(value), new AbortController().signal, 1000);
      f.result({ content: 'proposal', tool_calls: [{ name: 'read_file', arguments: { path: 'actual' } }] });
      expect((await first).calls[0].function.name).toBe('read_file');
      expect(f.child.stdin.writableEnded).toBe(false);
      expect(f.child.kill).not.toHaveBeenCalled();
      const second = worker.run('REAL_RESULT_ONLY', tools, value => text.push(value), new AbortController().signal, 1000);
      f.result({ content: 'finished', tool_calls: [] });
      expect((await second).calls).toEqual([]);
      expect(text).toEqual(['proposal', 'finished']);
      const payload = f.inputs.map(line => JSON.parse(line).message.content);
      expect(f.agent()).toContain('ROLE_ONCE');
      expect(payload[0]).not.toContain('ROLE_ONCE');
      expect(payload[0]).toContain('INITIAL_HISTORY');
      expect(payload[1]).toContain('REAL_RESULT_ONLY');
      expect(payload[1]).not.toContain('ROLE_ONCE');
      expect(payload[1]).not.toContain('INITIAL_HISTORY');
      expect(f.launch).toHaveBeenCalledTimes(1);
    } finally { await worker.close(); }
    expect(f.child.kill).toHaveBeenCalledTimes(1);
  });
  it('buffers structured JSON until validation and rejects invalid native results without any visible plan', async () => {
    const f = fixture();
    const worker = createAntigravityDecisionWorker({ hostExe: 'agy', installDir: '/' }, 'role', tools, undefined, undefined, f.launch);
    const text: string[] = [];
    try {
      const running = worker.run('task', tools, value => text.push(value), new AbortController().signal, 1000);
      f.frame({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'unvalidated' } });
      expect(text).toEqual([]);
      f.result({ content: 'invalid', tool_calls: [{ name: 'not_provided', arguments: {} }] });
      await expect(running).rejects.toThrow('未提供');
      expect(text).toEqual([]);
      expect(worker.alive).toBe(false);
    } finally { await worker.close(); }
  });
  it('aborts an unexpected native tool before accepting any proposal', async () => {
    const f = fixture();
    const worker = createAntigravityDecisionWorker({ hostExe: 'agy', installDir: '/' }, 'role', tools, undefined, undefined, f.launch);
    try {
      const running = worker.run('task', tools, () => {}, new AbortController().signal, 1000);
      f.frame({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'write_to_file' } });
      f.frame({ event: 'step_update', step_update: { step_type: 'tool', tool_name: 'finish' } });
      f.result({ content: '', tool_calls: [{ name: 'read_file', arguments: {} }] });
      await expect(running).rejects.toMatchObject({ code: 'native_tool_attempt', status: 422 });
      expect(worker.alive).toBe(false);
    } finally { await worker.close(); }
  });
  it('cancels an open turn and releases the process without dispatching a proposal', async () => {
    const f = fixture(), abort = new AbortController();
    const worker = createAntigravityDecisionWorker({ hostExe: 'agy', installDir: '/' }, 'role', tools, undefined, undefined, f.launch);
    const running = worker.run('task', tools, () => {}, abort.signal, 1000);
    abort.abort();
    await expect(running).rejects.toThrow('已取消');
    await worker.close();
    expect(f.child.kill).toHaveBeenCalledTimes(1);
  });
});
