// Default: real installed Hermes verifies permanent error handling without quota.
// --live additionally uses the selected Antigravity model for harmless tool calls.
// Never reads or writes a user's project, home configuration or global permissions.
// Legacy structured-output verification. For the production MCP route and
// account-backed model switching use verify-antigravity-mcp.mts instead.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { startQoderAgentServer } from '../electron/ai/qoderAgent/chatServer';
import { NativeDecisionSessions } from '../electron/ai/nativeDecisionSessions';
import { createAntigravityDecisionWorker, resolveAntigravityAgentEntry } from '../electron/ai/antigravityAgent/workerLaunch';
import { antigravityHttpError, antigravityResponseDecoder } from '../electron/ai/antigravityAgent/responseProtocol';
import type { NativeDecisionWorker } from '../electron/ai/nativeDecisionSessions';

const python = process.env.OXLYC_HERMES_PYTHON;
const source = process.env.OXLYC_HERMES_SOURCE;
assert(python && source, 'Set OXLYC_HERMES_PYTHON and OXLYC_HERMES_SOURCE to the installed runtime');
const live = process.argv.includes('--live');
const fixture = process.argv.includes('--fixture');
const positive = live || fixture;
const cases = positive ? [live ? 'live' : 'fixture'] : ['permission_denied', 'empty_output', 'invalid_output', 'content_blocked'];
for (const mode of cases) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-agy-verify-'));
  const events: Record<string, unknown>[] = [];
  let workers = 0, requests = 0;
  const entry = live ? resolveAntigravityAgentEntry() : { hostExe: '/fixture/agy', installDir: home };
  assert(entry, 'Antigravity is not installed');
  const sessions = new NativeDecisionSessions({ label: 'Antigravity',
    log: event => { events.push(event); },
    createWorker: (...args: Parameters<typeof createAntigravityDecisionWorker>) => {
      workers++;
      if (fixture) {
        let alive = true;
        const worker: NativeDecisionWorker = {
          get alive() { return alive; }, close: async () => { alive = false; },
          run: async (prompt, _selection, onText) => {
            const indexes = requests === 1 ? [0, 1, 2] : requests === 2 ? [3] : [];
            const content = indexes.length ? 'Requested receipts.\n' : 'HERMES_CONTINUATION_OK ' + prompt.match(/REAL_[a-f0-9]+_3/)?.[0];
            onText(content);
            return { content, reusable: true, calls: indexes.map(index => ({
              id: `call_test_${index}`, type: 'function', function: { name: 'adapter_receipt',
                arguments: JSON.stringify({ index, payload: { quote: '镜中人物说："别动"\n第二行\\path', shots: [{ lens: 35, seconds: 5 }] } }) },
            })) };
          },
        };
        return worker;
      }
      return createAntigravityDecisionWorker(...args);
    } });
  const started = await startQoderAgentServer({ port: 0, backendName: 'Antigravity',
    modelKey: 'antigravity-agent', allowHermesPlaceholder: false,
    deferStreamHeaders: true, formatError: antigravityHttpError,
    resolveEntry: () => entry, getModel: () => process.env.AGY_VERIFY_MODEL || '',
    requestTimeoutMs: 120000, onClose: () => sessions.close(),
    runAgent: async (...args) => {
      requests++;
      if (positive) {
        // Synthetic test inputs only; no credentials or production project data.
        fs.writeFileSync(path.join(home, `request-${requests}.json`), JSON.stringify({ system: args[2], messages: args[8], tools: args[6] }, null, 2));
        return sessions.run(...args);
      }
      const decode = antigravityResponseDecoder(args[6], args[3]);
      decode({ event: 'result', result: {
        status: mode === 'content_blocked' ? 'ERROR' : 'SUCCESS',
        error: mode === 'content_blocked' ? 'Content rejected by safety checks' : undefined,
        response: mode === 'invalid_output' ? 'not-json' : '',
        ...(mode === 'permission_denied' ? { denied_actions: [{ action: 'mcp' }] } : {}),
      } });
      throw new Error('Expected a classified failure');
    } });
  assert(started.ok, started.ok ? '' : started.error);
  const handle = started.handle;
  try {
    const env = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^HERMES_|^OXLYC_HERMES_|^OPENAI_|^ANTHROPIC_|^OPENROUTER_/.test(key)) delete env[key];
    }
    Object.assign(env, { HERMES_HOME: home, HERMES_PROFILE: 'default', PYTHONPATH: source,
      PYTHONDONTWRITEBYTECODE: '1', AGY_VERIFY_URL: handle.baseUrl, AGY_VERIFY_TOKEN: handle.token,
      AGY_VERIFY_ERROR: positive ? '' : mode, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' });
    const exit = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(python, ['-B', '-X', 'utf8', path.resolve('scripts/verify-antigravity-hermes.py')],
        { cwd: home, env, windowsHide: true, stdio: 'inherit' });
      const timer = setTimeout(() => { child.kill(); reject(new Error('Isolated verification exceeded deadline')); }, 210000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); resolve(code); });
    });
    assert.equal(exit, 0, 'Hermes verification failed');
    if (!positive) assert.equal(requests, 1, 'Permanent failure was retried');
    else {
      assert.equal(workers, 1, 'Same-task continuation did not reuse the native process');
      assert(events.some(event => event.reused === true), 'No real continuation was reused');
    }
    console.log(JSON.stringify({ ok: true, mode, requests, workers, evidence: home }));
  } finally {
    await handle.close();
    fs.writeFileSync(path.join(home, 'adapter-events.json'), JSON.stringify({ mode, requests, workers, events }, null, 2));
  }
}
