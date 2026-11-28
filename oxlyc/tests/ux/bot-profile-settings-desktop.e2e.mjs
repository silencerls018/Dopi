// Isolated production Electron + real Hermes profile settings; no model turns.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-profile-settings-e2e-'));
const output = process.env.OXLYC_HERMES_TEST_OUTPUT || path.join(root, '.artifacts', `bot-profile-settings-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const calls = [];
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url.endsWith('/models')) { res.end(JSON.stringify({ object: 'list', data: [{ id: 'model-a' }] })); return; }
  calls.push({ method: req.method, url: req.url }); res.statusCode = 500; res.end('{}');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const settings = path.join(temp, 'settings'); fs.mkdirSync(settings, { recursive: true });
const now = new Date().toISOString();
fs.writeFileSync(path.join(settings, 'model-catalog.json'), JSON.stringify({ version: 8,
  vendors: ['a', 'b'].map(key => ({ key, name: `Local ${key}`, enabled: true, authType: 'none', providerKind: 'openai-compatible', baseUrlHint: `${base}/${key}`, createdAt: now, updatedAt: now })),
  models: ['a', 'b'].map(key => ({ vendorKey: key, modelKey: `model-${key}`, labelZh: `Local model ${key}`, kind: 'text', enabled: true, meta: { supports_reasoning: true, reasoning: { mandatory: true, supported_efforts: ['low', 'high'] } }, createdAt: now, updatedAt: now })),
  mappings: [], apiKeysByVendor: {}, defaultTextModel: { vendorKey: 'a', modelKey: 'model-a' }, defaultTextModelSource: 'user' }));
const entry = path.join(temp, 'main.cjs');
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');\napp.setAppPath(${JSON.stringify(root)});\nBrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_e,w)=>w.hide());\nglobalThis.__botTestRequire=require;require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});\n`);
const deployment = JSON.parse(fs.readFileSync(path.join(root, '../.runtime/hermes-deployment.json'), 'utf8'));
const candidate = process.env.OXLYC_HERMES_CANDIDATE_CONFIG
  ? JSON.parse(fs.readFileSync(process.env.OXLYC_HERMES_CANDIDATE_CONFIG, 'utf8')) : null;
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'),
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: settings, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_PYTHON: candidate?.python || path.resolve(root, '../.runtime', deployment.venvDirectory, 'Scripts/python.exe'),
  OXLYC_HERMES_SOURCE_DIR: candidate?.source || path.resolve(root, '../.runtime/hermes-agent-sources', deployment.sha),
  ...(candidate ? { OXLYC_HERMES_DESKTOP_DIST: candidate.desktop } : {}) };
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV; delete env.OXLYC_DISABLE_CAPABILITY_CORE;
let app, page;
const waitFor = async (check, label, timeout = 60_000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 200)); }
  throw new Error(`Timed out: ${label}`);
};
// A local-only fault fixture holds one canonical control on its serial WS lane.
// All profile handlers, sockets, files and Electron IPC remain the real ones.
const gate = path.join(temp, 'control-gate'), blocked = path.join(temp, 'control-blocked');
const fixture = path.join(temp, 'profile-fixture'); fs.mkdirSync(fixture);
fs.writeFileSync(path.join(fixture, 'sitecustomize.py'), `import os,sys,time,threading,asyncio,pathlib
def install():
 while True:
  mod=sys.modules.get('gateway.session_controls')
  cls=getattr(mod,'AuthorityConnection',None)
  if cls and hasattr(cls,'dispatch'): break
  time.sleep(.02)
 original=cls.dispatch
 async def dispatch(self,req):
  if req.get('method')=='session.control.read' and pathlib.Path(${JSON.stringify(gate)}).exists():
   pathlib.Path(${JSON.stringify(blocked)}).write_text('blocked')
   while pathlib.Path(${JSON.stringify(gate)}).exists(): await asyncio.sleep(.02)
   return {'jsonrpc':'2.0','id':req.get('id'),'result':{}}
  return await original(self,req)
 cls.dispatch=dispatch
threading.Thread(target=install,daemon=True).start()
`);
env.PYTHONPATH = [fixture, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
const timings = [];
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=';
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env });
  page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded');
  console.log('Isolated profile settings acceptance', temp);
  const request = async (projectId, method, params = {}, timeoutMs) => {
    const start = Date.now();
    const result = await page.evaluate(({ projectId, method, params, timeoutMs }) => window.oxlycDesktop.bots.desktop(projectId,
      { kind: 'rpc', profile: 'oxlyc', method, params, timeoutMs }), { projectId, method, params, timeoutMs });
    if (result?.__oxlycRpcError) throw new Error(result.__oxlycRpcError.message);
    timings.push({ projectId, method, ms: Date.now() - start }); return result;
  };
  await page.evaluate(async () => {
    for (const id of ['profile-audit-a', 'profile-audit-b']) await window.oxlycDesktop.projects.create({ id, name: id, payload: {} });
  });
  const name = 'production-designer';
  await request('profile-audit-a', 'profiles.describe', { name });
  const originalB = await request('profile-audit-b', 'profiles.describe', { name });
  // Warm the existing settings service so the blocking assertion measures RPC,
  // not first-time Python imports (a separate bootstrap readiness boundary).
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('profile-audit-a',
    { kind: 'api', profile: 'oxlyc', request: { path: '/api/status' } }));
  const session = await request('profile-audit-a', 'session.create');
  const historyBefore = await request('profile-audit-a', 'session.list');
  fs.writeFileSync(gate, 'hold');
  const control = request('profile-audit-a', 'session.control.read', { session_id: session.session_id }, 60_000);
  void control.catch(() => {});
  await waitFor(() => fs.existsSync(blocked), 'canonical control reached fault fixture');
  let profileError;
  try {
    const description = 'Project A isolated description';
    const soul = 'Project A isolated system instructions';
    const before = Date.now();
    await request('profile-audit-a', 'profiles.describe', { name }, 2_000);
    const asset = await request('profile-audit-a', 'profiles.set_asset', { name, asset: 'avatar', data: png }, 2_000);
    assert.equal(asset.ok, true);
    const saved = await request('profile-audit-a', 'profiles.configure', { name, description, soul,
      ui_meta: { 'profile-settings-audit': { marker: 'project-a' } }, ui_meta_expected_revisions: { 'profile-settings-audit': 0 } }, 2_000);
    assert.equal(saved.ok, true); assert.equal(saved.applied.soul, true); assert.equal(saved.applied.description, true);
    const view = await request('profile-audit-a', 'profiles.describe', { name }, 2_000);
    assert.equal(view.description, description); assert.equal(view.soul, soul);
    const image = await request('profile-audit-a', 'profiles.get_asset', { name, asset: 'avatar' }, 2_000);
    assert.equal(image.data, png);
    const stale = await request('profile-audit-a', 'profiles.configure', { name,
      ui_meta: { 'profile-settings-audit': { marker: 'must-not-write' } }, ui_meta_expected_revisions: { 'profile-settings-audit': 0 } }, 2_000);
    assert.equal(stale.ok, false); assert.equal(stale.applied.ui_meta, false);
    assert.equal(fs.existsSync(gate), true, 'settings finished while chat control is still blocked');
    console.log(`PASS profile reads, avatar, save and revision conflict while canonical control held (${Date.now() - before} ms)`);
    const viewB = await request('profile-audit-b', 'profiles.describe', { name }, 2_000);
    assert.equal(viewB.description, originalB.description); assert.equal(viewB.soul, originalB.soul);
    assert.equal((await request('profile-audit-b', 'profiles.get_asset', { name, asset: 'avatar' }, 2_000)).found, false);
  } catch (error) { profileError = error; }
  finally { fs.rmSync(gate, { force: true }); await control; }
  if (profileError) throw profileError;
  assert.deepEqual(await request('profile-audit-a', 'session.list'), historyBefore, 'profile edits preserve session identities/history');
  await app.evaluate(async (_electron, root) => {
    const req = globalThis.__botTestRequire;
    const dir = req(root + '/dist-electron/projects/repository.js').projectDirById('profile-audit-a');
    await req(root + '/dist-electron/ai/hermes/runtimeManager.js').hermesRuntimeManager
      .stopHomeDesktop(req('node:path').join(dir, '.oxlyc/hermes-bots-native'));
  }, root);
  const restored = await request('profile-audit-a', 'profiles.describe', { name });
  assert.equal(restored.description, 'Project A isolated description');
  assert.equal((await request('profile-audit-a', 'profiles.get_asset', { name, asset: 'avatar' })).data, png);
  // Hermes warms context limits using OpenAI metadata and Ollama's POST show.
  // Neither is generation; reject every unexpected request, including completions.
  const unexpected = calls.filter(call => !(call.method === 'GET' && call.url === '/a/v1/models/model-a')
    && !(call.method === 'POST' && call.url === '/a/api/show'));
  assert.deepEqual(unexpected, [], 'settings must only make model-metadata probes, never start a model turn');
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ passed: true, realElectron: true, realHermes: true,
    canonicalControlDelayFixture: true, readWriteWhileBlocked: true, optimisticRevisionPreserved: true,
    projectIsolation: true, sessionListUnchanged: true, restartPersistence: true, paidApi: false, temp, timings, fixtureRequests: calls }, null, 2));
  console.log('PASS project isolation, unchanged history, backend restart and avatar/config persistence');
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), temp, timings, fixtureRequests: calls }, null, 2)); throw error;
} finally { fs.rmSync(gate, { force: true }); await app?.close(); await new Promise(resolve => server.close(resolve)); }
