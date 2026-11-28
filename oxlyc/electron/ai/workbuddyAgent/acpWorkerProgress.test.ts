import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkBuddyAcpWorker } from './acpWorker';

afterEach(() => vi.useRealTimers());
function fixture() {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr, exitCode: null as number | null,
    signalCode: null as string | null, kill: vi.fn(() => { child.exitCode = 0; child.emit('close', 0); return true; }) });
  const frame = (value: unknown) => stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value as object }) + '\n');
  let promptId: number | undefined;
  stdin.on('data', chunk => {
    const request = JSON.parse(chunk.toString());
    if (request.method === 'initialize') frame({ id: request.id, result: { protocolVersion: 1 } });
    if (request.method === 'session/new') frame({ id: request.id, result: { sessionId: 'fixture' } });
    if (request.method === 'session/prompt') promptId = request.id;
  });
  const worker = new WorkBuddyAcpWorker({ child: child as never, cwd: '/', failure: value => new Error(String(value)) });
  const update = (sessionUpdate: string, text: string, sessionId = 'fixture') => frame({ method: 'session/update',
    params: { sessionId, update: { sessionUpdate, content: { type: 'text', text } } } });
  return { worker, update, finish: () => frame({ id: promptId, result: { stopReason: 'end_turn' } }) };
}

it('renews an active ACP turn on reasoning without publishing the reasoning', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const f = fixture(), text: string[] = [];
  try {
    const running = f.worker.run('task', { required: false, tools: [] }, value => text.push(value), new AbortController().signal, 100);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(80); f.update('agent_thought_chunk', 'private progress');
    }
    expect(text).toEqual([]);
    f.update('agent_message_chunk', 'finished'); f.finish();
    expect(await running).toMatchObject({ content: 'finished', reusable: true });
    expect(text).toEqual(['finished']); expect(f.worker.alive).toBe(true);
  } finally { await f.worker.close(); }
});

it('does not renew an ACP turn from another session or an empty progress chunk', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const f = fixture();
  try {
    const running = f.worker.run('task', { required: false, tools: [] }, () => {}, new AbortController().signal, 100);
    const rejected = expect(running).rejects.toThrow('没有有效进展');
    await vi.advanceTimersByTimeAsync(80);
    f.update('agent_thought_chunk', 'foreign progress', 'another-session');
    f.update('agent_thought_chunk', '');
    await vi.advanceTimersByTimeAsync(21); await rejected;
    expect(f.worker.alive).toBe(false);
  } finally { await f.worker.close(); }
});
