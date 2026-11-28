// Real project-scoped Hermes gateways/Desktop APIs, with local-only model replies.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const { HermesRuntimeManager } = require(path.join(root, 'dist-electron/ai/hermes/runtimeManager.js'));
const { BotModelSync } = require(path.join(root, 'dist-electron/bots/botModelSync.js'));
const candidate = process.env.OXLYC_HERMES_CANDIDATE_CONFIG
  ? JSON.parse(fs.readFileSync(process.env.OXLYC_HERMES_CANDIDATE_CONFIG, 'utf8')) : null;
const runtime = candidate ? { python: candidate.python, sourceRoot: candidate.source } : selectedRuntime(path.dirname(root));
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-authority-'));
const homes = ['a', 'b'].map(name => path.join(output, name));
const calls = [];
const server = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  if (req.url.endsWith('/models')) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'authority-fixture' }] })); return;
  }
  if (!req.url.endsWith('/chat/completions')) { res.writeHead(404); res.end('{}'); return; }
  const body = JSON.parse(raw);
  const lastUser = body.messages.findLastIndex(row => row.role === 'user');
  const input = JSON.stringify(body.messages[lastUser]?.content || '');
  const dispatch = input.includes('CHAIN_START') && !body.messages.slice(lastUser).some(row => row.role === 'tool');
  const message = dispatch ? { role: 'assistant', content: null, tool_calls: [{ index: 0, id: 'fixture-dm', type: 'function', function: {
    name: 'message_agent', arguments: JSON.stringify({ target: 'gaffer', message: 'ACTING_FIXTURE_ONLY' }) } }] }
    : { role: 'assistant', content: input.includes('Background process') ? 'DIRECTOR_CONTINUED' : 'LOCAL_AUTHORITY_REPLY' };
  calls.push({ model: body.model, messages: body.messages });
  const common = { id: `fixture-${calls.length}`, model: body.model, created: Math.floor(Date.now() / 1000) };
  if (body.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.write(`data: ${JSON.stringify({ ...common, object: 'chat.completion.chunk', choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`);
    res.end(`data: ${JSON.stringify({ ...common, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: dispatch ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  } else {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ...common, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: dispatch ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
for (const home of homes) for (const profile of ['default', 'oxlyc', 'film-director', 'gaffer']) {
  const dir = profile === 'default' ? home : path.join(home, 'profiles', profile);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.yaml'), `_config_version: 12\nmodel:\n  default: authority-fixture\n  provider: custom\n  base_url: http://127.0.0.1:${server.address().port}/v1\n  api_key: local-fixture\nonboarding:\n  run: false\nsessions:\n  auto_prune: false\nmemory:\n  memory_enabled: false\n  user_profile_enabled: false\nmcp_servers: {}\n`);
  fs.writeFileSync(path.join(dir, 'SOUL.md'), 'Local transport fixture. Reply LOCAL_AUTHORITY_REPLY. Do not call tools.\n');
  fs.writeFileSync(path.join(dir, 'profile.yaml'), 'ui_meta:\n  hermes-bots:\n    title: Transport fixture\n');
  fs.writeFileSync(path.join(dir, '.env'), `API_SERVER_KEY=local-authority-fixture-${path.basename(home)}-${profile}\n`);
}
const helper = path.join(output, 'authority.py');
fs.writeFileSync(helper, `import sys,os,json,pathlib,sqlite3
home=pathlib.Path(sys.argv[1]); os.environ['HERMES_HOME']=str(home); os.environ['HERMES_GATEWAY_LOCK_DIR']=str(home/'cache/gateway-locks')
from hermes_cli.gateway_runtime import discover_gateway_endpoint
from tools.bot_live_delivery import find_canonical_live_owner,deliver_to_live_owner
target=home/'profiles'/('film-director' if sys.argv[2]=='director' else 'gaffer')
if sys.argv[2]=='discover':
 d=discover_gateway_endpoint(target,timeout=3); print(json.dumps({'state':d.state,'reason':d.reason_code}))
elif sys.argv[2]=='deliver':
 owner=find_canonical_live_owner(target)
 print(json.dumps(deliver_to_live_owner(target,owner,sys.argv[4],delivery_id=sys.argv[3],author={'id':'bot:film-director','name':'film-director','is_bot':True})))
elif sys.argv[2] in ['read','director']:
 db=sqlite3.connect((target/'state.db').as_uri()+'?mode=ro',uri=True); db.row_factory=sqlite3.Row
 print(json.dumps({'sessions':[dict(r) for r in db.execute('select id,title from sessions')],'messages':[dict(r) for r in db.execute('select role,content from messages order by id')]}));db.close()
`);
const env = { ...process.env, HERMES_HOME: path.join(output, 'unused-root'),
  OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot,
  OXLYC_HERMES_PROFILE: 'oxlyc', API_SERVER_KEY: undefined, HERMES_PROFILE: undefined,
  PYTHONPATH: runtime.sourceRoot, HERMES_DISABLE_LAZY_INSTALLS: '1', NO_PROXY: 'localhost,127.0.0.1,::1' };
const manager = new HermesRuntimeManager({ env, cwd: root });
const python = async (...args) => {
  const { stdout } = await promisify(execFile)(runtime.python, ['-X', 'utf8', helper, ...args], { env, windowsHide: true, timeout: 30_000, maxBuffer: 2 * 1024 * 1024 });
  return JSON.parse(stdout.trim());
};
const waitReceipt = async (home, id) => {
  const file = path.join(home, 'profiles/gaffer/runtime/bot_live_delivery', `${id}.json`);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const record = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    if (['settled', 'failed', 'cancelled', 'ambiguous'].includes(record.status)) {
      assert.equal(record.status, 'settled', JSON.stringify(record)); return record;
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error(`No settled receipt: ${file}`);
};
try {
  for (const home of homes) {
    // Exercise the production entry point that previously started only Desktop serve.
    const emptyRegistry = await manager.requestHomeDesktopRpc(home, 'gaffer', 'session.list', { profile: 'gaffer', title: 'Bot Chat', limit: 200, include_hidden: true });
    assert.equal(emptyRegistry.sessions.length, 0);
    const cold = await manager.requestHomeDesktopRpc(home, 'gaffer', 'session.create', { title: 'Bot Chat', cwd: home });
    assert.equal(cold.info.desktop_protocol, 'hermes-gateway-v1');
    assert.equal(cold.info.lazy, true);
    await manager.requestHomeDesktopRpc(home, 'gaffer', 'process.list', { session_id: cold.session_id });
    const reads = [], route = { home, profile: 'gaffer' };
    const sync = new BotModelSync(async (route, method, params) => {
      reads.push(method);
      const started = Date.now();
      try { return await manager.requestHomeDesktopRpc(route.home, route.profile, method, params); }
      finally { console.log('RPC', path.basename(route.home), method, `${Date.now() - started} ms`); }
    });
    const info = await sync.info(route, cold.session_id);
    assert.equal(info.lazy, true, 'canonical process.list is only a read');
    const target = { model: info.model, provider: info.provider, reasoningEffort: info.reasoning_effort || 'default', selectionId: 'cold' };
    await sync.reconcile(route, cold.session_id, target, info);
    assert.deepEqual(reads, ['session.activate'], 'aligned restore must not mutate history');
    const started = Date.now();
    await sync.switch(route, cold.session_id, { ...target, model: 'authority-next', reasoningEffort: 'high' }, 'pick', true);
    assert(Date.now() - started < 10_000, `model selection must not wait for an idle agent build (${Date.now() - started} ms)`);
    assert.equal((await sync.info(route, cold.session_id)).reasoning_effort, 'high');
    assert(!reads.includes('process.list'));
    assert.equal(calls.length, 0, 'model selection must not submit a prompt');
    console.log('PASS real canonical lazy restore and model/effort selection without an agent build');
    const registry = await manager.requestHomeDesktopRpc(home, 'gaffer', 'session.list', { profile: 'gaffer', title: 'Bot Chat', limit: 200, include_hidden: true });
    assert.equal(registry.sessions.length, 1);
    assert.equal((await python(home, 'discover')).state, 'ready');
    console.log('PASS project Desktop entry started official authority', path.basename(home));
  }
  const id = 'a'.repeat(64), text = 'PROJECT_A_DISPATCH_ONCE';
  const receipt = await python(homes[0], 'deliver', id, text);
  assert(receipt.admission_id);
  await waitReceipt(homes[0], id);
  const before = await python(homes[0], 'read');
  const replay = await python(homes[0], 'deliver', id, text);
  assert.equal(replay.admission_id, receipt.admission_id);
  assert.deepEqual(await python(homes[0], 'read'), before);
  assert(before.messages.some(row => row.content.includes(text)));
  assert(before.messages.some(row => row.content.includes('LOCAL_AUTHORITY_REPLY')));
  assert(!(await python(homes[1], 'read')).messages.some(row => row.content.includes(text)));
  console.log('PASS official admission, settled reply, idempotent replay and project isolation');
  const director = await manager.requestHomeDesktopRpc(homes[0], 'film-director', 'session.create', { title: 'Bot Chat', cwd: homes[0] });
  await manager.requestHomeDesktopRpc(homes[0], 'film-director', 'prompt.submit', { session_id: director.session_id, text: 'CHAIN_START' });
  const deadline = Date.now() + 90_000;
  let continued;
  while (Date.now() < deadline) {
    continued = await python(homes[0], 'director');
    if (continued.messages.some(row => row.content?.includes('DIRECTOR_CONTINUED'))) break;
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  assert(continued.messages.some(row => row.role === 'assistant' && row.content?.includes('DIRECTOR_CONTINUED')), 'Official completion must wake the attached director');
  console.log('PASS real message_agent delivery and official automatic director continuation');
  const caps = await manager.requestHomeDesktopRpc(homes[0], 'oxlyc', 'groups.capabilities', {});
  assert.equal(caps.driver, true);
  assert(caps.seatable_profiles.includes('film-director') && caps.seatable_profiles.includes('gaffer'));
  console.log('PASS official group driver and sibling profile seating');
  const group = await manager.requestHomeDesktopRpc(homes[0], 'oxlyc', 'groups.create', {
    room_id: 'fixture-group', name: 'Local authority group',
    members: ['film-director', 'gaffer'].map(profile => ({ member_id: profile, profile, handle: profile, target: { kind: 'local', profile } })),
  });
  const sent = await manager.requestHomeDesktopRpc(homes[0], 'oxlyc', 'groups.send', {
    room_id: group.room.room_id, event_id: 'fixture-group-send', payload: { text: '@all GROUP_FIXTURE_ONLY', thread_id: 'fixture-group-send' },
  });
  assert.equal(sent.accepted, true);
  const groupDeadline = Date.now() + 90_000;
  let groupLog;
  while (Date.now() < groupDeadline) {
    groupLog = await manager.requestHomeDesktopRpc(homes[0], 'oxlyc', 'groups.log', { room_id: group.room.room_id });
    if (groupLog.events.filter(event => JSON.stringify(event).includes('LOCAL_AUTHORITY_REPLY')).length >= 2) break;
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  assert(groupLog.events.filter(event => JSON.stringify(event).includes('LOCAL_AUTHORITY_REPLY')).length >= 2, JSON.stringify(groupLog));
  console.log('PASS canonical group sends and receives replies from both members');
  const beforeRestart = await python(homes[0], 'read');
  await manager.stopHomeDesktop(homes[0]);
  await manager.requestHomeDesktopApi(homes[0], 'gaffer', { path: '/api/tools/toolsets' });
  assert.equal((await python(homes[0], 'discover')).state, 'ready');
  assert.deepEqual(await python(homes[0], 'read'), beforeRestart);
  assert.equal((await python(homes[1], 'discover')).state, 'ready');
  console.log('PASS project restart preserves history and other project authority');
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, version: candidate?.version || runtime.target.version,
    sha: candidate?.sha || runtime.target.sha, homes, receipt, messageCount: before.messages.length, localModelCalls: calls.length }, null, 2));
} finally {
  await manager.suspendForUpdate();
  await new Promise(resolve => server.close(resolve));
  console.log('Evidence:', output);
}
