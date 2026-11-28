// Real Electron + production IPC + the pinned native Hermes gateway on Windows.
// No desktop installation, control, capture or model turn is requested.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { _electron } from 'playwright';
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs';

assert.equal(process.platform, 'win32', 'This acceptance verifies native Windows unsupported behavior.');
const require = createRequire(import.meta.url), root = process.cwd();
const output = path.resolve(`.artifacts/bot-screen-${Date.now()}`); fs.mkdirSync(output, { recursive: true });
const runtime = selectedRuntime(path.dirname(root)), profile = 'screen-check';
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
try {
  page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.waitForLoadState('domcontentloaded');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const project = await app.evaluate(({ app, ipcMain }, { output, profile }) => {
    const require = process.mainModule.require.bind(process.mainModule), fs = require('node:fs'), path = require('node:path');
    const repository = require(path.join(app.getAppPath(), 'dist-electron/projects/repository.js'));
    const project = repository.createProject({ name: '原生桌面能力验收', rootPath: path.join(output, 'project') });
    project.rootPath = repository.projectDirById(project.id);
    const home = path.join(project.rootPath, '.oxlyc/hermes-bots-native/profiles', profile);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'config.yaml'), '_config_version: 51\nmodel:\n  default: screen-fixture\n  provider: custom\n  base_url: http://127.0.0.1:9/v1\n  api_key: isolated-fixture\n  context_length: 128000\nterminal:\n  backend: local\nonboarding:\n  run: false\nsessions:\n  auto_prune: false\nmcp_servers: {}\n');
    fs.writeFileSync(path.join(home, 'profile.yaml'), 'display_name: 屏幕验收机器人\n');
    fs.writeFileSync(path.join(project.rootPath, '.oxlyc/hermes-bots.json'), JSON.stringify({ 'selected-roster-bot-v1': `local::${profile}`, 'group-chats': {} }));
    const original = ipcMain._invokeHandlers.get('oxlyc:bots:desktop');
    global.__screenAudit = { calls: [], statuses: [] };
    ipcMain.removeHandler('oxlyc:bots:desktop');
    ipcMain.handle('oxlyc:bots:desktop', async (event, request) => {
      if (request.kind === 'rpc') global.__screenAudit.calls.push({ profile: request.profile, method: request.method });
      const result = await original(event, request);
      if (request.kind === 'rpc' && request.method === 'display.status') global.__screenAudit.statuses.push(result);
      return result;
    });
    return project;
  }, { output, profile });
  const url = new URL(page.url()); url.searchParams.set('step', 'create'); url.hash = `/studio?projectId=${encodeURIComponent(project.id)}`;
  await page.goto(url.href); await page.reload();
  const toggle = page.getByRole('button', { name: 'BOT 模式', exact: true }); await toggle.waitFor();
  if (!await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count()) await toggle.click();
  const iframe = page.locator('iframe[title="Hermes 官方 Bots 与群聊"]'); await iframe.waitFor();
  const bounds = await iframe.boundingBox();
  await page.mouse.click(bounds.x + bounds.width - 80, bounds.y + bounds.height / 2);
  await page.locator('aside[aria-label="项目资源管理器"][data-hover-expanded="true"]').waitFor({ state: 'hidden' });
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  const row = frame.getByText('屏幕验收机器人', { exact: true }).first(); await row.waitFor({ timeout: 90000 }); await row.click();
  const draft = frame.locator('[data-oxlyc-native-chat] textarea').first(); await draft.waitFor({ timeout: 90000 });
  await draft.fill('查看桌面后仍保留的草稿');
  const open = async () => {
    await row.click({ button: 'right' });
    await frame.getByRole('menuitem', { name: '查看机器人桌面', exact: true }).click();
    await frame.getByText('当前运行环境不支持机器人桌面', { exact: true }).waitFor({ timeout: 90000 });
    assert((await frame.locator('body').innerText()).includes('Windows 和 macOS 本机运行时无法提供此功能'));
    assert(!(await frame.locator('body').innerText()).includes('Unsupported BOT RPC'));
  };
  await open();
  await frame.locator('[data-oxlyc-chat-tabs]').getByRole('tab').first().click();
  assert.equal(await draft.inputValue(), '查看桌面后仍保留的草稿');
  await open(); // Native openBotScreen now uses revealPane, not openWorkspace.
  const audit = await app.evaluate(() => global.__screenAudit);
  assert(audit.statuses.length >= 2);
  assert(audit.statuses.every(status => status.supported === false && status.running === false));
  assert(audit.calls.filter(call => call.method.startsWith('display.')).every(call => ['display.status', 'display.thumbnail'].includes(call.method) && call.profile === profile));
  assert(!audit.calls.some(call => call.method === 'prompt.submit'));
  assert(!errors.length, errors.join('\n'));
  await page.screenshot({ path: path.join(output, 'verified-screen.png'), fullPage: true });
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, version: runtime.target.version,
    checks: ['production IPC returns native Windows supported:false', 'native screen pane explains unsupported environment without RPC error',
      'return to chat retains draft', 'reopening screen honors native revealPane', 'no model turn or screen control/start requested'], audit }, null, 2));
  console.log('PASS native Windows screen capability:', output);
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.txt'), String(error));
  if (page) {
    await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
    const frame = page.frames().find(frame => frame.url().includes('embed=bots'));
    if (frame) fs.writeFileSync(path.join(output, 'frame.txt'), await frame.locator('body').innerText());
  }
  throw error;
} finally {
  await app.evaluate(({ app }) => { const require = process.mainModule.require.bind(process.mainModule); return require(require('node:path').join(app.getAppPath(), 'dist-electron/ai/hermes/runtimeManager.js')).hermesRuntimeManager.suspendForUpdate(); }).catch(() => {});
  await app.close(); console.log('Evidence:', output);
}
