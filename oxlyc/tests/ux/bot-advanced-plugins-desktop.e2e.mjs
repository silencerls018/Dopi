// Isolated production Electron + real Hermes native BOT Advanced plugin listing; no model turns.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-advanced-plugins-e2e-'));
const output = process.env.OXLYC_HERMES_TEST_OUTPUT || path.join(root, '.artifacts', `bot-advanced-plugins-${Date.now()}`);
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
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env });
  page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded');
  await app.evaluate(({ ipcMain }, { output }) => {
    const original = ipcMain._invokeHandlers.get('oxlyc:bots:desktop');
    ipcMain.removeHandler('oxlyc:bots:desktop');
    ipcMain.handle('oxlyc:bots:desktop', async (event, payload) => {
      const log = value => globalThis.__botTestRequire('node:fs').appendFileSync(output + '/rpc.jsonl',
        JSON.stringify({ kind: payload.kind, method: payload.method, profile: payload.profile, projectId: payload.projectId, action: payload.params?.action, ...value }) + '\n');
      try { const result = await original(event, payload); log({ ok: !result?.__oxlycRpcError, rpcError: result?.__oxlycRpcError }); return result; }
      catch(error) { log({ error: String(error) }); throw error; }
    });
  }, { output });
  page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') fs.appendFileSync(path.join(output,'console.log'),message.text()+'\n'); });
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'plugins-audit', name: 'Plugins audit', payload: {} });
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); window.location.hash = '/studio?projectId=plugins-audit';
  });
  await page.reload();
  const botButton = page.getByRole('button', { name: 'BOT 模式', exact: true });
  await botButton.focus(); await botButton.press('Enter');
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  // Leave the sidebar hover zone before using the embedded roster. Clicking a
  // transient collapse button races its automatic mouse-leave animation.
  await page.mouse.move(1200, 80);
  await page.getByRole('button', { name: /刷新.*BOT.*页面/ }).focus();
  await page.waitForFunction(() => !document.querySelector('aside[data-hover-expanded="true"]'));
  const history = async () => page.evaluate(() => window.oxlycDesktop.bots.desktop('plugins-audit',
    { kind: 'rpc', profile: 'film-director', method: 'session.list', params: { include_hidden: true } }));
  // The first BOT view adopts/creates its canonical chat asynchronously.
  // Compare the advanced editor against that settled baseline, not initial boot.
  await waitFor(async () => (await history()).sessions.some(session => session.title === 'Bot Chat'), 'canonical chat ready');
  const historyBefore = await history();
  await frame.getByText('美术', { exact: true }).first().click({ button: 'right', timeout: 90_000 });
  await frame.getByRole('menuitem', { name: /编辑/ }).click();
  await frame.getByRole('button', { name: /高级.*模型/ }).click();
  await frame.getByRole('button', { name: /^(Plugins|插件)$/ }).click();
  const readRpc = () => fs.readFileSync(path.join(output, 'rpc.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  await waitFor(() => readRpc().some(call => call.method === 'plugins.manage' && call.action === 'list' && call.ok
    && call.profile === 'production-designer'), 'native plugin list for edited BOT');
  const body = await frame.locator('body').innerText();
  assert(!body.includes('Unsupported BOT RPC'), 'advanced page must not show a rejected RPC');
  const pluginCalls = readRpc().filter(call => call.method === 'plugins.manage');
  assert(pluginCalls.length > 0);
  assert(pluginCalls.every(call => call.ok && call.action === 'list' && call.profile === 'production-designer'
    && call.projectId === 'plugins-audit'), 'opening advanced only lists plugins for the edited BOT');
  assert.deepEqual(await history(), historyBefore, 'opening advanced preserves existing session identities/history');
  const otherProject = await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'plugins-audit-b', name: 'Other project', payload: {} });
    return window.oxlycDesktop.bots.desktop('plugins-audit-b',
      { kind: 'rpc', profile: 'production-designer', method: 'plugins.manage', params: { action: 'list' } });
  });
  assert(Array.isArray(otherProject.plugins), 'same-named BOT in another project reaches the native plugin list');
  const crossProfile = await page.evaluate(() => window.oxlycDesktop.bots.desktop('plugins-audit',
    { kind: 'rpc', profile: 'production-designer', method: 'plugins.manage', params: { action: 'list', profile: 'film-director' } })
    .then(() => null, error => error.message));
  assert(crossProfile?.includes('其他 BOT'), 'mismatched profile must remain rejected');
  const unexpected = calls.filter(call => !(call.method === 'GET' && call.url === '/a/v1/models/model-a')
    && !(call.method === 'POST' && call.url === '/a/api/show'));
  assert.deepEqual(unexpected, [], 'opening Advanced must not start model turns');
  await page.screenshot({ path: path.join(output, 'advanced.png') });
  fs.writeFileSync(path.join(output, 'visible.txt'), body);
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ passed: true, temp, realElectron: true, realHermes: true,
    nativeAdvanced: true, editedProfile: 'production-designer', activeChatProfile: 'film-director',
    nativePluginRead: true, crossProfileRejected: true, sessionListUnchanged: true, noPaidModels: true,
    pluginCalls, fixtureRequests: calls }, null, 2));
  console.log('PASS native Advanced plugin list, edited profile, unchanged history, second project and cross-profile rejection', output);
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), temp }, null, 2));
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error;
} finally { await app?.close(); await new Promise(resolve => server.close(resolve)); }
