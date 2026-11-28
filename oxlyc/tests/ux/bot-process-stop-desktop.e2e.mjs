// Real Electron, native Hermes tools and OS processes; only the model response
// is a loopback fixture. All projects, profiles and workers belong to this run.
import { _electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { stringify } from 'yaml';

const require = createRequire(import.meta.url), root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-process-stop-'));
const output = path.join(root, '.artifacts', `bot-process-stop-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const profile = 'process-stop-test';
const worker = path.join(temp, 'worker.ps1');
fs.writeFileSync(worker, `param([string]$Token)
[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot ($Token + '.pid')), [string]$PID)
Write-Output ('PROCESS_STOP_READY_' + $Token)
Start-Sleep -Seconds 240
`);
const command = token => `powershell.exe -NoProfile -File "${worker}" -Token ${token}`;
let calls = 0, dispatched = false;
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk;
  if (req.url === '/v1/models') { res.end(JSON.stringify({ data: [{ id: 'stop-fixture', object: 'model' }] })); return; }
  if (req.url !== '/v1/chat/completions') { res.statusCode = 404; res.end('{}'); return; }
  const json = JSON.parse(body); calls++;
  let message = { role: 'assistant', content: 'PROCESS_FIXTURE_STARTED' }, finish = 'stop';
  if (!dispatched && JSON.stringify(json.messages).includes('START_STOP_FIXTURE')) {
    dispatched = true;
    message = { role: 'assistant', content: null, tool_calls: ['first', 'sibling'].map(token => ({
      id: `call_${token}`, type: 'function', function: { name: 'terminal', arguments: JSON.stringify({
        command: command(token), background: true, persist_on_release: true,
      }) },
    })) };
    finish = 'tool_calls';
  }
  res.setHeader('Content-Type', json.stream ? 'text/event-stream' : 'application/json');
  if (json.stream) {
    const delta = message.tool_calls ? { role: 'assistant', tool_calls: message.tool_calls.map((tool, index) => ({ index, ...tool })) } : message;
    res.write(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
    res.end(`data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: {}, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`);
  } else res.end(JSON.stringify({ id: 'fixture', model: json.model, choices: [{ index: 0, message, finish_reason: finish }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/v1`;
const runtime = JSON.parse(fs.readFileSync(path.join(root, 'hermes-runtime.json'), 'utf8')).venvDirectory;
const marker = JSON.parse(fs.readFileSync(path.resolve(root, '../.runtime', runtime, '.oxlyc-hermes-runtime-update.json'), 'utf8'));
const python = path.resolve(root, '../.runtime', runtime, 'Scripts/python.exe');
const source = path.resolve(root, '../.runtime/hermes-agent-sources', marker.sha);
const entry = path.join(temp, 'main.cjs');
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');
app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};
app.on('browser-window-created',(_event,win)=>win.hide());globalThis.testRequire=require;
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`);
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  HERMES_GATEWAY_LOCK_DIR: path.join(temp, 'gateway-locks'), OXLYC_HERMES_PROFILE: 'oxlyc',
  OXLYC_HERMES_PYTHON: python, OXLYC_HERMES_SOURCE_DIR: source };
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV;
let app, page, activeSession = '';
const pid = token => Number(fs.readFileSync(path.join(temp, `${token}.pid`), 'utf8'));
const alive = token => { try { process.kill(pid(token), 0); return true; } catch { return false; } };
async function until(read, label, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 250)); }
  throw new Error(`Timed out: ${label}`);
}
const rpc = (projectId, method, params) => page.evaluate(({ projectId, profile, method, params }) =>
  window.oxlycDesktop.bots.desktop(projectId, { kind: 'rpc', profile, method, params, timeoutMs: 15000 }), { projectId, profile, method, params });
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects));
  await page.evaluate(async () => {
    for (const id of ['stop-a', 'stop-b']) await window.oxlycDesktop.projects.create({ id, name: id, payload: {} });
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen');
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN');
  });
  const projectDirs = await app.evaluate((_electron, root) => {
    const { projectDirById } = globalThis.testRequire(root + '/dist-electron/projects/repository.js');
    return ['stop-a', 'stop-b'].map(projectDirById);
  }, root);
  for (const dir of projectDirs) {
    const home = path.join(dir, '.oxlyc/hermes-bots-native/profiles', profile);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'SOUL.md'), 'Local process stop acceptance fixture.');
    fs.writeFileSync(path.join(home, 'profile.yaml'), stringify({ name: profile, ui_meta: { 'hermes-bots': { title: '停止进程验收' } } }));
    fs.writeFileSync(path.join(home, '.env'), 'STOP_FIXTURE_KEY=local-fixture\n');
    fs.writeFileSync(path.join(home, 'config.yaml'), stringify({
      model: { default: 'stop-fixture', provider: 'custom:stop-fixture', base_url: base },
      providers: { 'stop-fixture': { base_url: base, key_env: 'STOP_FIXTURE_KEY', transport: 'chat_completions' } },
      platform_toolsets: { cli: ['terminal'], api_server: ['terminal'] }, agent: { max_turns: 4 },
    }));
  }
  // Observe the real handler; do not replace its dispatch or its backend.
  await app.evaluate(({ ipcMain }) => {
    const original = ipcMain._invokeHandlers.get('oxlyc:bots:desktop');
    globalThis.stopCalls = []; globalThis.runtimeId = '';
    ipcMain.removeHandler('oxlyc:bots:desktop');
    ipcMain.handle('oxlyc:bots:desktop', async (event, request) => {
      if (request.method === 'prompt.submit') globalThis.runtimeId = request.params.session_id;
      const result = await original(event, request);
      if (request.method === 'process.kill') globalThis.stopCalls.push({ request, result });
      return result;
    });
  });
  await page.evaluate(({ profile }) => window.oxlycDesktop.bots.desktop('stop-a', { kind: 'storage', key: 'selected-roster-bot-v1', value: `local::${profile}` }), { profile });
  await page.evaluate(() => { location.hash = '/studio?projectId=stop-a'; });
  const toggle = page.getByRole('button', { name: 'BOT 模式', exact: true });
  await toggle.waitFor(); await toggle.focus(); await toggle.press('Enter');
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]');
  const chat = frame.locator('[data-oxlyc-native-chat]');
  await chat.waitFor({ timeout: 90000 });
  const composer = chat.locator('[contenteditable="true"]').first();
  await composer.fill('START_STOP_FIXTURE'); await composer.press('Enter');
  await until(async () => {
    // Approve only this run's two known harmless fixture commands in the
    // normal approval card; keep the application's approval policy intact.
    const run = chat.getByRole('button', { name: /^(运行|Run)(\s|$)/ });
    if (await run.count() && await run.first().isVisible()) {
      assert((await chat.innerText()).includes(worker));
      await run.first().click();
    }
    return alive('first') && alive('sibling');
  }, 'both native terminal workers running');
  console.log('Both real native terminal workers are running.');
  const sid = await app.evaluate(() => globalThis.runtimeId);
  activeSession = sid;
  const processes = await until(async () => {
    const result = await rpc('stop-a', 'process.list', { session_id: sid });
    return result.processes?.length === 2 && result.processes;
  }, 'both native processes listed');
  const target = processes.find(item => item.command.includes('-Token first'));
  assert(target, JSON.stringify(processes));
  const other = await rpc('stop-a', 'session.create', { title: 'Independent session' });
  const denied = await rpc('stop-a', 'process.kill', { session_id: other.session_id, process_id: target.session_id });
  assert.equal(denied.__oxlycRpcError?.code, 4044, 'Hermes must reject a process from another session');
  await assert.rejects(rpc('stop-b', 'process.kill', { session_id: sid, process_id: target.session_id }), /其他项目/);
  assert(alive('first') && alive('sibling'), 'ownership rejections must leave both workers alive');
  console.log('Native cross-session and project ownership checks passed.');
  // Reopen the existing conversation with running background work. The native
  // status stack reads its initial registry snapshot when the session mounts.
  await frame.locator('[data-roster-key="local::oxlyc"]').click();
  await chat.waitFor({ state: 'hidden' });
  await frame.locator(`[data-roster-key="local::${profile}"]`).click();
  await chat.waitFor();
  await page.screenshot({ path: path.join(output, 'before-stop.png') });
  // Both background rows use the official stop action. The first row is the
  // first worker; identify it by its native command rather than by row order.
  const background = chat.locator('.status-section-trigger').filter({ hasText: /Background|后台/ });
  await background.click();
  const row = chat.locator('[data-slot="status-row"]').filter({ hasText: '-Token first' });
  const stop = row.getByRole('button', { name: /^(Stop|停止)$/ });
  await stop.click();
  await until(() => !alive('first'), 'clicked worker exited', 15000);
  assert(alive('sibling'), 'stopping one process must leave the sibling alive');
  const stops = await app.evaluate(() => globalThis.stopCalls);
  assert(stops.some(call => call.request.params.process_id === target.session_id && call.result.status === 'killed'));
  assert.equal(await frame.getByText('Could not stop the process', { exact: true }).count(), 0);
  await page.screenshot({ path: path.join(output, 'after-stop.png') });
  const sibling = processes.find(item => item.command.includes('-Token sibling'));
  await rpc('stop-a', 'process.kill', { session_id: sid, process_id: sibling.session_id });
  await until(() => !alive('sibling'), 'test sibling cleanup', 15000);
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, realElectron: true, realHermes: true,
    realOsProcess: true, nativeButton: true, projectIsolation: true, sessionIsolation: true, siblingPreserved: true,
    paidApi: false, localCompletionCalls: calls, runtime: marker.version, temp }, null, 2));
  console.log('PASS official stop button -> production project IPC -> native Hermes -> OS process exit; ownership and sibling preservation.', output);
} catch (error) {
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: false, error: String(error), calls, temp }, null, 2));
  if (page) {
    fs.writeFileSync(path.join(output, 'page.txt'), await page.locator('body').innerText().catch(() => ''));
    fs.writeFileSync(path.join(output, 'chat.txt'), await page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]').locator('body').innerText().catch(() => ''));
    await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {});
  }
  throw error;
} finally {
  // A failed UI assertion must also stop this run's persistent workers. Match
  // the exact fixture commands before asking the native registry to stop them.
  if (activeSession && page && !page.isClosed()) {
    try {
      const result = await rpc('stop-a', 'process.list', { session_id: activeSession });
      for (const item of result.processes || []) {
        if (item.status === 'running' && ['first', 'sibling'].some(token => item.command === command(token))) {
          await rpc('stop-a', 'process.kill', { session_id: activeSession, process_id: item.session_id });
        }
      }
    } catch (error) { console.error('Native test worker cleanup:', String(error)); }
  }
  await app?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
}
