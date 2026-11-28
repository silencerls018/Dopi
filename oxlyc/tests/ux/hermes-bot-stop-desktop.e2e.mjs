// Real Electron IPC, native Hermes turn events and renderer banner. Only a local
// completion fixture is used; all profiles, projects and settings are isolated.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { pathToFileURL } from 'node:url'
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs'

const require = createRequire(import.meta.url),
  root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-banner-'))
const output = path.join(root, '.artifacts/bot-interface-audit-' + Date.now())
fs.mkdirSync(output, { recursive: true })
const profile = 'banner-test',
  home = path.join(temp, 'hermes/profiles', profile)
let calls = 0
const server = http.createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  if (req.url === '/v1/models') {
    res.end(JSON.stringify({ data: [{ id: 'banner-model', object: 'model' }] }))
    return
  }
  if (req.url !== '/v1/chat/completions') {
    res.statusCode = 404
    res.end('{}')
    return
  }
  const json = JSON.parse(body)
  calls += 1
  await new Promise((resolve) => setTimeout(resolve, 20000))
  if (res.destroyed) return
  const reply = '本地验收完成'
  res.setHeader('Content-Type', json.stream ? 'text/event-stream' : 'application/json')
  if (json.stream) {
    res.write(
      `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: { role: 'assistant', content: reply }, finish_reason: null }] })}\n\n`,
    )
    res.end(
      `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', model: json.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    )
  } else
    res.end(
      JSON.stringify({
        id: 'fixture',
        model: json.model,
        choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    )
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}/v1`
fs.mkdirSync(home, { recursive: true })
fs.writeFileSync(path.join(home, 'SOUL.md'), 'Reply once to the user. Do not call any tools.')
fs.writeFileSync(
  path.join(home, 'profile.yaml'),
  stringify({ name: profile, ui_meta: { 'hermes-bots': { title: '状态验收BOT' } } }),
)
fs.writeFileSync(path.join(home, '.env'), 'BANNER_FIXTURE_KEY=local-fixture\n')
fs.writeFileSync(
  path.join(home, 'config.yaml'),
  stringify({
    model: { default: 'banner-model', provider: 'custom:banner-fixture', base_url: base },
    providers: { 'banner-fixture': { base_url: base, key_env: 'BANNER_FIXTURE_KEY', transport: 'chat_completions' } },
    platform_toolsets: { cli: [], api_server: [] },
    agent: { max_turns: 2 },
  }),
)
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(
  entry,
  `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());
globalThis.__bannerRequire=require;globalThis.__botRpcReceipts=[];globalThis.__unsupportedBotRpc=[];
globalThis.__previewOpened=[];require('electron').shell.openPath=async path=>{globalThis.__previewOpened.push(path);return '';};
globalThis.__workTrail=[];
const workState=require(${JSON.stringify(path.join(root, 'dist-electron/bots/desktopBotWorkState.js'))});
for(const name of ['observeDesktopBotEvent','trackDesktopBotSession','markDesktopBotSessionStopped']){
  const original=workState[name];workState[name]=(...args)=>{const value=original(...args);
  globalThis.__workTrail.push({name,type:name==='observeDesktopBotEvent'?args[1]?.type:undefined,
    status:workState.listDesktopBotSessionWork('banner-a').filter(row=>row.profile==='banner-test')});return value;};}
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
const payload=args[1],method=channel==='oxlyc:bots:desktop'&&payload?.kind==='rpc'?payload.method:'';
try{const result=await listener(...args);
if(method)globalThis.__botRpcReceipts.push({method,sessionId:payload.params?.session_id,ok:!result?.__oxlycRpcError,status:result?.status,running:result?.running,time:Date.now()});
return result;}catch(error){if(method&&String(error).includes('Unsupported BOT RPC'))globalThis.__unsupportedBotRpc.push(method);throw error;}});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
)
const runtime = selectedRuntime(path.resolve(root, '..'))
const env = {
  ...process.env,
  OXLYC_E2E: '1',
  OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'),
  OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PROFILE: 'oxlyc',
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_HERMES_PYTHON: process.env.OXLYC_HERMES_PYTHON || runtime.python,
  OXLYC_HERMES_SOURCE_DIR: process.env.OXLYC_HERMES_SOURCE_DIR || runtime.sourceRoot,
}
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
let app, page
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 })
  page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 30000 })
  await page.evaluate(() => {
    for (const id of ['banner-a', 'banner-b']) {
      window.oxlycDesktop.projects.create({
        id,
        name: id,
        payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } },
      })
    }
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
  })
  // Current BOT homes contain app roles and project-owned profiles. Seed the
  // fixture into those isolated homes, rather than assuming global custom bots
  // are imported into every project.
  await app.evaluate(
    (_electron, { root, profile, home }) => {
      const fs = globalThis.__bannerRequire('node:fs'),
        path = globalThis.__bannerRequire('node:path')
      const { projectDirById } = globalThis.__bannerRequire(root + '/dist-electron/projects/repository.js')
      for (const id of ['banner-a', 'banner-b']) {
        const target = path.join(projectDirById(id), '.oxlyc/hermes-bots-native/profiles', profile)
        fs.mkdirSync(target, { recursive: true })
        fs.cpSync(home, target, { recursive: true })
      }
    },
    { root, profile, home },
  )
  await page.evaluate(() =>
    window.oxlycDesktop.bots.desktop('banner-a', {
      kind: 'storage',
      key: 'selected-roster-bot-v1',
      value: 'local::banner-test',
    }),
  )
  await page.evaluate(() => {
    location.hash = '/studio?projectId=banner-a'
  })
  const toggle = page.getByRole('button', { name: 'BOT 模式', exact: true })
  await toggle.waitFor()
  await toggle.focus()
  await toggle.press('Enter')
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 90000 })
  await frame.locator('[data-roster-key="local::banner-test"]').waitFor()
  const composer = frame.locator('[data-oxlyc-native-chat] [contenteditable="true"]').first()
  const strip = page.locator('.agent-banner__strip')
  const refresh = page.getByRole('button', { name: '刷新 BOT 页面', exact: true })
  await refresh.waitFor()
  assert.equal(await page.getByRole('button', { name: '重新连接', exact: true }).count(), 0)
  assert.equal(await frame.locator('[data-oxlyc-bot-model-controls]').count(), 0)
  assert.equal(await frame.getByRole('button', { name: '打开模型选择器', exact: true }).count(), 1)
  const iframe = await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').elementHandle()
  const embedded = await iframe.contentFrame()

  // The user's failing preview action calls this exact native bridge. Keep the
  // OS launch as a receipt so verification does not open the user's browser.
  const previewFile = path.join(temp, '预览 文件.html')
  const previewHtml = '<!doctype html><title>BOT preview bridge</title><p>预览测试</p>'
  fs.writeFileSync(previewFile, previewHtml)
  await embedded.evaluate((url) => window.hermesDesktop.openPreviewInBrowser(url), pathToFileURL(previewFile).href)
  assert.deepEqual(await app.evaluate(() => globalThis.__previewOpened), [previewFile])
  assert.equal(fs.readFileSync(previewFile, 'utf8'), previewHtml)
  await assert.rejects(
    embedded.evaluate(() => window.hermesDesktop.openPreviewInBrowser('javascript:alert(1)')),
    /不支持/,
  )

  const report = {
    realElectron: true,
    realHermes: true,
    paidApi: false,
    temp,
    source: env.OXLYC_HERMES_SOURCE_DIR,
    scenarios: [],
  }
  const inspect = async (label) => {
    const listing = await page.evaluate(() =>
      window.oxlycDesktop.bots.desktop('banner-a', {
        kind: 'rpc',
        profile: 'banner-test',
        method: 'session.list',
        params: { profile: 'banner-test', title: 'Bot Chat' },
      }),
    )
    const storedId = listing.sessions.find((row) => row.title === 'Bot Chat')?.id
    const snapshot = await page.evaluate(
      (session_id) =>
        window.oxlycDesktop.bots.desktop('banner-a', {
          kind: 'rpc',
          profile: 'banner-test',
          method: 'session.resume',
          params: { session_id },
        }),
      storedId,
    )
    const status = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('banner-a'))
    const result = {
      label,
      runtime: snapshot.session_id,
      stored: snapshot.stored_session_id,
      running: snapshot.running,
      inflight: snapshot.inflight,
      banner: status.agents.find((row) => row.assignee === 'banner-test'),
      body: await frame.locator('[data-oxlyc-native-chat]').innerText(),
      interrupts: await app.evaluate(() =>
        globalThis.__botRpcReceipts.filter((row) => row.method === 'session.interrupt'),
      ),
      workTrail: await app.evaluate(() => globalThis.__workTrail),
    }
    report.scenarios.push(result)
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2))
    console.log(
      JSON.stringify({
        label,
        running: result.running,
        inflight: result.inflight,
        interrupts: result.interrupts,
        banner: result.banner?.status,
        outcome: result.banner?.outcome,
      }),
    )
  }
  await composer.fill('请运行停止按钮隔离验证')
  await composer.press('Enter')
  const deadline = Date.now() + 60000
  while (calls === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200))
  assert(calls > 0, 'Hermes reached the local model fixture')
  const buttons = await frame
    .locator('[data-oxlyc-native-chat] button')
    .evaluateAll((rows) =>
      rows.map((row) => ({ label: row.getAttribute('aria-label'), text: row.innerText, disabled: row.disabled })),
    )
  fs.writeFileSync(path.join(output, 'buttons.json'), JSON.stringify(buttons, null, 2))
  await inspect('before-composer-stop')
  await frame.locator('[data-oxlyc-native-chat] form').getByRole('button', { name: '停止', exact: true }).click()
  await new Promise((resolve) => setTimeout(resolve, 1000))
  await inspect('after-composer-stop-1s')
  await new Promise((resolve) => setTimeout(resolve, 5000))
  await inspect('after-composer-stop-6s')
  for (const stopped of report.scenarios.slice(1)) {
    assert.equal(stopped.running, false)
    assert.equal(stopped.banner?.outcome, 'stopped')
    assert.equal(stopped.interrupts.length, 1)
    assert.equal(stopped.interrupts[0].status, 'interrupted')
  }
  const unrelated = await page.evaluate(() => window.oxlycDesktop.kanban.agentStatus('banner-b'))
  assert(!unrelated.agents.some((row) => row.assignee === 'banner-test'))
  await page.screenshot({ path: path.join(output, 'after-composer-stop.png') })
  assert.deepEqual(errors, [])
  report.passed = true
  report.previewBridgeToNativeFileOpen = true
  report.externalBrowserLaunched = false
  report.errors = errors
  report.receipts = await app.evaluate(() => globalThis.__botRpcReceipts)
  report.calls = calls
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2))
  console.log('AUDIT_OUTPUT', output)
} catch (error) {
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), calls, temp }, null, 2))
  if (page) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {})
  console.log('AUDIT_OUTPUT', output)
  throw error
} finally {
  await app?.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
