// Production Electron IPC and real Hermes; completion responses come only from
// an isolated loopback fixture. No existing profile, project or paid API use.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-model-desktop-'));
const output = path.join(root, '.artifacts/bot-model-selector-optimization-20261008/desktop');
fs.mkdirSync(output, { recursive: true });
const profile = 'model-selector-test';
const home = path.join(temp, 'hermes/profiles', profile);
const calls = [];
const server = http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const json = body ? JSON.parse(body) : {};
  calls.push({ url: req.url, authorization: req.headers.authorization, model: json.model });
  if (req.url.endsWith('/models')) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'test-model', object: 'model' }, { id: 'next-model', object: 'model' }] }));
  } else if (req.url.endsWith('/chat/completions')) {
    const message = { role: 'assistant', content: 'Local model selector fixture passed.' };
    if (json.stream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`);
      res.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ id: 'fixture', object: 'chat.completion', model: json.model, choices: [{ index: 0, message, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    }
  } else { res.statusCode = 404; res.end('{}'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const settings = path.join(temp, 'settings');
fs.mkdirSync(settings, { recursive: true });
const timestamp = new Date().toISOString();
const vendors = ['a', 'b'].map(key => ({ key: `model-test-${key}`, name: `模型验收 ${key}`, enabled: true, authType: 'bearer', providerKind: 'openai-compatible', baseUrlHint: `${base}/${key}`, createdAt: timestamp, updatedAt: timestamp }));
fs.writeFileSync(path.join(settings, 'model-catalog.json'), JSON.stringify({ version: 8, vendors, models: vendors.map(vendor => ({ vendorKey: vendor.key, modelKey: 'internal', modelAlias: 'test-model', labelZh: '验收模型', kind: 'text', enabled: true, createdAt: timestamp, updatedAt: timestamp })), mappings: [], apiKeysByVendor: Object.fromEntries(['a', 'b'].map(key => [`model-test-${key}`, { vendorKey: `model-test-${key}`, apiKey: `fixture-${key}`, enc: 'plain', enabled: true, createdAt: timestamp, updatedAt: timestamp }])), defaultTextModel: { vendorKey: 'model-test-a', modelKey: 'internal' }, defaultTextModelSource: 'explicit' }));
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(path.join(home, 'SOUL.md'), 'Only answer the local model selector acceptance prompt. Do not use tools.');
fs.writeFileSync(path.join(home, 'profile.yaml'), stringify({ name: profile, description: 'Isolated model picker acceptance', ui_meta: { 'hermes-bots': { title: '模型选择验收' } } }));
fs.writeFileSync(path.join(home, '.env'), 'INITIAL_LOCAL_API_KEY=fixture-original\nOPENAI_API_KEY=fixture-generic-preserve\n');
fs.writeFileSync(path.join(home, 'config.yaml'), stringify({ model: { default: 'test-model', provider: 'custom:initial-local', base_url: `${base}/a/v1` }, providers: { 'initial-local': { base_url: `${base}/a/v1`, key_env: 'INITIAL_LOCAL_API_KEY', transport: 'chat_completions' } }, platform_toolsets: { api_server: [] }, agent: { max_turns: 2 }, ui_meta: { 'hermes-bots': { title: '模型选择验收' } } }));
const entry = path.join(temp, 'main.cjs');
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "globalThis.__modelSelectorRequire=require;const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};return listener(...args);});",
  `require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
].join('\n'));
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_PYTHON: process.env.OXLYC_HERMES_PYTHON || path.resolve(root, '../.runtime/hermes-venv/Scripts/python.exe'),
  OXLYC_HERMES_SOURCE_DIR: process.env.OXLYC_HERMES_SOURCE_DIR || path.resolve(root, '../.runtime/hermes-desktop-sources', JSON.parse(fs.readFileSync(path.join(root, 'hermes-desktop.json'), 'utf8')).sha),
};
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV;
let app, page;
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(async base => {
    await window.oxlycDesktop.projects.create({ id: 'model-selector', name: '模型选择隔离验收', payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } });
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN');
    location.hash = '/studio?projectId=model-selector';
  }, base);
  await page.reload();
  const rpc = (method, params = {}) => page.evaluate(async ({ profile, method, params }) => {
    const result = await window.oxlycDesktop.bots.desktop('model-selector', { kind: 'rpc', profile, method, params: { ...params, profile }, timeoutMs: 90000 });
    if (result?.__oxlycRpcError) throw new Error(result.__oxlycRpcError.message);
    return result;
  }, { profile, method, params });
  const request = payload => page.evaluate(({ profile, payload }) => window.oxlycDesktop.bots.desktop('model-selector', { profile, ...payload }), { profile, payload });
  await page.evaluate(profile => { window.__modelEvents = []; window.oxlycDesktop.bots.onDesktopEvent(value => { if (value.profile === profile) window.__modelEvents.push(value.event); }); }, profile);
  const snapshot = await rpc('session.create', { title: 'Model selector acceptance' });
  const session_id = snapshot.session_id;
  const storedId = snapshot.stored_session_id;
  assert(session_id);
  const initial = parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).model;
  if (snapshot.info?.lazy) {
    await rpc('process.list', { session_id });
    await page.waitForFunction(session_id => window.__modelEvents.some(event => event.session_id === session_id && event.type === 'session.info' && event.payload.lazy !== true), session_id, { timeout: 30000 });
  }
  const target = await request({ kind: 'prepare-catalog-model', vendorKey: 'model-test-b', modelKey: 'test-model' });
  assert.deepEqual(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).model, initial, 'preparation leaves default unchanged');
  const switched = await rpc('config.set', { session_id, key: 'model', value: `${target.model} --provider ${target.provider} --session` });
  assert(!switched.confirm_required, 'loopback fixture is not an expensive provider');
  const options = await request({ kind: 'catalog-models', session_id });
  fs.writeFileSync(path.join(output, 'switch-diagnostic.json'), JSON.stringify({ snapshot, target, switched, options }, null, 2));
  assert(options.providers.some(row => row.slug === 'oxlyc-catalog:model-test-b' && row.aliases.includes(target.provider)));
  assert.deepEqual(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).model, initial, 'session switch leaves default unchanged');
  await rpc('prompt.submit', { session_id, text: 'Reply once without tools: model selector fixture.' });
  await page.waitForFunction(session_id => window.__modelEvents.some(event => event.session_id === session_id && event.type === 'message.complete'), session_id, { timeout: 60000 });
  const finished = await rpc('session.resume', { session_id: storedId || session_id });
  assert(finished.messages?.some(row => String(row.text || row.content || '').includes('Local model selector fixture passed.')), 'real Hermes uses freshly staged provider/key');
  assert(calls.some(call => call.url === '/b/v1/chat/completions' && call.authorization === 'Bearer fixture-b' && call.model === 'test-model'), 'endpoint and isolated account key are live');
  assert(!calls.some(call => call.url === '/a/v1/chat/completions'), 'other account did not receive this turn');
  console.log('PASS real Hermes completion routes same-ID model to account B with its dedicated credential; session switch preserves defaults.');
  await request({ kind: 'save-bot-model-default', vendorKey: 'model-test-b', modelKey: 'test-model' });
  assert.equal(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).model.provider, target.provider);
  assert(fs.readFileSync(path.join(home, '.env'), 'utf8').includes('OPENAI_API_KEY=fixture-generic-preserve'));
  await app.evaluate((_electron, { root, home }) => {
    globalThis.__modelSelectorRequire(root + '/dist-electron/ai/hermes/roleProfileSync.js').syncApiRuntimeToProfile({ provider: 'custom', model: 'unrelated-general', baseUrl: 'https://unused.example/v1', apiKey: 'unused-fixture-key' }, home);
  }, { root, home });
  assert.equal(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).model.provider, target.provider, 'general-profile sync preserves explicit BOT authority');
  const newSession = await rpc('session.create', { title: 'Saved BOT default acceptance' });
  assert.equal(newSession.info?.model || newSession.model, 'test-model');
  const sidebar = page.locator('aside[aria-label="项目资源管理器"]');
  if (await sidebar.getAttribute('data-collapsed') === 'false') await page.getByRole('button', { name: '收起侧栏', exact: true }).first().click();
  await page.mouse.move(1100, 650);
  await sidebar.locator('[data-sidebar-panel-keep-alive]').waitFor({ state: 'hidden' });
  // Keyboard activation avoids the rail's hover expansion moving the target
  // during a synthetic pointer click.
  const botButton = page.getByRole('button', { name: 'BOT 模式', exact: true });
  await botButton.focus(); await botButton.press('Enter');
  await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').waitFor({ state: 'visible' });
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  await frame.getByText('模型选择验收', { exact: true }).first().click();
  await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 60000 });
  await frame.getByRole('button', { name: '打开模型选择器', exact: true }).click();
  await frame.getByRole('combobox').fill('test-model');
  await frame.getByRole('option').first().waitFor();
  await page.screenshot({ path: path.join(output, 'desktop-picker.png'), timeout: 10000, animations: 'disabled' }).catch(() => console.log('Screenshot unavailable; continuing the real UI interaction checks.'));
  const chooseA = frame.locator('[role="option"][data-value="oxlyc-catalog:model-test-a:test-model"]');
  const box = await chooseA.boundingBox(); assert(box);
  await page.mouse.move(5, 5); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
  await chooseA.click();
  await frame.locator('[data-oxlyc-native-chat]').getByText('已切换到 test-model', { exact: true }).waitFor({ timeout: 40000 });
  await frame.getByRole('dialog').filter({ has: frame.getByRole('combobox') }).waitFor({ state: 'hidden' });
  assert.equal(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).model.provider, target.provider, 'fresh UI session switch does not replace the saved BOT default');
  const composer = frame.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first();
  await composer.fill('Reply once without tools: UI model selector fixture.');
  await composer.press('Enter');
  await frame.locator('[data-oxlyc-native-chat]').getByText('Local model selector fixture passed.', { exact: true }).waitFor({ timeout: 60000 });
  assert(calls.some(call => call.url === '/a/v1/chat/completions' && call.authorization === 'Bearer fixture-a'), 'fresh UI model switch reaches account A with its dedicated key');
  await page.screenshot({ path: path.join(output, 'desktop-chat-switch.png'), timeout: 10000, animations: 'disabled' }).catch(() => console.log('Screenshot unavailable; completion and routing assertions passed.'));
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, realElectron: true, realHermesRpc: true, localFixtureCompletion: true, freshUiSwitchAndCompletion: true, paidApi: false, sessionOnlyPreservesDefault: true, dedicatedCredential: true, explicitDefault: true, uiPicker: true, calls, temp }, null, 2));
  console.log('PASS production Electron + real Hermes RPC/loopback completion: isolated account switch, untouched generic key/default, explicit BOT default and actual official picker.');
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {});
  fs.writeFileSync(path.join(output, 'failure-calls.json'), JSON.stringify({ calls, temp }, null, 2));
  throw error;
} finally { await app?.close(); await new Promise(resolve => server.close(resolve)); }
