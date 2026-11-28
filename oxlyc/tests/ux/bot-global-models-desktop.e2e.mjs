// Isolated production Electron + real Hermes + local-only completion endpoint.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { parse } from 'yaml';

const require = createRequire(import.meta.url);
const root = process.cwd();
const settingsOnly = process.env.OXLYC_E2E_SETTINGS_ONLY === '1';
const readinessOnly = process.env.OXLYC_E2E_READINESS_ONLY === '1';
const slowCatalog = process.env.OXLYC_E2E_SLOW_CATALOG === '1';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-global-model-e2e-'));
const output = process.env.OXLYC_HERMES_TEST_OUTPUT || path.join(root, '.artifacts', `bot-global-models-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const calls = [], held = [], catalogCalls = [];
let hold = false;
let concurrentModelReadMs, concurrentHistoryReadMs;
const server = http.createServer(async (req, res) => {
  if (req.url === '/model-catalog.json' || req.url === '/models-dev.json') {
    catalogCalls.push({ at: Date.now(), url: req.url, home: req.headers['x-fixture-home'] });
    // Both official URLs are redirected here in isolated Python processes.
    // Their real eight-second timeout expires before this fixture responds.
    const timer = setTimeout(() => res.end(JSON.stringify({ version: 1, providers: {} })), 20_000);
    res.on('close', () => clearTimeout(timer));
    return;
  }
  let raw = ''; for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  if (req.url.endsWith('/models')) {
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ object: 'list', data: [{ id: 'model-a' }, { id: 'model-b' }] })); return;
  }
  if (!req.url.endsWith('/chat/completions')) { res.statusCode = 404; res.end('{}'); return; }
  const index = calls.length + 1;
  calls.push({ url: req.url, model: body.model, reasoning: body.reasoning_effort || body.reasoning?.effort, authorization: req.headers.authorization });
  const text = `Local response ${index} from ${body.model}.`;
  const finish = () => {
    if (body.stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.write(`data: ${JSON.stringify({ id: `fixture-${index}`, object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] })}\n\n`);
      res.end(`data: ${JSON.stringify({ id: `fixture-${index}`, object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ id: `fixture-${index}`, object: 'chat.completion', model: body.model,
        choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    }
  };
  if (hold) held.push(finish); else finish();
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
if (slowCatalog) {
  const fixture = path.join(temp, 'slow-catalog'); fs.mkdirSync(fixture);
  fs.writeFileSync(path.join(fixture, 'sitecustomize.py'), `import os,urllib.request\n_open=urllib.request.urlopen\ndef _fixture_open(request,*args,**kwargs):\n url=getattr(request,'full_url',str(request))\n if url in ('https://hermes-agent.nousresearch.com/docs/api/model-catalog.json','https://raw.githubusercontent.com/NousResearch/hermes-agent/main/website/static/api/model-catalog.json'):\n  request=urllib.request.Request(${JSON.stringify(base + '/model-catalog.json')},headers={'X-Fixture-Home':os.environ.get('HERMES_HOME','')})\n return _open(request,*args,**kwargs)\nurllib.request.urlopen=_fixture_open\n`);
  env.PYTHONPATH = [fixture, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  if (process.env.OXLYC_E2E_TRACE_PYTHON === '1') fs.appendFileSync(path.join(fixture, 'sitecustomize.py'), `import faulthandler\n_trace=open(os.path.join(${JSON.stringify(fixture)},'threads-'+str(os.getpid())+'.log'),'w')\nfaulthandler.dump_traceback_later(5,repeat=True,file=_trace)\n`);
}
if (process.env.OXLYC_E2E_TRACE_PYTHON === '1' && !slowCatalog) {
  const trace = path.join(temp, 'trace'); fs.mkdirSync(trace);
  fs.writeFileSync(path.join(trace, 'sitecustomize.py'), `import faulthandler,os\n_trace=open(os.path.join(${JSON.stringify(trace)},'threads-'+str(os.getpid())+'.log'),'w')\nfaulthandler.dump_traceback_later(20,repeat=True,file=_trace)\n`);
  env.PYTHONPATH = [trace, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
}
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV; delete env.OXLYC_DISABLE_CAPABILITY_CORE;
let app, page;
const waitFor = async (check, label, timeout = 60_000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 200)); }
  throw new Error(`Timed out: ${label}`);
};
acceptance: try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env });
  console.log('Isolated Electron launched.');
  page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded');
  page.on('crash', () => fs.appendFileSync(path.join(output, 'renderer-errors.log'), 'Renderer crashed\n'));
  if (candidate) {
    const actualSource = await app.evaluate((_electron, root) => globalThis.__botTestRequire(root + '/dist-electron/ai/hermes/runtimeManager.js').resolveManagedHermesLaunch().pythonPathEntry, root);
    assert.equal(path.resolve(actualSource), path.resolve(candidate.source), 'candidate interpreter must actually load the staged source, not its previous install marker');
  }
  page.on('pageerror', error => fs.appendFileSync(path.join(output, 'renderer-errors.log'), String(error) + '\n'));
  if (slowCatalog) await app.evaluate((_electron, { root, base }) => {
    const req = globalThis.__botTestRequire, fs = req('node:fs'), path = req('node:path'), yaml = req(root + '/node_modules/yaml');
    const home = process.env.HERMES_HOME;
    const files = [path.join(home, 'config.yaml'), ...fs.readdirSync(path.join(home, 'profiles')).map(name => path.join(home, 'profiles', name, 'config.yaml'))];
    let count = 0;
    for (const file of files) if (fs.existsSync(file)) {
      const config = yaml.parse(fs.readFileSync(file, 'utf8')) || {};
      config.models_dev = { ...config.models_dev, url: base + '/models-dev.json' };
      fs.writeFileSync(file, yaml.stringify(config)); count++;
    }
    if (count < 2) throw new Error('Isolated profile configs are required for the slow models.dev fixture');
  }, { root, base });
  await app.evaluate(({ ipcMain }, { root, output }) => {
    const req = globalThis.__botTestRequire, manager = req(root + '/dist-electron/ai/hermes/runtimeManager.js').hermesRuntimeManager;
    const transport = req(root + '/dist-electron/ai/hermes/desktopRpc.js').DesktopRpc.prototype;
    const transportRequest = transport.request;
    transport.request = async function(method, ...args) {
      const started = Date.now();
      try { return await transportRequest.call(this, method, ...args); }
      finally { if (method === 'model.options') req('node:fs').appendFileSync(output + '/transport.jsonl', JSON.stringify({ method, ms: Date.now() - started }) + '\n'); }
    };
    const restart = manager.restart.bind(manager);
    manager.restart = (...args) => { req('node:fs').appendFileSync(output + '/restarts.log', new Error('runtime restart').stack + '\n'); return restart(...args); };
    const original = ipcMain._invokeHandlers.get('oxlyc:bots:desktop');
    ipcMain.removeHandler('oxlyc:bots:desktop');
    ipcMain.handle('oxlyc:bots:desktop', async (event, payload) => {
      const started = Date.now(), label = [payload.kind, payload.profile, payload.method].filter(Boolean).join(' ');
      const log = value => req('node:fs').appendFileSync(output + '/requests.log', JSON.stringify({ label, ms: Date.now() - started, ...value }) + '\n');
      log({ phase: 'start' });
      try {
        const result = await original(event, payload);
        if (payload.profile === 'film-director' && payload.method === 'session.resume' && result?.session_id) {
          globalThis.__readinessSession = { session_id: result.session_id, stored_session_id: result.stored_session_id, info: result.info };
        }
        log({ phase: 'end' }); return result;
      }
      catch (error) { log({ error: String(error) }); throw error; }
    });
  }, { root, output });
  page.setDefaultTimeout(40_000);
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'bot-model-audit', name: 'BOT model audit', payload: {} });
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN');
    window.location.hash = '/studio?projectId=bot-model-audit';
  });
  await page.reload();
  const botButton = page.getByRole('button', { name: 'BOT 模式', exact: true });
  const openedAt = Date.now();
  await botButton.focus(); await botButton.press('Enter');
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  // Hidden Electron windows do not reliably deliver pointer-leave to the shell
  // drawer. Close it through its real control before clicking inside the iframe.
  const sidebar = page.getByRole('complementary', { name: '项目资源管理器', exact: true });
  if (await sidebar.getAttribute('data-hover-expanded') === 'true') {
    const collapse = sidebar.getByRole('button', { name: '收起侧栏', exact: true });
    if (await sidebar.getAttribute('data-collapsed') === 'true') await collapse.click();
    await collapse.click();
    await page.waitForFunction(() => !document.querySelector('aside[data-hover-expanded="true"]'));
  }
  const directorRow = frame.locator('[data-roster-key="local::film-director"]');
  try { await directorRow.click({ timeout: 60_000 }); }
  catch (error) {
    if (!(await page.locator('body').innerText()).includes('WinError 145')) throw error;
    console.log('Retrying isolated startup after Windows temporary snapshot cleanup contention.');
    await page.getByRole('button', { name: '刷新 BOT 页面', exact: true }).click();
    await directorRow.click({ timeout: 90_000 });
  }
  await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 150_000 });
  const coldOpenMs = Date.now() - openedAt;
  assert(coldOpenMs < 60_000, `Cold BOT open waited for a non-existent agent build: ${coldOpenMs} ms`);
  const reasoningPill = frame.getByTestId('reasoning-pill');
  await reasoningPill.waitFor();
  await waitFor(async () => await reasoningPill.locator('[aria-label="Loading"]').count() === 0, 'native reasoning pill resolved', 5000);
  assert(!/仍在初始化/.test(await frame.locator('body').innerText()));
  assert.equal(calls.length, 0, 'opening the BOT must not start a model turn');
  console.log(`PASS cold native BOT UI and reasoning pill ready in ${coldOpenMs} ms without a model call.`);
  const request = (profile, data) => page.evaluate(({ profile, data }) => window.oxlycDesktop.bots.desktop('bot-model-audit', { profile, ...data }), { profile, data });
  const rpc = async (profile, method, params = {}) => {
    const value = await request(profile, { kind: 'rpc', method, params: { ...params, profile } });
    if (value?.__oxlycRpcError) throw new Error(value.__oxlycRpcError.message);
    return value;
  };
  const global = (key, reasoningEffort) => page.evaluate(({ key, reasoningEffort }) => window.oxlycDesktop.roleProfiles.setDefaultTextApi({ vendorKey: key, modelKey: `model-${key}`, ...(reasoningEffort ? { reasoningEffort } : {}) }), { key, reasoningEffort });
  // Fresh native sessions have no persisted transcript until their first turn.
  const live = (profile, session) => app.evaluate(async (_electron, { root, profile, session }) => {
    const localRequire = globalThis.__botTestRequire;
    const directory = localRequire(root + '/dist-electron/projects/repository.js').projectDirById('bot-model-audit');
    const route = { home: localRequire('node:path').join(directory, '.oxlyc/hermes-bots-native'), profile };
    const sync = localRequire(root + '/dist-electron/bots/globalBotModels.js').botModelSync;
    return { info: sync.decorate(route, session, await sync.info(route, session)) };
  }, { root, profile, session });
  if (readinessOnly) {
    let snapshot = await app.evaluate(() => globalThis.__readinessSession);
    assert(snapshot?.stored_session_id, 'the rendered official Bot Chat must have a durable identity');
    const stored = snapshot.stored_session_id;
    assert.equal(snapshot.info.lazy, true);
    assert.equal(snapshot.info.desktop_protocol, 'hermes-gateway-v1');
    const applied = await global('b', 'high');
    assert.deepEqual(applied.botSync.errors, []);
    const readAt = Date.now();
    snapshot = await rpc('film-director', 'session.resume', { session_id: stored });
    const resumeMs = Date.now() - readAt;
    assert(resumeMs < 5000, `restore blocked on lazy agent: ${resumeMs}`);
    assert.equal(snapshot.info.model, 'model-b');
    assert.equal(snapshot.info.reasoning_effort, 'high');
    assert.equal(calls.length, 0);
    await rpc('film-director', 'prompt.submit', { session_id: snapshot.session_id, text: 'LOCAL_READINESS_HISTORY. Reply briefly without tools.' });
    await frame.getByText('LOCAL_READINESS_HISTORY. Reply briefly without tools.', { exact: true }).waitFor();
    const transcript = frame.locator('[data-oxlyc-native-chat]');
    await transcript.getByText('Local response 1 from model-b.', { exact: true }).waitFor({ timeout: 60_000 });
    const editor = frame.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first();
    await editor.fill('Unsent readiness draft');
    await page.getByRole('button', { name: '刷新 BOT 页面', exact: true }).click();
    await waitFor(async () => !(await page.getByRole('button', { name: '刷新 BOT 页面', exact: true }).isDisabled()), 'refresh settled');
    assert.equal(await editor.innerText(), 'Unsent readiness draft');
    assert.equal(await reasoningPill.locator('[aria-label="Loading"]').count(), 0);
    assert(!/仍在初始化|会话控制不可用|无法打开.*的聊天/.test(await frame.locator('body').innerText()), 'no startup/control error may remain behind the rendered chat');
    assert.equal(await transcript.getByText('Local response 1 from model-b.', { exact: true }).count(), 1);
    assert.equal(calls.length, 1, 'refresh never resubmits the conversation');
    await page.screenshot({ path: path.join(output, 'readiness.png'), timeout: 15_000 });
    fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ passed: true, readinessOnly, coldOpenMs, resumeMs,
      realElectron: true, realHermes: true, reasoningPillResolved: true, lazyRestore: true, historyAndDraftPreserved: true,
      localModelCalls: calls.length, paidApi: false, temp }, null, 2));
    console.log(`PASS real BOT cold open, saved model restore, reasoning pill, message history and draft. Evidence: ${output}`);
    break acceptance;
  }
  const first = await rpc('film-director', 'session.create', { title: 'Global model acceptance' });
  if (slowCatalog) {
    const started = Date.now();
    const reads = await Promise.all(Array.from({ length: 12 }, () => request('film-director', { kind: 'catalog-models', session_id: first.session_id })));
    concurrentModelReadMs = Date.now() - started;
    assert(catalogCalls.length > 0, 'real official catalog fetches must reach the slow local fixture');
    assert(catalogCalls.some(call => call.url === '/models-dev.json'), 'models.dev must also reach the slow local fixture');
    assert(reads.every(value => value.providers.some(provider => provider.models.includes('model-a'))));
    assert(concurrentModelReadMs < 5000, 'slow remote manifests must not block available local model options');
    const historyStarted = Date.now();
    const lists = await Promise.all(Array.from({ length: 12 }, () => rpc('film-director', 'session.list', { limit: 20 })));
    concurrentHistoryReadMs = Date.now() - historyStarted;
    assert(lists.every(value => Array.isArray(value.sessions)), 'concurrent official history reads must finish');
    console.log('PASS slow official catalog, 12 parallel model reads and 12 parallel session lists.');
  }
  const second = await rpc('gaffer', 'session.create', { title: 'Second BOT acceptance' });
  assert.equal(first.info.desktop_protocol, 'hermes-gateway-v1');
  assert.equal(first.info.lazy, true);
  await rpc('film-director', 'process.list', { session_id: first.session_id });
  assert.equal((await live('film-director', first.session_id)).info.lazy, true, 'official process.list does not build an idle canonical agent');
  if (!settingsOnly) {
  let applied = await global('b'); assert.deepEqual(applied.botSync.errors, []);
  let snapshot = await live('film-director', first.session_id);
  assert.equal(snapshot.info.model, 'model-b');
  const ownA = await request('film-director', { kind: 'prepare-catalog-model', vendorKey: 'a', modelKey: 'model-a' });
  const individual = await request('film-director', { kind: 'switch-bot-model', session_id: first.session_id, ...ownA });
  assert(!individual.confirm_required);
  const others = await live('gaffer', second.session_id);
  assert.equal(others.info.model, 'model-b', 'individual switch must not touch another BOT');
  applied = await global('b', 'high'); assert.deepEqual(applied.botSync.errors, []);
  snapshot = await live('film-director', first.session_id);
  assert.equal(snapshot.info.model, 'model-b', 'same global model must override a later individual pick');
  assert.equal(snapshot.info.reasoning_effort, 'high');
  await request('film-director', { kind: 'set-bot-reasoning', session_id: first.session_id, model: 'model-b', effort: 'low' });
  assert.equal((await live('film-director', first.session_id)).info.reasoning_effort, 'low');
  assert.equal((await live('gaffer', second.session_id)).info.reasoning_effort, 'high');
  await global('b', 'high');
  assert.equal((await live('film-director', first.session_id)).info.reasoning_effort, 'high');
  console.log('PASS global / individual / global precedence with real Hermes.');

  // A real ongoing completion plus a queued message; no paid model or user state.
  await page.evaluate(() => { window.__globalModelEvents = []; window.oxlycDesktop.bots.onDesktopEvent(value => window.__globalModelEvents.push(value)); });
  hold = true;
  await rpc('film-director', 'prompt.submit', { session_id: first.session_id, text: 'Reply only with the local test response. Do not use tools.' });
  await waitFor(() => held.length > 0, 'first local request');
  const runningIndex = calls.length;
  await rpc('film-director', 'prompt.submit', { session_id: first.session_id, text: 'Second queued request: reply only. Do not use tools.', queued: true });
  applied = await global('a', 'low'); assert.deepEqual(applied.botSync.errors, []); assert(applied.botSync.pending >= 1);
  snapshot = await rpc('film-director', 'session.resume', { session_id: first.stored_session_id || first.session_id });
  assert.equal(snapshot.info.model, 'model-b', 'refresh reports actual old model during the running reply');
  assert.equal(snapshot.info.modelSync.pending.model, 'model-a');
  assert.equal(snapshot.info.reasoning_effort, 'high');
  assert.equal(snapshot.info.modelSync.pending.reasoningEffort, 'low');
  hold = false; for (const finish of held.splice(0)) finish();
  await waitFor(() => calls.length > runningIndex && calls.slice(runningIndex).some(row => row.model === 'model-a'), 'queued message using new model', 90_000);
  await waitFor(async () => { const value = await rpc('film-director', 'session.resume', { session_id: first.stored_session_id }); return !value.running && value.messages?.filter(row => row.role === 'assistant').length >= 2; }, 'both replies preserved', 90_000);
  snapshot = await rpc('film-director', 'session.resume', { session_id: first.stored_session_id });
  assert.equal(snapshot.info.model, 'model-a'); assert(!snapshot.info.modelSync.pending);
  assert.equal(snapshot.info.reasoning_effort, 'low');
  assert(calls.some(row => row.model === 'model-b' && row.reasoning === 'high'), 'in-flight request retains old tier');
  assert(calls.some(row => row.model === 'model-a' && row.reasoning === 'low'), 'queued next request uses the selected new tier');
  assert(calls.every(row => row.url.startsWith('/a/') || row.url.startsWith('/b/')));
  console.log('PASS actual old model while streaming; queued next turn uses the new model; both replies survive.');
  }

  // Keep the real native composer mounted while global changes and outer refresh run.
  const composer = frame.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first();
  await composer.fill('Draft must survive global model sync and refresh.');
  await frame.locator('input[type="file"]').first().setInputFiles({ name: 'model-sync-context.txt', mimeType: 'text/plain', buffer: Buffer.from('attachment must survive') });
  await frame.getByText('model-sync-context.txt', { exact: false }).first().waitFor();
  const historyBefore = await composer.innerText();
  await global('b');
  await page.getByRole('button', { name: '刷新 BOT 页面', exact: true }).click();
  await waitFor(async () => !(await page.getByRole('button', { name: '刷新 BOT 页面', exact: true }).isDisabled()), 'outer refresh completes');
  assert.equal(await composer.innerText(), historyBefore);
  assert(await frame.getByText('model-sync-context.txt', { exact: false }).count());
  await frame.getByRole('button', { name: '机器人设置', exact: true }).click();
  assert(await frame.getByRole('menuitem', { name: '设为此机器人默认', exact: true }).count());
  await page.screenshot({ path: path.join(output, 'bot-model-menu-and-draft.png'), timeout: 15_000 }).catch(() => {});
  const project = await app.evaluate((_e, root) => globalThis.__botTestRequire(root + '/dist-electron/projects/repository.js').projectDirById('bot-model-audit'), root);
  const storedHome = path.join(project, '.oxlyc/hermes-bots-native/profiles/film-director');
  assert.equal(parse(fs.readFileSync(path.join(storedHome, 'config.yaml'), 'utf8')).model.default, 'model-b');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click();
  const effortPicker = page.getByRole('button', { name: '全局 BOT 推理强度', exact: true });
  await waitFor(() => effortPicker.isEnabled(), 'global effort choices');
  await effortPicker.click();
  const tierOptions = page.getByRole('listbox').getByRole('option');
  assert.deepEqual(await tierOptions.allTextContents(), ['自动（原生默认）', '低', '高']);
  await page.screenshot({ path: path.join(output, 'global-reasoning-options.png'), timeout: 15_000 });
  await tierOptions.filter({ hasText: /^高$/ }).click();
  await waitFor(async () => (await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).reasoning?.selected === 'high', 'global effort saved through real UI');
  await waitFor(() => effortPicker.isEnabled(), 'global effort synchronization completed');
  assert.equal(parse(fs.readFileSync(path.join(storedHome, 'config.yaml'), 'utf8')).agent.reasoning_effort, 'high');
  // Native Hermes deliberately omits per-model effort lists. The API settings
  // must still expose its shared reasoning scale rather than a disabled default.
  await app.evaluate((_e, root) => {
    const catalog = globalThis.__botTestRequire(root + '/dist-electron/catalog/catalogStore.js');
    catalog.upsertModelCatalogModel({ ...catalog.readCatalog().models.find(row => row.vendorKey === 'b'), meta: {} });
  }, root);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed')));
  await waitFor(async () => (await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).reasoning?.options.includes('ultra'), 'native Hermes scale from model.options');
  await effortPicker.click();
  await tierOptions.filter({ hasText: /^Ultra$/ }).scrollIntoViewIfNeeded();
  await tierOptions.filter({ hasText: /^最高$/ }).click();
  await waitFor(() => parse(fs.readFileSync(path.join(storedHome, 'config.yaml'), 'utf8')).agent.reasoning_effort === 'max', 'native API effort persisted');
  console.log('PASS drafts, attachments, refresh and native Hermes reasoning controls without backend restart.');

  if (slowCatalog) {
    // This opt-in checks real BOT/catalog behavior. Native-account configuration
    // fixtures below belong to the separate, broader settings acceptance run.
    assert(!fs.existsSync(path.join(output, 'restarts.log')));
    fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ passed: true, slowCatalog,
      version: candidate?.version || deployment.version, sha: candidate?.sha || deployment.sha,
      coldOpenMs, concurrentModelReadMs, concurrentHistoryReadMs, catalogCalls, calls,
      realElectron: true, realHermes: true, paidApi: false, draftsAndAttachmentsPreserved: true,
      runningAndQueuedModelSwitch: !settingsOnly, historyPreserved: !settingsOnly, noBackendRestart: true, temp }, null, 2));
    console.log(`PASS isolated slow catalogs, BOT model switching, history, drafts, attachments and reasoning UI. Evidence: ${output}`);
    break acceptance;
  }

  // Account status/configuration is a local fixture; the renderer, IPC, global
  // synchronization and Hermes backend remain real. Never use the signed-in account.
  await app.evaluate((_e, { root, settings, base }) => {
    const req = globalThis.__botTestRequire, fs = req('node:fs');
    const file = settings + '/qoder-agent.json';
    fs.writeFileSync(file, JSON.stringify({ enabled: true, model: 'Qwen-fixture', reasoningEffort: 'max' }));
    const service = req(root + '/dist-electron/ai/qoderAgent/service.js');
    service.getQoderAgentStatus = async () => ({ ...JSON.parse(fs.readFileSync(file, 'utf8')), installed: true, loggedIn: true, running: true,
      baseUrl: base + '/a', models: ['Qwen-fixture', 'Qwen-next'], reasoningEfforts: ['low', 'high', 'max'], executablePath: '', resolvedPath: '', message: '' });
    service.configureQoderAgent = async input => {
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...input })); return { ok: true };
    };
    const catalog = req(root + '/dist-electron/catalog/catalogStore.js');
    catalog.upsertModelCatalogVendor({ key: 'qoder-agent', name: 'Qoder fixture', enabled: true, authType: 'none', baseUrlHint: base + '/a' });
    catalog.upsertModelCatalogModel({ vendorKey: 'qoder-agent', modelKey: 'qoder-agent', kind: 'text', enabled: true });
  }, { root, settings, base });
  const fixtureStatus = await page.evaluate(() => window.oxlycDesktop.qoderAgent.status(false));
  assert.equal(fixtureStatus.model, 'Qwen-fixture', 'the account acceptance must use its local fixture');
  assert.equal(fixtureStatus.loggedIn, true);
  await page.getByRole('tab', { name: 'Qoder', exact: true }).click();
  const qoderPanel = page.getByRole('tabpanel', { name: 'Qoder', exact: true });
  await qoderPanel.waitFor({ state: 'visible' });
  // Hidden Electron windows deliberately ignore synthetic focus refreshes.
  // Refresh through the actual account control after installing the fixture.
  await qoderPanel.locator('[data-account-actions]').getByRole('button', { name: /刷新|Refresh/ }).click();
  const accountEffort = page.locator('#qoder-reasoning-select');
  await waitFor(() => accountEffort.isEnabled(), 'account reasoning fixture');
  await accountEffort.selectOption('high');
  await waitFor(() => accountEffort.isEnabled(), 'unselected account saved');
  assert.equal((await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).effective.vendorKey, 'b', 'editing another account must not change global API');
  await page.getByRole('tabpanel', { name: 'Qoder', exact: true }).getByRole('button', { name: '设为通用文本默认', exact: true }).click();
  await waitFor(async () => (await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).effective.vendorKey === 'qoder-agent', 'account is global default');
  await waitFor(() => accountEffort.isEnabled(), 'native global apply finished');
  assert.equal(await effortPicker.count(), 0, 'native account has no duplicate top reasoning control');
  assert.equal(parse(fs.readFileSync(path.join(storedHome, 'config.yaml'), 'utf8')).agent.reasoning_effort, 'high');
  await accountEffort.selectOption('low');
  await waitFor(() => accountEffort.isEnabled(), 'account effort propagated to BOTs');
  assert.equal((await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).reasoning.selected, 'low');
  assert.equal(parse(fs.readFileSync(path.join(storedHome, 'config.yaml'), 'utf8')).agent.reasoning_effort, 'low');
  assert.equal((await live('film-director', first.session_id)).info.reasoning_effort, 'low', 'account card updates the running BOT, not only its config file');
  assert(!/尚未同步|Hermes runtime is shutting down/.test(await page.locator('body').innerText()), 'UI must report a complete synchronization');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await waitFor(() => accountEffort.isEnabled(), 'refreshed account settings');
  assert.equal(await accountEffort.inputValue(), 'low');
  assert.equal(await effortPicker.count(), 0);
  assert(!fs.existsSync(path.join(output, 'restarts.log')), 'settings/account scans must not restart active BOT backends');
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ passed: true, slowCatalog, catalogCalls, version: candidate?.version || deployment.version,
    sha: candidate?.sha || deployment.sha, coldOpenMs, lazyCanonicalReady: true, reasoningPillResolved: true, settingsOnly, realElectron: true, realHermes: true, nativeAccountStatusFixture: true, accountSingleControl: true, nativeHermesReasoningOptions: true, noBackendRestart: true, paidApi: false, temp, calls, generation: JSON.parse(fs.readFileSync(path.join(settings, 'model-catalog.json'), 'utf8')).botModelRevision }, null, 2));
  await page.getByText('默认文本模型', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, 'account-reasoning-single-control.png'), timeout: 20_000, animations: 'disabled' })
    .catch(error => fs.writeFileSync(path.join(output, 'screenshot-warning.txt'), String(error)));
  console.log(`PASS real UI drafts/attachments/refresh, native Hermes reasoning choices, account-only control and live sync without backend restarts. Evidence: ${output}`);
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure-dom.txt'), await page?.locator('body').innerText({ timeout: 2_000 }).catch(() => 'DOM unavailable') || 'Page unavailable');
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 10_000 }).catch(() => {});
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), calls, temp }, null, 2));
  throw error;
} finally { hold = false; for (const finish of held.splice(0)) finish(); await app?.close(); await new Promise(resolve => server.close(resolve)); }
