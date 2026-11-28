// Real pinned Hermes + real HTTP/MCP adapters; deterministic native stream by
// default. --live uses Qoder quota, still only a fresh home and harmless tools.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { startQoderAgentServer } from '../electron/ai/qoderAgent/chatServer';
import { QoderContinuousSessions } from '../electron/ai/qoderAgent/continuousSession';
import { runQoderAgentText, resolveQoderAgentEntry, type QoderAgentLaunchInput } from '../electron/ai/qoderAgent/workerLaunch';
import { providerActivities } from '../electron/ai/providerActivity';

const python = process.env.OXLYC_HERMES_PYTHON;
const source = process.env.OXLYC_HERMES_SOURCE;
assert(python && source, 'Set OXLYC_HERMES_PYTHON and OXLYC_HERMES_SOURCE to the pinned runtime');
const live = process.argv.includes('--live');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-qoder-continuation-'));
const events: Record<string, unknown>[] = [];
const activities: unknown[] = [];
const unsubscribe = providerActivities.onChange(event => { if (event.session === 'isolated-continuation-test') activities.push(event.activity); });
let workers = 0;
const entry = live ? resolveQoderAgentEntry() : { hostExe: '/fixture/qoder', installDir: home };
assert(entry, 'Qoder is not installed');
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function simulate(input: QoderAgentLaunchInput, child: any) {
  const send = (frame: unknown) => child.stdout.write(frame);
  const event = (event: unknown) => send({ type: 'stream_event', event });
  const config = (input.mcpConfig as any).mcpServers.hermes;
  const invoke = async (index: number) => {
    const response = await fetch(config.url, { method: 'POST', headers: config.headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: index, method: 'tools/call',
        params: { name: 'adapter_receipt', arguments: { text: '中文', index } } }) });
    const payload = await response.json() as any;
    assert(payload.result?.content?.[0]?.text, `Missing MCP receipt: ${JSON.stringify(payload)}`);
    assert.match(payload.result.content[0].text, /REAL_/);
    return JSON.parse(payload.result.content[0].text).receipt;
  };
  let lastReceipt = '';
  for (const batch of [[0, 1, 2], [3]]) {
    send({ type: 'system', subtype: 'model_queue_status', status: 'queued', request_set_id: `cycle-${batch[0]}`, queue_count: 6, queue_wait_elapsed_ms: 2000 });
    await delay(40);
    send({ type: 'system', subtype: 'model_queue_status', status: 'ready' });
    event({ type: 'message_start' });
    event({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: `PUBLIC_REASONING_${batch[0]}` } });
    event({ type: 'content_block_delta', delta: { type: 'text_delta', text: '准备读取真实回执。\n\n' } });
    for (const index of batch) {
      event({ type: 'content_block_start', index, content_block: { type: 'tool_use',
        name: 'mcp__hermes__adapter_receipt', input: { text: '中文', index } } });
      event({ type: 'content_block_stop', index });
      await delay(45);
    }
    const first = invoke(batch[0]); // May race the stdout message boundary.
    void first.catch(() => {}); // Await below without an unhandled rejection gap.
    await delay(30);
    event({ type: 'message_delta', delta: { stop_reason: 'tool_use' } });
    event({ type: 'message_stop' });
    lastReceipt = await first;
    for (const index of batch.slice(1)) { await delay(45); lastReceipt = await invoke(index); }
  }
  event({ type: 'message_start' });
  event({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'PUBLIC_REASONING_FINAL' } });
  event({ type: 'content_block_delta', delta: { type: 'text_delta', text: `HERMES_CONTINUATION_OK ${lastReceipt}` } });
  event({ type: 'message_stop' });
  send({ type: 'result', subtype: 'success' });
}
const sessions = new QoderContinuousSessions({ streamToolBatches: true, log: event => { events.push(event); console.log(JSON.stringify(event)); },
  runWorker: (entry, input, frame) => {
    workers++;
    if (live) return runQoderAgentText(entry, input, frame);
    const child = { stdout: new PassThrough({ objectMode: true }) };
    const running = runQoderAgentText(entry, input, frame, (() => Object.assign((async function* () {
      for await (const message of child.stdout) yield message;
    })(), { close: async () => { child.stdout.destroy(); } })) as never);
    void simulate(input, child).catch(error => child.stdout.write({ type: 'result', is_error: true, errors: [String(error)] }));
    return running;
  } });
const started = await startQoderAgentServer({ port: 0, sessions, resolveEntry: () => entry,
  getModel: () => process.env.QODER_VERIFY_MODEL || 'Qwen3.8-Flash', requestTimeoutMs: live ? 300000 : 15000 });
assert(started.ok, started.ok ? '' : started.error);
const handle = started.handle;
console.log(JSON.stringify({ live, isolatedHome: home }));
try {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^HERMES_|^OXLYC_HERMES_|^OPENAI_|^ANTHROPIC_|^OPENROUTER_/.test(key)) delete env[key];
  Object.assign(env, { HERMES_HOME: home, HERMES_PROFILE: 'default', PYTHONPATH: source,
    PYTHONDONTWRITEBYTECODE: '1', QODER_VERIFY_LIVE: live ? '1' : '0', QODER_VERIFY_BUDGET: live ? '600' : '60', QODER_BRIDGE_URL: handle.baseUrl, QODER_BRIDGE_TOKEN: handle.token,
    NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' });
  const script = path.resolve('scripts/verify-qoder-hermes-continuation.py');
  const exit = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(python, ['-B', '-X', 'utf8', script], { env, cwd: home, windowsHide: true, stdio: 'inherit' });
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Isolated verification exceeded deadline')); }, live ? 660000 : 90000);
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.on('exit', code => { clearTimeout(timeout); resolve(code); });
  });
  assert.equal(exit, 0, 'Official Hermes verification failed');
  if (!live) {
    assert.equal(workers, 1); assert.equal(events.filter(e => e.event === 'turn' && e.reused).length, 2);
    assert(activities.some((event: any) => event?.phase === 'queued'));
    assert(activities.some((event: any) => event?.phase === 'reasoning'));
    assert.equal(providerActivities.read(home, 'isolated-continuation-test'), null);
  }
  console.log(JSON.stringify({ ok: true, live, workers, evidence: home }));
} finally {
  await handle.close();
  unsubscribe();
  fs.writeFileSync(path.join(home, 'adapter-events.json'), JSON.stringify({ live, workers, events, activities }, null, 2));
}
