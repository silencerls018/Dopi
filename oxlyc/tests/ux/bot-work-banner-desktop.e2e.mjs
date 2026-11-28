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
const output = path.join(root, '.artifacts/bot-work-banner');
fs.mkdirSync(output, { recursive: true });
const profile = 'banner-test', home = path.join(temp, 'hermes/profiles', profile);
let calls = 0;
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk;
  if (req.url === '/v1/models') { res.end(JSON.stringify({ data: [{ id: 'banner-model', object: 'model' }] })); return; }
  if (req.url !== '/v1/chat/completions') { res.statusCode = 404; res.end('{}'); return; }
  const json = JSON.parse(body); calls += 1;
  await new Promise(resolve => setTimeout(resolve, 4000));
  if (res.destroyed) return;
  const reply = '本地验收完成';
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
globalThis.__bannerRequire=require;globalThis.__botRpcReceipts=[];globalThis.__unsupportedBotRpc=[];
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
const payload=args[1],method=channel==='oxlyc:bots:desktop'&&payload?.kind==='rpc'?payload.method:'';
try{const result=await listener(...args);
if(method&&(method.startsWith('groups.')||method==='config.get'))globalThis.__botRpcReceipts.push({method,ok:!result?.__oxlycRpcError});
return result;}catch(error){if(method&&String(error).includes('Unsupported BOT RPC'))globalThis.__unsupportedBotRpc.push(method);throw error;}});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`);
const marker = JSON.parse(fs.readFileSync(path.resolve(root, '../.runtime/hermes-venv/.oxlyc-hermes-runtime-update.json'), 'utf8'));
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_PYTHON: process.env.OXLYC_HERMES_PYTHON || path.resolve(root, '../.runtime/hermes-venv/Scripts/python.exe'),
  OXLYC_HERMES_SOURCE_DIR: process.env.OXLYC_HERMES_SOURCE_DIR || path.resolve(root, '../.runtime/hermes-agent-sources', marker.sha) };
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV;
let app, page;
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
  await app.evaluate((_electron, { root, profile, home }) => {
    const fs = globalThis.__bannerRequire('node:fs'), path = globalThis.__bannerRequire('node:path');
    const { projectDirById } = globalThis.__bannerRequire(root + '/dist-electron/projects/repository.js');
    for (const id of ['banner-a', 'banner-b']) {
      const target = path.join(projectDirById(id), '.oxlyc/hermes-bots-native/profiles', profile);
      fs.mkdirSync(target, { recursive: true }); fs.cpSync(home, target, { recursive: true });
    }
  }, { root, profile, home });
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('banner-a', { kind: 'storage', key: 'selected-roster-bot-v1', value: 'local::banner-test' }));
  await page.evaluate(() => { location.hash = '/studio?projectId=banner-a'; });
  const toggle = page.getByRole('button', { name: 'BOT 模式', exact: true }); await toggle.waitFor();
  await toggle.focus(); await toggle.press('Enter');
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 90000 });
  await frame.locator('[data-roster-key="local::banner-test"]').waitFor();
  const composer = frame.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first();
  const strip = page.locator('.agent-banner__strip');
  const refresh = page.getByRole('button', { name: '刷新 BOT 页面', exact: true });
  await refresh.waitFor();
  assert.equal(await page.getByRole('button', { name: '重新连接', exact: true }).count(), 0);
  assert.equal(await frame.locator('[data-oxlyc-bot-model-controls]').count(), 0);
  assert.equal(await frame.getByRole('button', { name: '打开模型选择器', exact: true }).count(), 1);
  const iframe = await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').elementHandle();
  const embedded = await iframe.contentFrame();
  // pageerror misses rejected IPC calls caught and painted by the official UI.
  // Reproduce the reported roster action and assert the real backend receipts.
  const gatewayRefresh = frame.getByRole('button', { name: '刷新网关群组', exact: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    const count = await app.evaluate(() => globalThis.__botRpcReceipts.filter(row => row.method === 'groups.list').length);
    await gatewayRefresh.click();
    await assert.doesNotReject(async () => {
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        const receipts = await app.evaluate(() => globalThis.__botRpcReceipts);
        if (receipts.filter(row => row.method === 'groups.list').length > count) return;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      throw new Error('Gateway group refresh did not reach groups.list');
    });
  }
  const readConfig = await page.evaluate(() => window.oxlycDesktop.bots.desktop('banner-a', {
    kind: 'rpc', profile: 'banner-test', method: 'config.get', params: { profile: 'banner-test', key: 'busy' },
  }));
  assert.equal(typeof readConfig.value, 'string');
  const receipts = await app.evaluate(() => globalThis.__botRpcReceipts);
  for (const method of ['groups.capabilities', 'groups.list', 'config.get']) {
    assert(receipts.some(row => row.method === method && row.ok), method + ' must reach official Hermes');
  }
  assert(receipts.every(row => row.ok), 'Official roster/config reads must succeed');
  assert(!(await embedded.locator('body').innerText()).includes('Unsupported BOT RPC'));
  assert.equal(calls, 0, 'Group refresh and configuration reads do not call a model');
  const groupRpc = (projectId, method, params = {}) => page.evaluate(({ projectId, method, params }) =>
    window.oxlycDesktop.bots.desktop(projectId, { kind: 'rpc', profile: 'banner-test', method, params: { ...params, profile: 'banner-test' } }),
  { projectId, method, params });
  const roomId = `rpc-regression-${Date.now()}`;
  const created = await groupRpc('banner-a', 'groups.create', { room_id: roomId, name: '隔离群组验收',
    members: ['banner-test', 'gaffer'].map(profile => ({ member_id: profile, profile, handle: profile, target: { kind: 'local', profile } })) });
  assert.equal(created.room?.room_id, roomId, 'Official Hermes creates the project-owned room');
  const roomState = await groupRpc('banner-a', 'groups.state', { room_id: roomId });
  assert.equal(roomState.room?.room_id, roomId);
  assert(Array.isArray((await groupRpc('banner-a', 'groups.log', { room_id: roomId })).events));
  const otherRooms = await groupRpc('banner-b', 'groups.list');
  assert(!otherRooms.rooms.some(room => room.room_id === roomId), 'Other project cannot discover this room');
  const otherState = await groupRpc('banner-b', 'groups.state', { room_id: roomId });
  assert(otherState.__oxlycRpcError, 'A known foreign room ID cannot bypass project home isolation');
  assert.equal(calls, 0, 'Group creation and isolation checks do not submit any model work');
  await embedded.evaluate(() => {
    window.__refreshIdentity = 'kept'; window.__fixtureActions = [];
    for (const type of ['click', 'keydown', 'focusin']) document.addEventListener(type, event => {
      window.__fixtureActions.push({ type, key: event.key, target: event.target.outerHTML?.slice(0, 400) });
    }, true);
  });
  const draft = '刷新验收：保留草稿';
  await composer.fill(draft);
  await frame.locator('[data-oxlyc-native-chat] input[type=file]').setInputFiles({ name: 'refresh-draft.txt', mimeType: 'text/plain', buffer: Buffer.from('keep this attachment') });
  await frame.getByText('refresh-draft.txt', { exact: true }).waitFor();
  await refresh.click();
  await page.waitForFunction(() => document.querySelector('button[aria-label="刷新 BOT 页面"]')?.getAttribute('aria-busy') === 'false', undefined, { timeout: 50000 });
  assert.equal(await embedded.evaluate(() => window.__refreshIdentity), 'kept', 'Refresh does not replace the iframe');
  assert.equal(await composer.innerText(), draft);
  await frame.getByText('refresh-draft.txt', { exact: true }).waitFor();
  assert.equal(calls, 0, 'Refresh does not send drafts to a model');
  await page.getByRole('button', { name: '项目库', exact: true }).click();
  await page.locator('.oxlyc-library-page').waitFor({ state: 'visible' });
  assert.equal(embedded.isDetached(), false, 'Opening the project homepage keeps the BOT mounted');
  await toggle.click();
  await page.locator('.oxlyc-library-page').waitFor({ state: 'detached' });
  assert.equal(await embedded.evaluate(() => window.__refreshIdentity), 'kept', 'Returning from the homepage does not reload BOT');
  assert.equal(await composer.innerText(), draft, 'Draft survives homepage navigation');
  await frame.getByText('refresh-draft.txt', { exact: true }).waitFor();
  assert.equal(calls, 0, 'Homepage navigation does not submit the draft');
  const assertPlacement = async () => {
    const [buttonBox, stripBox] = await Promise.all([refresh.boundingBox(), strip.boundingBox()]);
    assert(buttonBox && stripBox && buttonBox.x >= stripBox.x + stripBox.width, 'Refresh stays outside the scrolling roles at the right edge');
    assert(Math.abs(buttonBox.y - stripBox.y) < 12, 'Refresh shares the role status row');
    const viewport = page.viewportSize();
    if (viewport) assert(buttonBox.x + buttonBox.width <= viewport.width, 'Refresh remains on screen');
  };
  await page.setViewportSize({ width: 1280, height: 850 });
  await assertPlacement();
  await page.screenshot({ path: path.join(output, 'bot-layout-refresh.png'), timeout: 10000 });
  await page.setViewportSize({ width: 760, height: 850 });
  await assertPlacement();
  await page.setViewportSize({ width: 1280, height: 850 });
  await frame.getByRole('button', { name: /移除.*refresh-draft.txt|删除.*refresh-draft.txt|Remove.*refresh-draft.txt/ }).click();
  const started = Date.now();
  await composer.click(); await composer.fill('请只回复一次：本地验收完成'); await composer.press('Enter');
  await strip.getByRole('button', { name: /banner-test.*(工作|运行|思考)/ }).waitFor({ timeout: 4000 });
  const workingLatencyMs = Date.now() - started;
  const deferred = await app.evaluate(async (_electron, root) => {
    const manager = globalThis.__bannerRequire(root + '/dist-electron/ai/hermes/runtimeManager.js').hermesRuntimeManager;
    try { await manager.prepareForUpdate(); manager.cancelUpdatePreparation(); return ''; }
    catch (error) { return error.message; }
  }, root);
  assert.match(deferred, /BOT 仍有运行中或排队/, 'An update must defer while a native BOT is replying');
  await frame.locator('[data-oxlyc-native-chat]').getByText('本地验收完成', { exact: true }).waitFor({ timeout: 60000 });
  await strip.getByRole('button', { name: /banner-test.*已响应/ }).waitFor({ timeout: 4000 });
  console.log('Verified native working and completed banner states', { workingLatencyMs });
  fs.writeFileSync(path.join(output, 'after-completion.json'), JSON.stringify(await embedded.evaluate(() => ({ actions: window.__fixtureActions, dialogs: [...document.querySelectorAll('[role=dialog]')].map(el => el.outerHTML) })), null, 2));
  await strip.screenshot({ path: path.join(output, 'completed.png'), timeout: 5000 }).catch(() => {});
  // The same cached board snapshot must not freeze the native role at working.
  const status = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('banner-a'));
  assert.equal(status.agents.find(a => a.assignee === 'banner-test').status, 'idle');
  const unrelated = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('banner-b'));
  assert(!unrelated.agents.some(a => a.assignee === 'banner-test'), 'other projects do not inherit completed BOT chat');
  await composer.click(); await composer.fill('请再回复一次：本地验收完成');
  assert.equal(await frame.getByRole('dialog').count(), 0, 'Typing a prompt must not open the model picker');
  assert.equal(await composer.innerText(), '请再回复一次：本地验收完成');
  await composer.press('Enter');
  const stop = strip.getByRole('button', { name: 'banner-test · 停止任务', exact: true }); await stop.waitFor({ timeout: 4000 });
  await stop.click();
  await page.waitForFunction(async () => {
    const result = await window.oxlycDesktop.kanban.agentStatus('banner-a');
    return result.agents.find(a => a.assignee === 'banner-test')?.outcome === 'stopped';
  }, undefined, { timeout: 8000 });
  assert.deepEqual(errors, []);
  const listing = await page.evaluate(() => window.oxlycDesktop.bots.desktop('banner-a', {
    kind: 'rpc', profile: 'banner-test', method: 'session.list', params: { profile: 'banner-test', include_hidden: true, limit: 100 },
  }));
  const sessionId = listing.sessions.find(row => row.title === 'Bot Chat')?.id;
  assert(sessionId, 'The native canonical chat is persisted');
  const historyRequest = { kind: 'api', profile, request: { path: `/api/sessions/${encodeURIComponent(sessionId)}/messages?profile=${profile}` } };
  const historyBefore = await page.evaluate(request => window.oxlycDesktop.bots.desktop('banner-a', request), historyRequest);
  assert(JSON.stringify(historyBefore).includes('本地验收完成'));
  await assert.rejects(page.evaluate(request => window.oxlycDesktop.bots.desktop('banner-b', request), historyRequest));
  await app.evaluate(async (_electron, root) => {
    const manager = globalThis.__bannerRequire(root + '/dist-electron/ai/hermes/runtimeManager.js').hermesRuntimeManager;
    await manager.prepareForUpdate();
    await manager.pauseForUpdate();
    await manager.restart();
  }, root);
  const historyAfter = await page.evaluate(request => window.oxlycDesktop.bots.desktop('banner-a', request), historyRequest);
  assert(Array.isArray(historyBefore.messages) && historyBefore.messages.length > 0);
  assert.deepEqual(historyAfter.messages, historyBefore.messages, 'Native messages survive an official pause and runtime restart');
  const resumed = await page.evaluate(sessionId => window.oxlycDesktop.bots.desktop('banner-a', {
    kind: 'rpc', profile: 'banner-test', method: 'session.resume', params: { profile: 'banner-test', session_id: sessionId },
  }), sessionId);
  assert(resumed.session_id && JSON.stringify(resumed).includes('本地验收完成'), 'The same stored chat resumes after restart');
  assert.equal(calls, 2, 'Restart and history access do not send a model request');
  assert.equal((await groupRpc('banner-a', 'groups.state', { room_id: roomId })).room?.room_id, roomId, 'Official room survives restart');
  assert.deepEqual(await app.evaluate(() => globalThis.__unsupportedBotRpc), [], 'No caught IPC rejection may hide an unsupported BOT method');
  await app.evaluate(async (_electron, { root, source }) => {
    await globalThis.__bannerRequire(root + '/dist-electron/ai/hermes/runtimeManager.js').hermesRuntimeManager.verifyUpdateCandidate(source);
  }, { root, source: env.OXLYC_HERMES_SOURCE_DIR });
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, realElectron: true, realHermes: true,
    localCompletion: true, paidApi: false, gatewayGroupsRefresh: true, nativeConfigRead: true, nativeGroupIsolation: true, candidatePreflight: true, unsupportedBotRpc: [], layoutAndRefresh: true, draftAndAttachmentPreserved: true, homepagePreservesDraftAndAttachment: true, workingLatencyMs, completionRefresh: true, projectIsolation: true, nativeStop: true, updateDefersBusyBot: true, restartPreservesHistory: true, foreignHistoryDenied: true, calls, temp }, null, 2));
  console.log('PASS BOT banner: real native start/completion, cache refresh, project isolation and native stop.', { workingLatencyMs, calls });
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), calls, temp }, null, 2));
  if (page) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {});
  const debugFrame = page?.frames().find(frame => frame.url().includes('embed=bots'));
  if (debugFrame) fs.writeFileSync(path.join(output, 'ui-failure.json'), JSON.stringify(await debugFrame.evaluate(() => ({ actions: window.__fixtureActions, dialogs: [...document.querySelectorAll('[role=dialog]')].map(el => el.outerHTML), body: document.body.innerText })), null, 2));
  throw error;
} finally { await app?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
