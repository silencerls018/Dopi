// Real Electron IPC, native Hermes turn events and renderer banner. Only a local
// completion fixture is used; all profiles, projects and settings are isolated.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { stringify } from 'yaml';

const require = createRequire(import.meta.url), root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-banner-'));
const output = path.join(root, '.artifacts/bot-background-work');
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: false, status: 'running', temp }, null, 2));
const profile = 'banner-test', home = path.join(temp, 'hermes/profiles', profile);
let calls = 0, delegated = false;
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk;
  if (req.url === '/v1/models') { res.end(JSON.stringify({ data: [{ id: 'banner-model', object: 'model' }] })); return; }
  if (req.url !== '/v1/chat/completions') { res.statusCode = 404; res.end('{}'); return; }
  const json = JSON.parse(body); calls += 1;
  const background = json.model === 'banner-peer-model';
  const dispatch = !background && !delegated && JSON.stringify(json.messages).includes('START_BACKGROUND');
  if (dispatch) {
    delegated = true;
    const tool = { id: 'call_background', type: 'function', function: { name: 'message_agent', arguments: JSON.stringify({ target: 'banner-peer', message: 'BACKGROUND_REPLY: 请返回本地后台验收完成。' }) } };
    res.setHeader('Content-Type', json.stream ? 'text/event-stream' : 'application/json');
    if (json.stream) {
      res.write(`data: ${JSON.stringify({ id: 'fixture-tool', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, ...tool }] }, finish_reason: null }] })}\n\n`);
      res.end(`data: ${JSON.stringify({ id: 'fixture-tool', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`);
    } else res.end(JSON.stringify({ id: 'fixture-tool', model: json.model, choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [tool] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    return;
  }
  await new Promise(resolve => setTimeout(resolve, background ? 25000 : 8000));
  if (res.destroyed) return;
  const reply = background ? '本地后台验收完成' : '本地验收完成';
  res.setHeader('Content-Type', json.stream ? 'text/event-stream' : 'application/json');
  if (json.stream) {
    res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: { role: 'assistant', content: reply }, finish_reason: null }] })}\n\n`);
    res.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  } else res.end(JSON.stringify({ id: 'fixture', model: json.model, choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/v1`;
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(path.join(home, 'SOUL.md'), 'Reply once to the user. Do not call any tools.');
fs.writeFileSync(path.join(home, 'profile.yaml'), stringify({ name: profile, ui_meta: { 'hermes-bots': { title: '状态验收BOT' } } }));
fs.writeFileSync(path.join(home, '.env'), 'BANNER_FIXTURE_KEY=local-fixture\n');
fs.writeFileSync(path.join(home, 'config.yaml'), stringify({ model: { default: 'banner-model', provider: 'custom:banner-fixture', base_url: base }, providers: { 'banner-fixture': { base_url: base, key_env: 'BANNER_FIXTURE_KEY', transport: 'chat_completions' } }, platform_toolsets: { cli: [], api_server: [] }, agent: { max_turns: 2 } }));
const entry = path.join(temp, 'main.cjs');
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());
globalThis.__bannerRequire=require;const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};return listener(...args)});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`);
const runtime = process.env.OXLYC_BANNER_TEST_RUNTIME || JSON.parse(fs.readFileSync(path.join(root, 'hermes-runtime.json'), 'utf8')).venvDirectory;
const marker = JSON.parse(fs.readFileSync(path.resolve(root, '../.runtime', runtime, '.oxlyc-hermes-runtime-update.json'), 'utf8'));
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_PYTHON: path.resolve(root, '../.runtime', runtime, 'Scripts/python.exe'), OXLYC_HERMES_SOURCE_DIR: path.resolve(root, '../.runtime/hermes-agent-sources', marker.sha) };
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV;
let app, page;
async function waitForFact(read, label) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const value = await read(); if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Native fact timeout: ' + label);
}
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 });
  page = await app.firstWindow();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 30000 });
  await page.evaluate(() => {
    for (const id of ['banner-a', 'banner-b']) {
      window.oxlycDesktop.projects.create({ id, name: id, payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } });
    }
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN');
  });
  // Current BOT homes contain app roles and project-owned profiles. Seed the
  // fixture into those isolated homes, rather than assuming global custom bots
  // are imported into every project.
  await app.evaluate((_electron, { root, profile, home, python, source }) => {
    const fs = globalThis.__bannerRequire('node:fs'), path = globalThis.__bannerRequire('node:path');
    const { execFileSync } = globalThis.__bannerRequire('node:child_process');
    const { projectDirById } = globalThis.__bannerRequire(root + '/dist-electron/projects/repository.js');
    for (const id of ['banner-a', 'banner-b']) {
      const target = path.join(projectDirById(id), '.oxlyc/hermes-bots-native/profiles', profile);
      fs.mkdirSync(target, { recursive: true }); fs.cpSync(home, target, { recursive: true });
      const peer = path.join(projectDirById(id), '.oxlyc/hermes-bots-native/profiles/banner-peer');
      fs.mkdirSync(peer, { recursive: true }); fs.cpSync(home, peer, { recursive: true });
      fs.writeFileSync(path.join(peer, 'config.yaml'), fs.readFileSync(path.join(peer, 'config.yaml'), 'utf8').replace('default: banner-model', 'default: banner-peer-model'));
      fs.writeFileSync(path.join(peer, 'profile.yaml'), 'name: banner-peer\nui_meta:\n  hermes-bots:\n    title: 后台验收岗\n');
      // Prepare custom fixture roles exactly like managed roles, including the
      // canonical session's project cwd, without opening either peer chat.
      execFileSync(python, [path.join(root, 'resources/hermes-native-bots/prepare_home.py')], {
        cwd: source, windowsHide: true, timeout: 60000, env: { ...process.env, PYTHONPATH: source,
          OXLYC_BOT_PREPARE: JSON.stringify({ root: path.join(projectDirById(id), '.oxlyc/hermes-bots-native'), directory: projectDirById(id), title: 'Bot Chat', profiles: [profile, 'banner-peer'].map(name => ({ name, source: home })) }) },
      });
    }
  }, { root, profile, home, python: env.OXLYC_HERMES_PYTHON, source: env.OXLYC_HERMES_SOURCE_DIR });
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('banner-a', { kind: 'storage', key: 'selected-roster-bot-v1', value: 'local::banner-test' }));
  await page.evaluate(() => { location.hash = '/studio?projectId=banner-a'; });
  const toggle = page.getByRole('button', { name: 'BOT 模式', exact: true }); await toggle.waitFor();
  await toggle.focus(); await toggle.press('Enter');
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 90000 });
  await frame.locator('[data-roster-key="local::banner-test"]').waitFor();
  const composer = frame.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first();
  const strip = page.locator('.agent-banner__strip');
  const started = Date.now();
  await composer.fill('请只回复一次：本地验收完成'); await composer.press('Enter');
  await strip.getByRole('button', { name: /banner-test.*(工作|运行|思考)/ }).waitFor({ timeout: 30000 });
  const workingLatencyMs = Date.now() - started;
  await frame.locator('[data-oxlyc-native-chat]').getByText('本地验收完成', { exact: true }).waitFor({ timeout: 60000 });
  await strip.getByRole('button', { name: /banner-test.*已响应/ }).waitFor({ timeout: 10000 });
  console.log('Verified native working and completed banner states', { workingLatencyMs });
  await strip.screenshot({ path: path.join(output, 'completed.png'), timeout: 5000 }).catch(() => {});
  // The same cached board snapshot must not freeze the native role at working.
  const status = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('banner-a'));
  assert.equal(status.agents.find(a => a.assignee === 'banner-test').status, 'idle');
  const unrelated = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('banner-b'));
  assert(!unrelated.agents.some(a => a.assignee === 'banner-test'), 'other projects do not inherit completed BOT chat');
  await composer.fill('请再回复一次：本地验收完成'); await composer.press('Enter');
  const stop = strip.getByRole('button', { name: 'banner-test · 停止任务', exact: true }); await stop.waitFor({ timeout: 10000 });
  await stop.click();
  await page.waitForFunction(async () => {
    const result = await window.oxlycDesktop.kanban.agentStatus('banner-a');
    return result.agents.find(a => a.assignee === 'banner-test')?.outcome === 'stopped';
  }, undefined, { timeout: 8000 });
  await composer.fill('START_BACKGROUND：请向 banner-peer 派工。'); await composer.press('Enter');
  await strip.getByRole('button', { name: /banner-peer.*(等待模型响应|执行中)/ }).waitFor({ timeout: 90000 });
  const backgroundStatus = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('banner-a'));
  assert.equal(backgroundStatus.agents.find(a => a.assignee === 'banner-peer')?.status, 'working');
  assert.equal(backgroundStatus.agents.find(a => a.assignee === 'banner-peer')?.botCanStop, false);
  await strip.screenshot({ path: path.join(output, 'background-working.png'), timeout: 5000 }).catch(() => {});
  await strip.getByRole('button', { name: /banner-peer.*已回复/ }).waitFor({ timeout: 90000 });
  const isolated = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('banner-b'));
  assert(!isolated.agents.some(a => a.assignee === 'banner-peer' && a.workSource === 'bot'));
  console.log('Verified unopened native CLI peer execution and completion', { delegated });
  // Exercise the other native transport: an actively working Desktop owner receives the DM.
  await strip.getByRole('button', { name: /banner-peer.*已回复/ }).click();
  await page.getByRole('button', { name: '打开岗位对话', exact: true }).click();
  // Hermes folds a bot's own outbound reply in its source chat. Verify the
  // existing native disclosure, not a fictitious always-expanded transcript.
  await frame.locator('[data-oxlyc-native-chat]').getByText('show reply', { exact: true }).first().click({ timeout: 60000 });
  await frame.locator('[data-oxlyc-native-chat]').getByText('本地后台验收完成', { exact: true }).first().waitFor({ timeout: 30000 });
  const peerHome = await app.evaluate((_electron, root) => {
    const path = globalThis.__bannerRequire('node:path');
    return path.join(globalThis.__bannerRequire(root + '/dist-electron/projects/repository.js').projectDirById('banner-a'), '.oxlyc/hermes-bots-native/profiles/banner-peer');
  }, root);
  // An idle history view does not necessarily retain an execution lease.
  // Start a real local turn so the native owner, not the UI selection, proves readiness.
  await composer.fill('WARM_LIVE：请回复本地后台验收完成。'); await composer.press('Enter');
  await waitForFact(() => JSON.parse(fs.readFileSync(path.join(peerHome, 'runtime/active_sessions.json'), 'utf8')).entries.some(lease => lease.metadata?.bot_live_delivery_consumer === true), 'Desktop owner readiness');
  const tickets = () => {
    const dir = path.join(peerHome, 'runtime/bot_live_delivery');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter(file => /^[a-f0-9]+\.json$/.test(file)).map(file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))) : [];
  };
  await frame.locator('[data-roster-key="local::banner-test"]').click();
  await composer.waitFor();
  delegated = false;
  await composer.fill('START_BACKGROUND_LIVE：再次向 banner-peer 派工。'); await composer.press('Enter');
  await waitForFact(() => tickets().some(ticket => ticket.status === 'claimed'), 'new live delivery claimed');
  await waitForFact(() => tickets().some(ticket => ticket.status === 'settled'), 'new live delivery settled');
  await page.waitForFunction(async () => {
    const state = await window.oxlycDesktop.kanban.agentStatus('banner-a');
    return state.agents.find(a => a.assignee === 'banner-peer')?.status === 'working';
  }, undefined, { timeout: 90000 });
  await page.waitForFunction(async () => {
    const state = await window.oxlycDesktop.kanban.agentStatus('banner-a');
    return state.agents.find(a => a.assignee === 'banner-peer')?.outcome === 'responded';
  }, undefined, { timeout: 90000 });
  console.log('Verified native live-owner peer completion');
  assert.equal(tickets().some(ticket => ticket.status === 'settled'), true, 'the second dispatch must use the real live-owner transport');
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, realElectron: true, realHermes: true,
    localCompletion: true, paidApi: false, runtime: marker.version, unopenedBackgroundDispatch: delegated, liveOwnerDispatch: true, roleNavigation: true, workingLatencyMs, completionRefresh: true, projectIsolation: true, nativeStop: true, calls, temp }, null, 2));
  console.log('PASS BOT banner: real native start/completion, cache refresh, project isolation and native stop.', { workingLatencyMs, calls });
} catch (error) {
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: false, error: String(error), calls, temp }, null, 2));
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), calls, temp }, null, 2));
  if (page) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {});
  throw error;
} finally { await app?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
