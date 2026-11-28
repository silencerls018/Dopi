// Production Electron, official iframe and project preparation/ownership guards.
// Only the native transport is a fixture; the separate authority test covers its DBs.
import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const output = path.resolve(`.artifacts/bot-startup-${Date.now()}`);
const settings = path.join(output, 'settings');
fs.mkdirSync(output, { recursive: true });
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings,
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), OXLYC_CAPABILITY_DIR: path.join(output, 'capability'),
  HERMES_HOME: path.join(output, 'home'), HERMES_GATEWAY_LOCK_DIR: path.join(output, 'locks') };
delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], cwd: process.cwd(), env, timeout: 90000 });
let page;
const evidence = { checks: [], modelCalls: 0 };
try {
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(window => window.hide()));
  await page.waitForLoadState('domcontentloaded');
  const projects = await app.evaluate(({ app, ipcMain }, { output }) => {
    const require = process.mainModule.require.bind(process.mainModule);
    const path = require('node:path'), fs = require('node:fs');
    const get = file => require(path.join(app.getAppPath(), 'dist-electron', file));
    const repository = get('projects/repository.js');
    const projects = ['A', 'B'].map(name => {
      const project = repository.createProject({ name: `Startup ${name}`, rootPath: path.join(output, name) });
      return { ...project, rootPath: repository.projectDirById(project.id) };
    });
    for (const project of projects) {
      fs.mkdirSync(path.join(project.rootPath, '.oxlyc'), { recursive: true });
      fs.writeFileSync(path.join(project.rootPath, '.oxlyc/hermes-bots.json'), JSON.stringify({
        'selected-roster-bot-v1': 'local::oxlyc', 'group-chats': {},
      }));
    }
    global.__startup = { requests: [], prepares: [], homeCalls: [], blocked: 0 };
    const home = get('bots/projectBotHome.js'), ensure = home.ensureProjectBotHome;
    const gate = new Promise(resolve => { global.__releaseStartup = resolve; });
    let released = false;
    home.ensureProjectBotHome = async scope => {
      if (!released) { global.__startup.blocked++; await gate; released = true; }
      const start = performance.now();
      const result = await ensure(scope);
      global.__startup.homeCalls.push({ project: scope.id, ms: performance.now() - start });
      return result;
    };
    const manager = get('ai/hermes/runtimeManager.js').hermesRuntimeManager;
    const sessionId = project => `startup-${project.id}`;
    manager.requestHomeDesktopApi = async (home, profile, request) => {
      const project = projects.find(project => request.path.includes(sessionId(project)));
      if (request.path.startsWith('/api/sessions/') && project) return { cwd: project.rootPath };
      return {};
    };
    manager.requestHomeDesktopRpc = async (home, profile, method, params) => {
      const project = projects.find(project => home === path.join(project.rootPath, '.oxlyc/hermes-bots-native'));
      if (!project) throw new Error(`Unowned home ${home}`);
      global.__startup.requests.push({ project: project.id, method, params: method === 'profiles.set_asset' ? { name: params.name, asset: params.asset } : params });
      if (method === 'prompt.submit') throw new Error('Model requests forbidden');
      if (method === 'profiles.list') return { profiles: [{ name: 'oxlyc', title: '启动测试 BOT', sessions: [] }], bot_mode_protocol: true };
      // Include foreign history: the production ownership filter must remove it.
      if (method === 'session.list') return { sessions: projects.map(project => ({ id: sessionId(project), title: 'Bot Chat', profile: 'oxlyc' })) };
      if (['session.resume', 'session.create'].includes(method)) return {
        session_id: sessionId(project), stored_session_id: sessionId(project), inflight: null,
        info: { cwd: project.rootPath, model: 'fixture', provider: 'fixture' },
        messages: [{ role: 'user', row_id: 1, text: `项目 ${path.basename(project.rootPath)} 历史` },
          { role: 'assistant', row_id: 2, text: `仅属于 ${path.basename(project.rootPath)} 的回复` }],
      };
      if (method === 'profiles.sessions') return { sessions: [] };
      if (method === 'commands.catalog') return { commands: [] };
      if (method === 'session.control.read') return { control: { goal: null, loop: null, heartbeat: null, revision: 'startup-0', updated_at: 0 } };
      return {};
    };
    const original = ipcMain._invokeHandlers.get('oxlyc:bots:desktop');
    ipcMain.removeHandler('oxlyc:bots:desktop');
    ipcMain.handle('oxlyc:bots:desktop', async (event, payload) => {
      const start = performance.now();
      const result = await original(event, payload);
      if (payload.kind === 'prepare') global.__startup.prepares.push({ project: payload.projectId, ms: performance.now() - start });
      return result;
    });
    return projects;
  }, { output });
  const url = new URL(page.url());
  url.searchParams.set('step', 'create');
  url.hash = `/studio?projectId=${projects[0].id}`;
  await page.goto(url.href);
  const button = page.getByRole('button', { name: 'BOT 模式', exact: true });
  await button.waitFor({ timeout: 45000 });
  const first = Date.now();
  await button.click();
  const iframe = page.locator('iframe[title="Hermes 官方 Bots 与群聊"]');
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  await frame.locator('[data-oxlyc-hermes-bots]').waitFor({ timeout: 45000 });
  evidence.firstShellMs = Date.now() - first;
  console.log('First shell:', evidence.firstShellMs);
  const before = await app.evaluate(() => global.__startup);
  assert.equal(before.homeCalls.length, 0);
  assert.equal(before.requests.length, 0);
  assert(before.prepares.length > 0);
  evidence.checks.push('official shell paints while project provisioning is blocked; no backend request bypasses the gate');
  await app.evaluate(() => global.__releaseStartup());
  const chat = frame.locator('[data-oxlyc-native-chat]');
  await chat.getByText('项目 A 历史', { exact: true }).waitFor({ timeout: 90000 });
  assert.equal(await chat.getByText('项目 B 历史', { exact: true }).count(), 0);
  const editor = chat.locator('[contenteditable="true"]').first();
  await editor.fill('项目 A 未发送草稿');
  const identity = await iframe.elementHandle();
  const prepareCount = await app.evaluate(() => global.__startup.prepares.length);
  await button.click();
  assert.equal(await identity.evaluate(node => node.isConnected), true);
  const second = Date.now();
  await button.click();
  await chat.waitFor();
  evidence.reenterMs = Date.now() - second;
  console.log('Reenter:', evidence.reenterMs);
  assert.equal(await identity.evaluate(node => node.isConnected), true);
  assert.equal(await editor.innerText(), '项目 A 未发送草稿');
  assert.equal(await app.evaluate(() => global.__startup.prepares.length), prepareCount);
  evidence.checks.push('same-project mode switch keeps the exact iframe, composer draft and loaded history without preparing again');
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}`; }, projects[1].id);
  await chat.getByText('项目 B 历史', { exact: true }).waitFor({ timeout: 90000 });
  assert.equal(await identity.evaluate(node => node.isConnected), false);
  assert.equal(await chat.getByText('项目 A 历史', { exact: true }).count(), 0);
  assert.equal(await editor.innerText(), '');
  evidence.checks.push('project switch destroys the old iframe and shows only the destination history, with no foreign draft');
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}`; }, projects[0].id);
  await chat.getByText('项目 A 历史', { exact: true }).waitFor({ timeout: 90000 });
  assert.equal(await editor.innerText(), '项目 A 未发送草稿');
  evidence.checks.push('returning to the first project restores its own history and draft');
  evidence.timings = await app.evaluate(() => global.__startup);
  assert.equal(evidence.timings.requests.filter(row => row.method === 'prompt.submit').length, 0);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ output, checks: evidence.checks, firstShellMs: evidence.firstShellMs,
    reenterMs: evidence.reenterMs, prepares: evidence.timings.prepares }, null, 2));
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ ...evidence, message: String(error),
    state: await app.evaluate(() => global.__startup).catch(() => ({})) }, null, 2));
  console.log('Failure evidence:', output);
  throw error;
} finally { await app.close(); }
