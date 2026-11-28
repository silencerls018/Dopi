// Production Electron IPC + real Hermes, isolated projects/profile and a local
// completion endpoint. No existing conversation or paid provider is involved.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-project-preview-'));
const output = path.join(root, '.artifacts/bot-project-preview-20261009');
fs.mkdirSync(output, { recursive: true });
const profile = 'preview-test';
const home = path.join(temp, 'hermes/profiles', profile);
const calls = [];
const timings = {};
const server = http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const json = body ? JSON.parse(body) : {};
  if (req.url === '/v1/models') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'preview-model', object: 'model' }] }));
    return;
  }
  if (req.url !== '/v1/chat/completions') { res.statusCode = 404; res.end('{}'); return; }
  const text = JSON.stringify(json.messages || []);
  const reply = text.includes('Preview A latest user') ? 'Project A latest reply'
    : text.includes('Preview B user') ? 'Project B latest reply' : 'Foreign visible reply';
  calls.push({ model: json.model, reply });
  // Give the UI time to observe the persisted user preview before the reply.
  await new Promise(resolve => setTimeout(resolve, 1800));
  res.setHeader('Content-Type', json.stream ? 'text/event-stream' : 'application/json');
  if (json.stream) {
    res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: { role: 'assistant', content: reply }, finish_reason: null }] })}\n\n`);
    res.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  } else res.end(JSON.stringify({ id: 'fixture', object: 'chat.completion', model: json.model,
    choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(path.join(home, 'SOUL.md'), 'Reply once to the acceptance prompt. Do not call any tools.');
fs.writeFileSync(path.join(home, 'profile.yaml'), stringify({ name: profile, description: 'Isolated project preview acceptance', ui_meta: { 'hermes-bots': { title: '摘要验收BOT' } } }));
fs.writeFileSync(path.join(home, '.env'), 'PREVIEW_FIXTURE_KEY=local-fixture\n');
fs.writeFileSync(path.join(home, 'config.yaml'), stringify({ model: { default: 'preview-model', provider: 'custom:preview-fixture', base_url: `${base}/v1` },
  providers: { 'preview-fixture': { base_url: `${base}/v1`, key_env: 'PREVIEW_FIXTURE_KEY', transport: 'chat_completions' } },
  platform_toolsets: { api_server: [] }, agent: { max_turns: 2 }, ui_meta: { 'hermes-bots': { title: '摘要验收BOT' } } }));
const entry = path.join(temp, 'main.cjs');
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "globalThis.__previewRequire=require;const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};return listener(...args);});",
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
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 });
  app.process().stderr.on('data', chunk => { const text = String(chunk); if (/Error|failed|crash/i.test(text)) console.error('ELECTRON', text.slice(-1600)); });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 30000 });
  await page.evaluate(async () => {
    for (const id of ['preview-a', 'preview-b', 'preview-empty']) {
      await window.oxlycDesktop.projects.create({ id, name: id, payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } });
      await window.oxlycDesktop.bots.desktop(id, { kind: 'storage', key: 'selected-roster-bot-v1', value: 'local::preview-test' });
    }
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN');
    window.__previewEvents = [];
    window.oxlycDesktop.bots.onDesktopEvent(value => window.__previewEvents.push(value));
  });
  const rpc = (projectId, method, params = {}) => page.evaluate(async ({ projectId, profile, method, params }) => {
    const result = await window.oxlycDesktop.bots.desktop(projectId, { kind: 'rpc', profile, method, params: { ...params, profile }, timeoutMs: 90000 });
    if (result?.__oxlycRpcError) throw new Error(result.__oxlycRpcError.message);
    return result;
  }, { projectId, profile, method, params });
  const waitComplete = sessionId => page.waitForFunction(sessionId => window.__previewEvents.some(value => value.event.session_id === sessionId && value.event.type === 'message.complete'), sessionId, { timeout: 60000 });
  const a = await rpc('preview-a', 'session.create', { title: 'Bot Chat', hidden: true, follow_profile_config: true });
  await rpc('preview-a', 'session.title', { session_id: a.session_id, title: 'Bot Chat' });
  const b = await rpc('preview-b', 'session.create', { title: 'Bot Chat', hidden: true, follow_profile_config: true });
  await rpc('preview-b', 'session.title', { session_id: b.session_id, title: 'Bot Chat' });
  await rpc('preview-b', 'prompt.submit', { session_id: b.session_id, text: 'Preview B user' });
  await waitComplete(b.session_id);
  const foreign = await rpc('preview-b', 'session.create', { title: 'Visible other project' });
  await rpc('preview-b', 'prompt.submit', { session_id: foreign.session_id, text: 'Visible foreign conversation' });
  await waitComplete(foreign.session_id);
  const roster = async projectId => {
    const start = Date.now();
    const result = await page.evaluate(({ projectId }) => window.oxlycDesktop.bots.desktop(projectId, { kind: 'rpc', profile: 'oxlyc', method: 'profiles.list', params: {} }), { projectId });
    timings[projectId] = Date.now() - start;
    return result.profiles.find(bot => bot.name === 'preview-test');
  };
  assert.equal((await roster('preview-a')).canonical_session.preview, '');
  assert.equal((await roster('preview-b')).canonical_session.preview, 'Project B latest reply');
  assert.equal((await roster('preview-empty')).canonical_session, null);
  const sockets = await app.evaluate((_electron, root) => [...globalThis.__previewRequire(root + '/dist-electron/ai/hermes/runtimeManager.js').hermesRuntimeManager.desktopSockets.keys()], root);
  assert.deepEqual(sockets.sort(), ['oxlyc', profile].sort(), 'roster reads do not start every bot backend');
  const switchProject = async projectId => {
    await page.evaluate(projectId => { location.hash = `/studio?projectId=${projectId}`; }, projectId);
    await page.getByRole('button', { name: 'BOT 模式', exact: true }).waitFor();
    if (!await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').isVisible()) {
      const button = page.getByRole('button', { name: 'BOT 模式', exact: true });
      await button.focus(); await button.press('Enter');
    }
    const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
    await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 90000 });
    await frame.locator('[data-roster-key="local::preview-test"]').waitFor();
    return frame;
  };
  let frame = await switchProject('preview-a');
  const row = frame.locator('[data-roster-key="local::preview-test"]');
  assert(!await row.innerText().then(text => text.includes('Project B') || text.includes('Foreign visible')));
  const composer = frame.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first();
  await composer.fill('Preview A latest user');
  const submitAt = Date.now();
  await composer.press('Enter');
  await row.getByText('Preview A latest user', { exact: true }).waitFor({ timeout: 1500 });
  timings.userPreviewMs = Date.now() - submitAt;
  await frame.locator('[data-oxlyc-native-chat]').getByText('Project A latest reply', { exact: true }).waitFor({ timeout: 60000 });
  const replyAt = Date.now();
  await row.getByText('Project A latest reply', { exact: true }).waitFor({ timeout: 2000 });
  timings.replyPreviewMs = Date.now() - replyAt;
  await page.screenshot({ path: path.join(output, 'project-a.png'), timeout: 10000, animations: 'disabled' });
  frame = await switchProject('preview-b');
  await frame.locator('[data-roster-key="local::preview-test"]').getByText('Project B latest reply', { exact: true }).waitFor();
  await frame.locator('[data-oxlyc-native-chat]').getByText('Project B latest reply', { exact: true }).waitFor();
  frame = await switchProject('preview-empty');
  assert(!await frame.locator('[data-roster-key="local::preview-test"]').innerText().then(text => /Project [AB]|Foreign visible/.test(text)));
  frame = await switchProject('preview-a');
  await frame.locator('[data-roster-key="local::preview-test"]').getByText('Project A latest reply', { exact: true }).waitFor();
  const histories = await Promise.all([rpc('preview-a', 'session.resume', { session_id: a.stored_session_id }), rpc('preview-b', 'session.resume', { session_id: b.stored_session_id })]);
  assert(histories[0].messages.some(message => message.text === 'Project A latest reply'));
  assert(!histories[0].messages.some(message => String(message.text).includes('Project B')));
  assert(histories[1].messages.some(message => message.text === 'Project B latest reply'));
  assert(!histories[1].messages.some(message => String(message.text).includes('Project A')));
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, realElectron: true, realHermes: true, localCompletion: true, paidApi: false,
    projectIsolation: true, emptyProject: true, liveUserAndReplyPreview: true, historyPreserved: true, sockets, timings, calls, temp }, null, 2));
  console.log('PASS real Electron/Hermes: project A/B/empty isolation, live user/reply preview, history preserved; local model only.', JSON.stringify(timings));
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), calls, timings, temp }, null, 2));
  if (page) {
    console.error('BODY', await page.locator('body').innerText().catch(() => 'unavailable'));
    const botFrame = page.frames().find(frame => frame.url().includes('embed=bots'));
    if (botFrame) console.error('BOT_BODY', await botFrame.locator('body').innerText().catch(() => 'unavailable'));
    await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {});
  }
  throw error;
} finally { await app?.close(); await new Promise(resolve => server.close(resolve)); }
