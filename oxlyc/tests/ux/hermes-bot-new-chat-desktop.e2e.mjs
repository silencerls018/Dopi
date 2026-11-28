// Production Electron/IPC + real Hermes gateway, memory tool, search and SQLite.
// The local model is deterministic; all projects/homes/settings are isolated.
import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs';

const require = createRequire(import.meta.url), root = process.cwd();
const output = path.resolve(`.artifacts/bot-new-chat-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const runtime = selectedRuntime(path.dirname(root));
const profile = 'recall-check';
const historyToken = `HISTORY_${Date.now()}_ALPHA`, memoryToken = `MEMORY_${Date.now()}_ALPHA`;
const calls = [], checks = [];
function recallResults(value) {
  if (typeof value === 'string') { try { return recallResults(JSON.parse(value)); } catch { return []; } }
  if (!value || typeof value !== 'object') return [];
  if (value.query === historyToken && Array.isArray(value.results)) return [value];
  return Object.values(value).flatMap(recallResults);
}
const server = http.createServer(async (req, res) => {
  try {
  let raw = ''; for await (const chunk of req) raw += chunk;
  if (req.url.endsWith('/models')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'native-recall-fixture' }] })); return; }
  if (!req.url.endsWith('/chat/completions')) { res.writeHead(404); res.end('{}'); return; }
  const body = JSON.parse(raw), lastUser = body.messages.findLastIndex(row => row.role === 'user');
  const input = JSON.stringify(body.messages[lastUser]?.content || '');
  const toolResults = body.messages.slice(lastUser).filter(row => row.role === 'tool');
  const names = (body.tools || []).map(row => row.function?.name);
  let message = { role: 'assistant', content: 'NATIVE_HELLO' };
  let tool;
  if (!names.length) {
    // Native auxiliary title generation has no tools, even when it quotes a
    // user message containing our turn markers.
    message.content = input.includes('NATIVE_SEARCH') ? 'NATIVE_SEARCH 验收聊天' : '记忆验收';
  } else if (input.includes('NATIVE_SAVE')) {
    if (!toolResults.length) tool = { name: 'memory', arguments: JSON.stringify({ action: 'add', target: 'memory', content: `审计长期偏好 ${memoryToken}` }) };
    else message.content = 'NATIVE_MEMORY_SAVED';
  } else if (input.includes('NATIVE_SEARCH')) {
    const results = toolResults.flatMap(row => recallResults(row.content));
    if (results.length) message.content = results.some(row => row.results.length) ? 'NATIVE_HISTORY_FOUND' : 'NATIVE_HISTORY_ABSENT';
    else if (names.includes('session_search')) tool = { name: 'session_search', arguments: JSON.stringify({ query: historyToken, detail: 'full' }) };
    else if (!toolResults.length) tool = { name: 'tool_describe', arguments: JSON.stringify({ names: ['session_search'] }) };
    else tool = { name: 'tool_call', arguments: JSON.stringify({ calls: [{ name: 'session_search', arguments: { query: historyToken, detail: 'full' } }] }) };
  }
  if (tool) {
    assert(names.includes(tool.name), `Missing native ${tool.name}`);
    message = { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `native-${calls.length}`, type: 'function', function: tool }] };
  }
  calls.push({ input, messages: body.messages, names });
  fs.writeFileSync(path.join(output, 'model-calls.json'), JSON.stringify(calls, null, 2));
  const common = { id: `fixture-${calls.length}`, model: body.model, created: Math.floor(Date.now() / 1000) };
  if (body.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.write(`data: ${JSON.stringify({ ...common, object: 'chat.completion.chunk', choices: [{ index: 0, delta: message, finish_reason: null }] })}\n\n`);
    res.end(`data: ${JSON.stringify({ ...common, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: tool ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  } else {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ...common, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
  }
  } catch (error) { res.writeHead(500); res.end(JSON.stringify({ error: String(error) })); fs.writeFileSync(path.join(output, 'model-error.txt'), String(error)); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const entry = path.join(output, 'main.cjs');
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_e,w)=>w.hide());require(${JSON.stringify(path.join(root, 'dist-electron/entry.js'))});`);
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'settings'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), OXLYC_CAPABILITY_DIR: path.join(output, 'capability'),
  HERMES_HOME: path.join(output, 'home'), HERMES_GATEWAY_LOCK_DIR: path.join(output, 'locks'),
  OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot, OXLYC_HERMES_PROFILE: 'oxlyc',
  NO_PROXY: 'localhost,127.0.0.1,::1', HERMES_DISABLE_LAZY_INSTALLS: '1' };
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL;
const app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 });
let page;
const snapshot = async (project, stored) => {
  const db = path.join(project.rootPath, '.oxlyc/hermes-bots-native/profiles', profile, 'state.db');
  const code = 'import sys,json,sqlite3,pathlib;db=sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri()+"?mode=ro",uri=True);db.row_factory=sqlite3.Row;print(json.dumps([dict(r) for r in db.execute("select * from messages where session_id=? order by id",(sys.argv[2],))],default=lambda v:v.hex()));db.close()';
  const { stdout } = await promisify(execFile)(runtime.python, ['-X', 'utf8', '-c', code, db, stored], { windowsHide: true });
  return JSON.parse(stdout);
};
try {
  page = await app.firstWindow(); page.setDefaultTimeout(30000);
  await page.waitForLoadState('domcontentloaded');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const projects = await app.evaluate(({ app, ipcMain }, { output, profile, port }) => {
    const require = process.mainModule.require.bind(process.mainModule), path = require('node:path'), fs = require('node:fs');
    const get = file => require(path.join(app.getAppPath(), 'dist-electron', file));
    const repository = get('projects/repository.js');
    const projects = ['A', 'B'].map(name => {
      const project = repository.createProject({ name: `原生新聊天验收 ${name}`, rootPath: path.join(output, name) });
      project.rootPath = repository.projectDirById(project.id);
      const home = path.join(project.rootPath, '.oxlyc/hermes-bots-native/profiles', profile);
      fs.mkdirSync(home, { recursive: true });
      fs.writeFileSync(path.join(home, 'config.yaml'), `_config_version: 51\nmodel:\n  default: native-recall-fixture\n  provider: custom\n  base_url: http://127.0.0.1:${port}/v1\n  api_key: isolated-fixture\n  context_length: 128000\nplatform_toolsets:\n  cli: [file]\nonboarding:\n  run: false\nsessions:\n  auto_prune: false\nmemory:\n  memory_enabled: false\n  user_profile_enabled: false\nmcp_servers: {}\n`);
      fs.writeFileSync(path.join(home, 'profile.yaml'), 'display_name: 记忆验收机器人\n');
      fs.writeFileSync(path.join(home, 'SOUL.md'), 'Isolated native recall acceptance. Use only native memory and session_search when requested.');
      fs.writeFileSync(path.join(project.rootPath, '.oxlyc/hermes-bots.json'), JSON.stringify({ 'selected-roster-bot-v1': `local::${profile}`, 'group-chats': {} }));
      return project;
    });
    const original = ipcMain._invokeHandlers.get('oxlyc:bots:desktop');
    global.__newChatAudit = { calls: [], failCreate: false };
    ipcMain.removeHandler('oxlyc:bots:desktop');
    ipcMain.handle('oxlyc:bots:desktop', async (event, request) => {
      if (request.kind === 'rpc') {
        global.__newChatAudit.calls.push({ profile: request.profile, method: request.method, params: request.params });
        if (request.method === 'session.create' && global.__newChatAudit.failCreate) {
          global.__newChatAudit.failCreate = false; throw new Error('隔离验收：新聊天暂时无法创建');
        }
      }
      return original(event, request);
    });
    return projects;
  }, { output, profile, port: server.address().port });
  const visit = async project => {
    const url = new URL(page.url()); url.searchParams.set('step', 'create'); url.hash = `/studio?projectId=${encodeURIComponent(project.id)}`;
    await page.goto(url.href);
    await page.reload();
    const toggle = page.getByRole('button', { name: 'BOT 模式', exact: true }); await toggle.waitFor();
    if (!await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count()) await toggle.click();
    const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
    const frameBounds = await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').boundingBox();
    // The BOT mode button lives in the auto-hide rail. Move focus into blank
    // chat space as well as moving the pointer so its normal blur can close it.
    await page.mouse.click(frameBounds.x + frameBounds.width - 80, frameBounds.y + frameBounds.height / 2);
    await page.locator('aside[aria-label="项目资源管理器"][data-hover-expanded="true"]').waitFor({ state: 'hidden' });
    await frame.getByText('记忆验收机器人', { exact: true }).first().waitFor({ timeout: 90000 });
    await frame.getByText('记忆验收机器人', { exact: true }).first().click();
    await frame.locator('[data-oxlyc-native-chat] textarea').first().waitFor({ timeout: 90000 });
    return frame;
  };
  let frame = await visit(projects[0]);
  const chat = () => frame.locator('[data-oxlyc-native-chat]');
  const send = async (text, reply) => {
    const input = chat().locator('textarea').first(); await input.fill(text); await chat().locator('button[type="submit"]').click();
    await chat().getByText(reply, { exact: true }).last().waitFor({ timeout: 90000 });
  };
  const newChat = async (expectCreated = true) => {
    const previousCount = await frame.locator('[data-oxlyc-chat-tabs]').getByRole('tab').count();
    await frame.getByText('记忆验收机器人', { exact: true }).first().click({ button: 'right' });
    await frame.getByRole('menuitem', { name: '与此机器人开始新聊天', exact: true }).click();
    if (expectCreated) await frame.locator('[data-oxlyc-chat-tabs]').getByRole('tab').nth(previousCount).waitFor();
  };
  const resumeSide = async () => {
    await frame.getByRole('button', { name: '聊天记录', exact: true }).first().click();
    const option = frame.getByRole('option').filter({ hasText: 'NATIVE_SEARCH' }).first();
    await option.waitFor();
    // Native keyboard-first pickers intentionally ignore a parked pointer.
    // Move it as a person would before clicking; do not force the interaction.
    const bounds = await option.boundingBox();
    await page.mouse.move(1, 1); await page.mouse.move(bounds.x + 12, bounds.y + 12);
    await option.click();
    await chat().getByText('NATIVE_HISTORY_FOUND', { exact: true }).waitFor();
  };
  const active = () => app.evaluate(() => global.__newChatAudit.calls.filter(call => call.method === 'prompt.submit').at(-1));
  await send(`NATIVE_SAVE 旧聊天专用事实 ${historyToken}`, 'NATIVE_MEMORY_SAVED');
  const old = await active();
  console.log('PASS UI submit and native memory tool');
  const rowsBefore = await snapshot(projects[0], old.params.session_id);
  const memory = path.join(projects[0].rootPath, '.oxlyc/hermes-bots-native/profiles', profile, 'memories/MEMORY.md');
  assert(fs.readFileSync(memory, 'utf8').includes(memoryToken));
  checks.push('native memory tool writes project A profile MEMORY.md');
  await newChat();
  await chat().getByText('NATIVE_MEMORY_SAVED', { exact: true }).waitFor({ state: 'hidden' });
  await send('NATIVE_SEARCH 请检索此前聊天中的验收事实', 'NATIVE_HISTORY_FOUND');
  const side = await active(); assert.notEqual(side.params.session_id, old.params.session_id);
  const searchCall = calls.find(call => call.input.includes('NATIVE_SEARCH'));
  assert(searchCall.messages.filter(row => row.role === 'system').some(row => JSON.stringify(row.content).includes(memoryToken)));
  assert(!searchCall.messages.some(row => row.role === 'user' && JSON.stringify(row.content).includes(historyToken)));
  assert.deepEqual(await snapshot(projects[0], old.params.session_id), rowsBefore);
  checks.push('fresh native session loads saved memory, starts without old transcript, and session_search retrieves it');
  const tabs = () => frame.locator('[data-oxlyc-chat-tabs]').getByRole('tab');
  assert.equal(await tabs().count(), 2);
  await chat().locator('textarea').first().fill('切换标签保留的草稿');
  await tabs().first().click();
  await chat().getByText('NATIVE_MEMORY_SAVED', { exact: true }).waitFor();
  await tabs().nth(1).click();
  await chat().getByText('NATIVE_HISTORY_FOUND', { exact: true }).waitFor();
  assert.equal(await chat().locator('textarea').first().inputValue(), '切换标签保留的草稿');
  await chat().locator('textarea').first().fill('');
  checks.push('native tab strip switches both ways and preserves per-session composer drafts');
  const sideTab = frame.locator('[data-oxlyc-chat-tabs] [data-slot="pane-tab"]').nth(1);
  await sideTab.hover(); await sideTab.getByRole('button', { name: '关闭', exact: true }).click();
  assert.equal(await tabs().count(), 1);
  await chat().getByText('NATIVE_MEMORY_SAVED', { exact: true }).waitFor();
  await frame.getByText('记忆验收机器人', { exact: true }).first().click();
  await chat().getByText('NATIVE_MEMORY_SAVED', { exact: true }).waitFor();
  assert.equal(await chat().getByText('NATIVE_HISTORY_FOUND', { exact: true }).count(), 0);
  await resumeSide();
  await page.screenshot({ path: path.join(output, 'verified-tabs.png'), fullPage: true });
  checks.push('closing a tab preserves its session; bot row opens canonical history and official picker restores the closed side chat');
  await chat().locator('textarea').first().fill('未发送草稿保留');
  await app.evaluate(() => { global.__newChatAudit.failCreate = true; });
  await newChat(false);
  await frame.getByText('新聊天创建失败，原聊天已保留', { exact: true }).waitFor();
  assert.equal(await chat().locator('textarea').first().inputValue(), '未发送草稿保留');
  await chat().getByText('NATIVE_HISTORY_FOUND', { exact: true }).waitFor();
  checks.push('creation failure retains the current transcript and unsent draft');
  frame = await visit(projects[0]);
  await resumeSide();
  checks.push('side conversation survives iframe/application navigation and resumes from native storage');
  frame = await visit(projects[1]);
  assert.equal(await tabs().count(), 1);
  await newChat();
  await send('NATIVE_SEARCH 请检索此前聊天中的验收事实', 'NATIVE_HISTORY_ABSENT');
  const projectBCalls = calls.filter(call => call.input.includes('NATIVE_SEARCH')).slice(-2);
  assert(projectBCalls.every(call => !JSON.stringify(call.messages).includes(memoryToken)));
  const resultMessages = projectBCalls.flatMap(call => call.messages.filter(row => row.role === 'tool').flatMap(row => recallResults(row.content)));
  assert(resultMessages.length && resultMessages.every(row => row.results.length === 0));
  checks.push('same bot in project B cannot recall project A memory or history');
  await frame.getByRole('button', { name: '聊天记录', exact: true }).first().click();
  const projectBHistory = frame.getByRole('option'); await projectBHistory.first().waitFor();
  const listedIds = await projectBHistory.evaluateAll(options => options.map(option => option.getAttribute('data-value')).join('\n'));
  assert(!listedIds.includes(old.params.session_id) && !listedIds.includes(side.params.session_id));
  await frame.getByRole('combobox').press('Escape');
  checks.push('native history picker lists no project A session in project B');
  assert.deepEqual(await snapshot(projects[0], old.params.session_id), rowsBefore);
  assert(!errors.length, errors.join('\n'));
  await page.screenshot({ path: path.join(output, 'verified-desktop.png'), fullPage: true });
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, checks, localModelCalls: calls.length, liveProviderCalls: 0, projects, version: runtime.target.version }, null, 2));
  console.log('PASS', JSON.stringify({ checks, localModelCalls: calls.length, output }));
} catch (error) {
  fs.writeFileSync(path.join(output, 'ipc.json'), JSON.stringify(await app.evaluate(() => global.__newChatAudit), null, 2));
  if (page) {
    await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
    fs.writeFileSync(path.join(output, 'failure.txt'), String(error) + '\n' + await page.locator('body').innerText().catch(() => ''));
    const frame = page.frames().find(frame => frame.url().includes('embed=bots'));
    if (frame) fs.writeFileSync(path.join(output, 'frame.txt'), await frame.locator('body').innerText());
  }
  throw error;
} finally {
  await app.evaluate(({ app }) => { const require = process.mainModule.require.bind(process.mainModule); return require(require('node:path').join(app.getAppPath(), 'dist-electron/ai/hermes/runtimeManager.js')).hermesRuntimeManager.suspendForUpdate(); }).catch(() => {});
  await app.close(); await new Promise(resolve => server.close(resolve));
  console.log('Evidence:', output);
}
