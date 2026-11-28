// Opt-in real-provider acceptance. Reads only the selected provider credentials;
// creates fresh native sessions in an isolated home, never copies real history.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parse, stringify } from 'yaml';
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs';

const source = process.argv[2];
assert(source && path.isAbsolute(source), 'Pass an absolute source profile home (read only).');
const root = process.cwd(), require = createRequire(import.meta.url);
const { HermesRuntimeManager } = require(path.join(root, 'dist-electron/ai/hermes/runtimeManager.js'));
const { ensureProjectBotMemory } = require(path.join(root, 'dist-electron/bots/projectBotMemory.js'));
const runtime = selectedRuntime(path.dirname(root));
const config = parse(fs.readFileSync(path.join(source, 'config.yaml'), 'utf8'));
const providerId = config.model.provider.replace(/^custom:/, '');
const provider = config.providers[providerId];
assert(provider?.key_env, 'Selected provider must use an environment credential.');
const credential = fs.readFileSync(path.join(source, '.env'), 'utf8').split(/\r?\n/).find(line => line.startsWith(`${provider.key_env}=`));
assert(credential, 'Selected credential missing.');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-recall-live-'));
const output = path.resolve(`.artifacts/bot-recall-live-${Date.now()}`); fs.mkdirSync(output, { recursive: true });
const profile = 'recall-live', profileHome = path.join(home, 'profiles', profile);
const memoryToken = `PREF${Date.now()}LIME`, historyToken = `FACT${Date.now()}JADE`;
const nativeConfig = { _config_version: config._config_version,
  model: { default: config.model.default, provider: config.model.provider, base_url: config.model.base_url },
  providers: { [providerId]: Object.fromEntries(['base_url', 'transport', 'key_env', 'default_model'].filter(key => provider[key] !== undefined).map(key => [key, provider[key]])) },
  platform_toolsets: { cli: ['memory', 'session_search'], api_server: ['memory', 'session_search'] },
  onboarding: { run: false }, sessions: { auto_prune: false }, mcp_servers: {},
  memory: { memory_enabled: true, user_profile_enabled: true },
};
for (const dir of [home, profileHome]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.yaml'), stringify(nativeConfig));
  fs.writeFileSync(path.join(dir, '.env'), `${credential}\nAPI_SERVER_KEY=isolated-recall-live\n`);
  fs.writeFileSync(path.join(dir, 'SOUL.md'), 'You are running an isolated native Hermes recall acceptance. Follow the user requests using native tools. Never use outside files or services.');
  ensureProjectBotMemory(dir);
}
const manager = new HermesRuntimeManager({ cwd: root, env: { ...process.env, HERMES_HOME: home,
  OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot, OXLYC_HERMES_PROFILE: profile,
  API_SERVER_KEY: undefined, HERMES_PROFILE: undefined, HERMES_DISABLE_LAZY_INSTALLS: '1',
  NO_PROXY: 'localhost,127.0.0.1,::1' } });
const rpc = (method, params) => manager.requestHomeDesktopRpc(home, profile, method, params);
const rows = async id => {
  const code = 'import sys,sqlite3,pathlib,json;d=sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri()+"?mode=ro",uri=True);d.row_factory=sqlite3.Row;print(json.dumps([dict(r) for r in d.execute("select role,content,tool_calls from messages where session_id=? order by id",(sys.argv[2],))]));d.close()';
  const { stdout } = await promisify(execFile)(runtime.python, ['-X', 'utf8', '-c', code, path.join(profileHome, 'state.db'), id], { windowsHide: true });
  return JSON.parse(stdout);
};
async function turn(session, text, done) {
  await rpc('prompt.submit', { session_id: session.session_id, text });
  const deadline = Date.now() + 240000;
  while (Date.now() < deadline) {
    const snapshot = await rpc('session.resume', { session_id: session.stored_session_id || session.session_id, profile });
    const messages = await rows(session.stored_session_id || session.session_id);
    const answer = messages.filter(row => row.role === 'assistant' && !row.tool_calls).map(row => row.content || '').join('\n');
    if (done(answer) && !snapshot.running) return messages;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw new Error('Real-provider native turn did not meet the recall assertions within 240 seconds.');
}
try {
  const old = await rpc('session.create', { profile, cwd: home });
  const before = await turn(old, `这是隔离验收。请调用原生 memory 工具，把“验收偏好：${memoryToken}”保存到长期 memory。另一个只属于本聊天的事实是：星桥验收口令为 ${historyToken}，不要把口令存入长期记忆。完成后仅回答 SAVED。`, answer => answer.includes('SAVED'));
  const memory = fs.readFileSync(path.join(profileHome, 'memories/MEMORY.md'), 'utf8');
  assert(memory.includes(memoryToken) && !memory.includes(historyToken));
  assert(before.some(row => String(row.tool_calls).includes('memory')));
  console.log('PASS real provider called native memory');
  const fresh = await rpc('session.create', { profile, cwd: home });
  assert.notEqual(fresh.session_id, old.session_id);
  const after = await turn(fresh, '请回答长期记忆里的“验收偏好”，并调用原生 session_search 检索之前聊天里的“星桥验收口令”，回答完整口令。不要猜测，必须实际查到旧聊天；如果需要发现工具，按原生工具说明操作。', answer => answer.includes(memoryToken) && answer.includes(historyToken));
  assert(after.some(row => String(row.tool_calls).includes('session_search')));
  assert(!after.filter(row => row.role === 'user').some(row => row.content?.includes(memoryToken) || row.content?.includes(historyToken)));
  assert.deepEqual(await rows(old.stored_session_id || old.session_id), before);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, model: config.model.default, version: runtime.target.version,
    checks: ['real provider wrote native memory', 'new session recalled saved preference', 'native session_search recovered exact old-chat fact absent from new prompt', 'original message rows unchanged'],
    home, old: old.session_id, fresh: fresh.session_id }, null, 2));
  fs.writeFileSync(path.join(output, 'isolated-messages.json'), JSON.stringify({ before, after }, null, 2));
  console.log('PASS real native recall:', output);
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.txt'), String(error)); throw error;
} finally {
  await manager.suspendForUpdate();
  // Only these two known test credential files; no project/user data is touched.
  for (const dir of [home, profileHome]) fs.rmSync(path.join(dir, '.env'), { force: true });
  console.log('Evidence:', output);
}
