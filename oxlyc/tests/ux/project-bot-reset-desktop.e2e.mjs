// Production Electron IPC and real Hermes; completion responses come only from
// an isolated loopback fixture. No existing profile, project or paid API use.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-model-desktop-'));
const output = path.join(root, '.artifacts/project-bot-reset-desktop');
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
  OXLYC_HERMES_SOURCE_DIR: path.resolve(root, '../.runtime/hermes-agent-sources', JSON.parse(fs.readFileSync(path.resolve(root, '../.runtime/hermes-venv/.oxlyc-hermes-runtime-update.json'), 'utf8')).sha),
};
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV;
let app, page;
async function waitForRead(read, timeout = 90_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await read();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for persisted background-reset state');
}
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  page.setDefaultTimeout(30000);
  page.on('framenavigated', f => { if (f === page.mainFrame()) console.log('MAIN NAV', f.url()); });
  await page.evaluate(async base => {
    const node = id => ({id, kind:'text', title:'画布保留', position:{x:0,y:0},size:{width:320,height:230},categoryId:'shots',renderKind:'shot-frame',shotIndex:1,prompt:'',status:'idle',contentJson:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'.oxlyc/hermes-bots-native/profiles/model-selector-test/sessions/canvas-output.txt'}]}]},results:[{id:'keep-svg',url:'oxlyc-local://asset/model-selector/assets/keep.svg'}]});
    const canvas = id => ({nodes:[node(id)],edges:[],groups:[],selectedNodeIds:[]});
    await window.oxlycDesktop.projects.create({ id:'model-selector',name:'模型选择隔离验收',payload:{generationCanvas:canvas('keep'),generationCanvases:[{id:'scene-a',name:'1-1',createdAt:1,updatedAt:1,snapshot:canvas('keep')},{id:'scene-b',name:'1-2',createdAt:1,updatedAt:1,snapshot:canvas('hidden-keep')}],activeGenerationCanvasId:'scene-a'} });
    const area = { activeId:'old', threads:[{id:'old',title:'历史对话',createdAt:1,updatedAt:1,messages:[{id:'old-msg',role:'user',content:'旧生成器对话'}]}] };
    await window.oxlycDesktop.conversations.write('model-selector', {roles:{director:{creation:area,generation:area}}});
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
  await app.evaluate((_electron, { root, profile, home }) => {
    const fs = globalThis.__modelSelectorRequire('node:fs'), path = globalThis.__modelSelectorRequire('node:path');
    const { projectDirById } = globalThis.__modelSelectorRequire(root + '/dist-electron/projects/repository.js');
    const target = path.join(projectDirById('model-selector'), '.oxlyc/hermes-bots-native/profiles', profile);
    fs.mkdirSync(target, { recursive: true }); fs.cpSync(home, target, { recursive: true });
  }, { root, profile, home });
  await request({ kind: 'storage', key: 'selected-roster-bot-v1', value: 'local::' + profile });

  const roots = await app.evaluate((_electron, { root }) => {
    const repo = globalThis.__modelSelectorRequire(root + '/dist-electron/projects/repository.js');
    repo.createProject({ id: 'reset-other', name: '隔离项目 B', payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } });
    return { a: repo.projectDirById('model-selector'), b: repo.projectDirById('reset-other') };
  }, { root });
  const prefix = '.oxlyc/hermes-bots-native/profiles/' + profile;
  for (const [id, directory] of Object.entries(roots)) {
    const target = path.join(directory, prefix);
    fs.mkdirSync(target, { recursive: true });
    if (id === 'b') fs.cpSync(home, target, { recursive: true });
    const seed = spawnSync(env.OXLYC_HERMES_PYTHON, ['-X', 'utf8', '-c',
      "from hermes_state import SessionDB\nfrom pathlib import Path\nimport sys\ndb=SessionDB(db_path=Path(sys.argv[1]));db.create_session('old-'+sys.argv[3], source='desktop', cwd=sys.argv[2]);db.set_session_title('old-'+sys.argv[3], 'Bot Chat');db.append_message('old-'+sys.argv[3],'user','OLD HISTORY '+sys.argv[3]);db.append_message('old-'+sys.argv[3],'assistant','OLD RESPONSE '+sys.argv[3]);db.close()",
      path.join(target, 'state.db'), directory, id], { env: { ...env, PYTHONPATH: env.OXLYC_HERMES_SOURCE_DIR }, windowsHide: true, encoding: 'utf8' });
    assert.equal(seed.status, 0, seed.stderr);
    fs.mkdirSync(path.join(target, 'memories'), { recursive: true });
    fs.writeFileSync(path.join(target, 'memories/MEMORY.md'), 'old learned project memory ' + id);
  }
  const media = path.join(roots.a, 'assets/keep.svg');
  fs.mkdirSync(path.dirname(media), { recursive: true });
  fs.writeFileSync(media, '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>');
  const reference = path.join(roots.a, prefix, 'sessions/canvas-output.txt');
  fs.mkdirSync(path.dirname(reference), { recursive: true }); fs.writeFileSync(reference, 'canvas referenced text');
  const slowHistory = path.join(roots.a, prefix, 'logs/background-check.log');
  fs.mkdirSync(path.dirname(slowHistory), { recursive: true }); fs.writeFileSync(slowHistory, 'old task log');
  await page.reload();
  const botButton = page.getByRole('button', { name: 'BOT 模式', exact: true });
  await botButton.focus(); await botButton.press('Enter');
  let frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  await page.mouse.move(1100, 650);
  let chat = frame.locator('[data-oxlyc-native-chat]');
  await chat.waitFor({ timeout: 90000 });
  await chat.getByText('OLD HISTORY a', {exact:true}).waitFor();
  const composer = chat.locator('[contenteditable="true"]').first();
  await composer.fill('RESET DRAFT');
  const attachment = path.join(temp, 'draft-attachment.png');
  fs.writeFileSync(attachment, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', 'base64'));
  await chat.locator('input[type=file]').first().setInputFiles(attachment);
  const config = fs.readFileSync(path.join(roots.a, prefix, 'config.yaml'));
  const foreign = fs.readFileSync(path.join(roots.b, prefix, 'state.db'));
  console.log('STAGE cancel and reset');
  const before = await page.evaluate(() => window.oxlycDesktop.projects.readAsync('model-selector'));
  assert.ok(JSON.stringify(await page.evaluate(() => window.oxlycDesktop.conversations.read('model-selector'))).includes('旧生成器对话'));
  await app.evaluate((_electron, {root}) => {
    const work = globalThis.__modelSelectorRequire(root + '/dist-electron/bots/desktopBotWorkState.js');
    work.trackDesktopBotSession('model-selector','film-director','completed-before-reset',true);
    work.observeDesktopBotEvent('film-director',{type:'message.complete',session_id:'completed-before-reset'});
  }, {root});
  await page.getByRole('button', {name:'清空任务',exact:true}).click();
  await page.locator('[data-confirm-dialog-cancel]').click();
  assert.equal(await composer.innerText(), 'RESET DRAFT');
  await chat.getByText('OLD HISTORY a', {exact:true}).waitFor();
  // Hold a real asynchronous history copy so the UI acceptance can operate the
  // canvas while cleanup is actually in progress, without timing assumptions.
  await app.evaluate((_electron, { slowHistory }) => {
    const fs = globalThis.__modelSelectorRequire('node:fs');
    const original = fs.promises.copyFile.bind(fs.promises);
    fs.promises.copyFile = async (...args) => {
      if (String(args[0]) === slowHistory) {
        globalThis.__backupEntered = true;
        await new Promise(resolve => { globalThis.__releaseBackup = resolve; });
      }
      return original(...args);
    };
  }, { slowHistory });
  await page.getByRole('button', {name:'清空任务',exact:true}).click();
  await page.locator('[data-confirm-dialog-confirm]').click();
  for (let attempt = 0; attempt < 900; attempt++) {
    if (await app.evaluate(() => Boolean(globalThis.__backupEntered))) break;
    if (attempt === 899) throw new Error('Background backup did not start');
    await page.waitForTimeout(100);
  }
  assert.equal(await page.locator('.workbench-shell__body').getAttribute('aria-busy'), 'false');
  assert.equal(await page.getByRole('button', {name:'清空任务',exact:true}).getAttribute('aria-busy'), 'true');
  await page.getByRole('button', {name:'画布',exact:true}).click();
  const node = page.locator('[data-node-id="keep"]');
  await node.waitFor();
  await node.locator('[data-canvas-node-title] span[title]').click();
  await node.locator('[data-canvas-node-title] input').fill('清理期间编辑并保留');
  await node.locator('[data-canvas-node-title] input').press('Enter');
  const editedDuringReset = await waitForRead(() => page.evaluate(async () => {
    const record = await window.oxlycDesktop.projects.readAsync('model-selector');
    return record.payload.generationCanvas.nodes[0].title === '清理期间编辑并保留' ? record : false;
  }));
  assert.equal(editedDuringReset.payload.generationCanvas.nodes[0].title, '清理期间编辑并保留');
  assert.equal(await page.getByRole('button', {name:'清空任务',exact:true}).getAttribute('aria-busy'), 'true');
  await app.evaluate(() => globalThis.__releaseBackup());
  await waitForRead(() => page.evaluate(async () => {
    const result = await window.oxlycDesktop.conversations.read('model-selector');
    return result.resetAt > 0 && !JSON.stringify(result.conversations).includes('旧生成器对话');
  }));
  await page.waitForFunction(() => document.querySelector('button[aria-label="清空任务"]')?.getAttribute('aria-busy') === 'false', null, {timeout:90000});
  await botButton.focus(); await botButton.press('Enter');
  frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  await frame.locator('body').getByText('模型选择验收', {exact:true}).first().click();
  chat = frame.locator('[data-oxlyc-native-chat]');
  await chat.waitFor({timeout:90000});
  assert.equal(await chat.getByText('OLD HISTORY a', {exact:true}).count(), 0);
  assert.equal(await chat.locator('[contenteditable="true"]').first().innerText(), '');
  assert.equal(await chat.getByText('draft-attachment.png', {exact:false}).count(), 0);
  const after = await page.evaluate(() => window.oxlycDesktop.projects.readAsync('model-selector'));
  assert.equal(before.payload.generationCanvas.nodes.length,1);
  assert.deepEqual(after.payload.generationCanvas, editedDuringReset.payload.generationCanvas);
  const snapshots = value => value.payload.generationCanvases.map(({updatedAt,...entry}) => entry);
  assert.deepEqual(snapshots(after), snapshots(editedDuringReset));
  assert.deepEqual(snapshots(after).find(item => item.id === 'scene-b'), snapshots(before).find(item => item.id === 'scene-b'));
  assert.equal(fs.readFileSync(reference,'utf8'), 'canvas referenced text');
  assert.ok(fs.existsSync(media));
  assert.deepEqual(fs.readFileSync(path.join(roots.a,prefix,'config.yaml')),config);
  assert.deepEqual(fs.readFileSync(path.join(roots.b,prefix,'state.db')),foreign);
  assert.equal(fs.readFileSync(path.join(roots.b,prefix,'memories/MEMORY.md'),'utf8'),'old learned project memory b');
  assert.equal(fs.readFileSync(path.join(roots.a,prefix,'memories/MEMORY.md'),'utf8'),'old learned project memory a');
  const status = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('model-selector'));
  for (const role of ['film-director','gaffer','production-designer']) {
    const entry = status.agents.find(item => item.assignee === role);
    assert.ok(entry, role); assert.equal(entry.status,'idle',role); assert.equal(entry.outcome ?? 'none','none',role);
  }
  const stale = await page.evaluate(() => window.oxlycDesktop.conversations.write('model-selector', { roles: {} }));
  assert.equal(stale.ok,false);
  await assert.rejects(request({kind:'storage',key:'group-chats',value:{old:'stale'}}), /记录已清空/);
  await page.reload();
  if (!(await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count())) { await botButton.focus(); await botButton.press('Enter'); }
  // Reopening the role after reload must remain empty.
  await frame.locator('body').getByText('模型选择验收', {exact:true}).first().click();
  await chat.waitFor({timeout:90000});
  assert.equal(await chat.getByText('OLD HISTORY a',{exact:true}).count(),0);
  const modelCalls = calls.filter(call => call.url.endsWith('/chat/completions')).length;
  assert.equal(modelCalls,0);
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed:true,realElectron:true,realHermes:true,modelCalls,isolated:true,temp,checks:['cancel preserves draft and chats','native transcript cleared and role memory preserved','draft and attachments cleared','canvas editable and saves during background cleanup','all canvases and referenced files preserved','other project DB and memory unchanged','model configuration unchanged','old writes rejected','reload remains blank','director acting and art roles idle']},null,2));
  console.log('PASS project BOT reset: real Electron and Hermes, all canvases retained, foreign project unchanged, zero model calls.');
} catch (error) {
  console.log('PAGE:', (await page?.locator('body').innerText().catch(()=>''))?.slice(-3000));
  const botFrame = page?.frames().find(frame => frame.url().includes('embed=bots'));
  if (botFrame) console.log('BOT UI:', (await botFrame.locator('body').innerText()).slice(0, 2500));
  throw error;
} finally { await app?.close(); await new Promise(resolve => server.close(resolve)); }
