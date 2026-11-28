// Real Electron shell with deliberately stalled account probes; no model calls or user data.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-deferred-startup-'))
const userData = path.join(temp, 'user-data')
mkdirSync(userData, { recursive: true })
const entry = path.join(temp, 'main.cjs')
const modulePath = name => JSON.stringify(path.join(root, 'dist-electron', name))
writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  "for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const state=global.__startupProof={events:[],pending:[],released:false,active:0,maxActive:0};',
  'const record=name=>state.events.push({name,at:Date.now()});',
  'const begin=name=>{record(name);state.active++;state.maxActive=Math.max(state.maxActive,state.active);return new Promise(resolve=>{const finish=()=>{state.active--;record(name+":ready");resolve();};if(state.released)finish();else state.pending.push(finish);});};',
  'state.release=()=>{state.released=true;for(const finish of state.pending.splice(0))finish();};',
  `state.beginRequest=()=>{state.requestReady=false;void require(${modulePath('desktopStartupReadiness.js')}).waitForNativeAccountStartup('qoder-agent').then(()=>{state.requestReady=true;});};`,
  ...[
    ['qoderAgent', 'startQoderAgentBackendAtBoot'], ['workbuddyAgent', 'startWorkBuddyAgentBackendAtBoot'],
    ['codexAgent', 'startCodexAgentBackendAtBoot'], ['antigravityAgent', 'startAntigravityAgentBackendAtBoot'],
    ['doubaoAgent', 'startDoubaoAgentBackendAtBoot'],
  ].map(([directory, method]) => `require(${modulePath(`ai/${directory}/service.js`)}).${method}=()=>begin(${JSON.stringify(directory)});`),
  `require(${modulePath('roles/filmCrewProvision.js')}).provisionFilmCrewProfiles=()=>{record('crew');};`,
  `require(${modulePath('capabilityCore/appIntegration.js')}).startCapabilityCore=async()=>{record('MCP');};`,
  `require(${modulePath('ai/hermes/runtimeManager.js')}).hermesRuntimeManager.start=async()=>{record('Hermes');};`,
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});',
  `require(${modulePath('main.js')});`,
].join('\n'))
const env = {
  ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '0',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'), OXLYC_STARTUP_DIAGNOSTICS: '1',
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let logs = ''
let page
app.process().stdout?.on('data', chunk => { logs += chunk })
app.process().stderr?.on('data', chunk => { logs += chunk })
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'deferred-startup-check', name: '启动验收', payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      workbenchDocument: { version: 1, title: '验收', contentJson: { type: 'doc', content: [{ type: 'paragraph' }] }, updatedAt: Date.now() },
    } })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.locator('[data-project-card] .library-project-cover').click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const stage = page.locator('.generation-canvas-v2__stage')
  await stage.waitFor()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  await page.locator('.canvas-category-item[data-category-id="audio"]').click()
  await page.waitForFunction(() => document.querySelector('.canvas-category-item[data-category-id="audio"]')?.getAttribute('aria-pressed') === 'true')
  await page.getByRole('button', { name: '声音创作画布', exact: true }).click()
  await stage.click({ button: 'right', position: { x: 180, y: 210 } })
  await page.locator('.generation-canvas-v2__context-node-menu').waitFor()
  const stalled = await app.evaluate(() => {
    const state = global.__startupProof
    state.events.push({ name: 'canvas-interactive', at: Date.now() })
    return { events: state.events, active: state.active, maxActive: state.maxActive }
  })
  assert.equal(stalled.active, 2)
  assert.equal(stalled.maxActive, 2)
  assert.equal(stalled.events.some(event => event.name.endsWith(':ready')), false)
  assert.equal(stalled.events.some(event => ['MCP', 'Hermes'].includes(event.name)), false)
  await app.evaluate(() => global.__startupProof.beginRequest())
  assert.equal(await app.evaluate(() => global.__startupProof.requestReady), false)
  await page.evaluate(() => {
    window.__startupModelsRefreshed = false
    window.addEventListener('oxlyc-model-catalog-changed', () => { window.__startupModelsRefreshed = true }, { once: true })
  })
  await page.screenshot({ path: path.join(temp, 'canvas-during-account-startup.png') })
  await app.evaluate(() => global.__startupProof.release())
  await page.waitForFunction(async () => {
    // Use an actual IPC round trip while the background queue finishes.
    await window.oxlycDesktop.projects.list()
    return true
  })
  const completed = await app.evaluate(async () => {
    const state = global.__startupProof
    const deadline = Date.now() + 10_000
    while (!state.requestReady && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
    return { events: state.events, maxActive: state.maxActive, requestReady: state.requestReady }
  })
  assert.equal(completed.requestReady, true)
  await page.waitForFunction(() => window.__startupModelsRefreshed === true)
  assert.equal(page.workers().some(worker => /removeBackground/.test(worker.url())), false)
  assert.equal(completed.maxActive, 2)
  assert.equal(completed.events.filter(event => event.name.endsWith(':ready')).length, 5)
  const index = name => completed.events.findIndex(event => event.name === name)
  assert.ok(index('MCP') > index('doubaoAgent:ready'))
  assert.ok(index('Hermes') > index('MCP'))
  assert.ok(index('canvas-interactive') < index('qoderAgent:ready'))
  writeFileSync(path.join(temp, 'result.json'), JSON.stringify(completed, null, 2))
  console.log(JSON.stringify({ ok: true, checks: ['canvas-interactive-with-stalled-accounts', 'two-probes-at-a-time', 'early-AI-request-waits', 'MCP-before-Hermes', 'model-list-refreshes-after-startup', 'no-eager-background-removal-worker'], evidence: temp }))
} catch (error) {
  await page?.screenshot({ path: path.join(temp, 'failure.png') }).catch(() => undefined)
  console.error('Evidence:', temp)
  throw error
} finally {
  writeFileSync(path.join(temp, 'app.log'), logs)
  await app.close()
}
