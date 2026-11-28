// Real installed Hermes executes isolated tools. --live also invokes the
// account-authenticated Antigravity CLI; otherwise only that peer is simulated
// by the official MCP client. No production project data or API key is used.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startQoderAgentServer } from '../electron/ai/qoderAgent/chatServer';
import { nativeDecisionPrompt } from '../electron/ai/nativeDecisionSessions';
import { createAntigravityMcpSessions } from '../electron/ai/antigravityAgent/mcpSessions';
import { runAntigravityMcp } from '../electron/ai/antigravityAgent/mcpWorker';
import { resolveAntigravityAgentEntry } from '../electron/ai/antigravityAgent/workerLaunch';
import { antigravityHttpError } from '../electron/ai/antigravityAgent/responseProtocol';

const python = process.env.OXLYC_HERMES_PYTHON, source = process.env.OXLYC_HERMES_SOURCE;
assert(python && source, 'Set OXLYC_HERMES_PYTHON and OXLYC_HERMES_SOURCE');
const live = process.argv.includes('--live');
const large = process.argv.includes('--large');
const models = live
  ? [process.env.AGY_VERIFY_MODEL || 'gemini-3.8-flash-low', process.env.AGY_VERIFY_SWITCH_MODEL || 'gemini-3.8-flash-high']
  : ['fixture-before', 'fixture-after'];
assert(models[0] !== models[1], 'Verification must switch models');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-agy-verify-'));
const events: Record<string, unknown>[] = [], workers: string[] = [];
let requests = 0;
const historyPadding = large ? [{ role: 'user', content: 'This previous task is finished. '.repeat(12000) },
  { role: 'assistant', content: 'The previous task is finished; use the current user request.' }] : [];
const entry = live ? resolveAntigravityAgentEntry() : { hostExe: '/isolated/agy', installDir: home };
assert(entry);
const sessions = createAntigravityMcpSessions({
  log: event => { events.push(event); console.log(JSON.stringify({ event: 'session', ...event })); },
  runWorker: async (entry, input, emit) => {
    workers.push(input.model || '');
    console.log(JSON.stringify({ event: 'worker', model: input.model }));
    if (large) {
      assert(Buffer.byteLength(input.prompt) < 24000, 'Current prompt still risks CLI tail truncation');
      assert(input.prompt.includes('Isolated protocol test'), 'Current request disappeared behind old history');
    }
    if (live) return runAntigravityMcp(entry, input, emit);
    const config = (input.mcpConfig as any).mcpServers.hermes;
    const client = new Client({ name: 'agy-fixture', version: '1' });
    const transport = new StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers: config.headers } });
    const cancel = () => { void client.close(); };
    input.signal?.addEventListener('abort', cancel, { once: true });
    try {
      await client.connect(transport);
      const tools = await client.listTools();
      assert(tools.tools.some(tool => tool.name === 'adapter_receipt'));
      if (large) assert((await client.listResources()).resources.length);
      let receipt = '';
      const from = workers.length === 1 ? 0 : 1;
      if (from === 1) assert(input.prompt.includes('REAL_'), 'Switched model lost the prior Hermes receipt');
      for (let index = from; index < 4; index++) {
        const response = await client.callTool({ name: 'adapter_receipt', arguments: { index,
          payload: { quote: '镜中人物说："别动"\n第二行\\path', shots: [{ lens: 35, seconds: 5 }] } } });
        assert(!response.isError);
        receipt = (response.content as any)[0].text;
        let uri = JSON.parse(receipt).hermes_result_resource;
        if (uri) {
          receipt = '';
          while (uri) {
            const page = JSON.parse((await client.readResource({ uri })).contents[0].text as string);
            receipt += page.text; uri = page.next_uri;
          }
        }
      }
      emit({ type: 'text', text: 'HERMES_CONTINUATION_OK ' + receipt });
    } finally { input.signal?.removeEventListener('abort', cancel); await client.close(); }
  },
});
const started = await startQoderAgentServer({ port: 0, backendName: 'Antigravity', modelKey: 'antigravity-agent',
  allowHermesPlaceholder: false, deferStreamHeaders: true, formatError: antigravityHttpError,
  resolveEntry: () => entry, getModel: () => models[requests === 0 ? 0 : 1], requestTimeoutMs: 120000,
  onClose: () => sessions.close(), runAgent: async (entry, prompt, system, text, signal, timeout, tools, model, messages = [], effort, observer) => {
    requests++;
    const context = [...historyPadding, ...messages];
    return sessions.run(entry, nativeDecisionPrompt(context, prompt), system, text, signal, timeout, tools, model, context, effort, observer);
  } });
assert(started.ok, started.ok ? '' : started.error);
try {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^HERMES_|^OXLYC_HERMES_|^OPENAI_|^ANTHROPIC_|^OPENROUTER_/.test(key)) delete env[key];
  Object.assign(env, { HERMES_HOME: home, HERMES_PROFILE: 'default', PYTHONPATH: source, PYTHONDONTWRITEBYTECODE: '1',
    AGY_VERIFY_URL: started.handle.baseUrl, AGY_VERIFY_TOKEN: started.handle.token, AGY_VERIFY_ERROR: '',
    AGY_VERIFY_SEQUENTIAL: '1', AGY_VERIFY_LARGE: large ? '1' : '',
    NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' });
  const exit = await new Promise((resolve, reject) => {
    const child = spawn(python, ['-B', '-X', 'utf8', path.resolve('scripts/verify-antigravity-hermes.py')],
      { cwd: home, env, windowsHide: true, stdio: 'inherit' });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Isolated MCP verification exceeded deadline')); }, 300000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); resolve(code); });
  });
  assert.equal(exit, 0);
  assert.deepEqual(workers, models, 'Model switch must replace the waiting native worker exactly once');
  assert(events.some(event => event.reused === true), 'No MCP result continuation was reused');
  assert.equal(requests, 5);
  const resourceSteps = events.filter(event => event.event === 'mcp-resource').map(event => event.operation);
  if (live && large) assert(resourceSteps.includes('read') && resourceSteps.includes('list'), 'Native resource path was not exercised');
  console.log(JSON.stringify({ ok: true, live, large, models, workers, requests, resourceSteps, evidence: home }));
} finally {
  await started.handle.close();
  fs.writeFileSync(path.join(home, 'mcp-events.json'), JSON.stringify({ live, models, workers, requests, events }, null, 2));
  console.log(JSON.stringify({ evidence: home }));
}
