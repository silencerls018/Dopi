// Real Electron shell with deliberately stalled account probes; no model calls or user data.
/* global window, document, location */
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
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
  `require(${modulePath('roles/filmCrewProvision.js')}).provisionStartupCrewProfiles=async()=>{record('crew');return true;};`,
  `const profiles=require(${modulePath('bots/botProfileStore.js')}), install=profiles.prepareFreshBotSkills;
    if(process.env.OXLYC_TEST_HOLD_PROFILES) {
      const gate=new Promise(resolve=>{state.resumeProfiles=resolve;});
      profiles.prepareFreshBotSkills=async signal=>{
        record('install');await gate;await install(signal);record('installed');
      };
    }`,
  `require(${modulePath('capabilityCore/appIntegration.js')}).startCapabilityCore=async()=>{record('MCP');};`,
  `require(${modulePath('ai/hermes/runtimeManager.js')}).hermesRuntimeManager.start=async()=>{record('Hermes');};`,
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});',
  // Simulate a normal quit while the first batch of profile writes is in progress.
  `if(process.env.OXLYC_E2E_QUIT_DURING_INSTALL){
    const fs=require('node:fs'), write=fs.promises.writeFile;
    fs.promises.writeFile=async(file,...rest)=>{
      if(String(file).includes('.oxlyc-install-')){
        fs.promises.writeFile=write;
        fs.writeFileSync(process.env.OXLYC_E2E_QUIT_DURING_INSTALL,'quit requested');
        setImmediate(()=>app.quit());
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      return write(file,...rest);
    };
  }`,
  `require(${modulePath('main.js')});`,
  "state.eager=Object.keys(require.cache).map(p=>p.split('\\\\').join('/')).filter(p=>['/dist-electron/runtime.js','/node_modules/@ai-sdk/','/node_modules/@qoder-ai/qoder-agent-sdk/','/node_modules/@zip.js/zip.js/'].some(token=>p.includes(token)));",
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
const launch = (extra = {}) => electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env: { ...env, ...extra } })

// A fresh install must not probe local accounts. Reopen the same profile after an explicit opt-in.
const profiles = path.join(env.HERMES_HOME, 'profiles')
const dramaSkill = path.join(profiles, 'oxlyc-bot-jubao', 'skills', 'short-drama-write', 'SKILL.md')
const visualSkill = path.join(profiles, 'oxlyc-bot-jingzai', 'skills', 'ai-visual-director', 'SKILL.md')
const quitMarker = path.join(temp, 'quit-during-install.txt')
const interrupted = spawnSync(require('electron'), [entry], {
  cwd: root, env: { ...env, OXLYC_E2E_QUIT_DURING_INSTALL: quitMarker }, windowsHide: true,
  encoding: 'utf8', timeout: 30_000,
})
assert.equal(interrupted.status, 0, interrupted.error?.message || interrupted.stderr)
assert.equal(readFileSync(quitMarker, 'utf8'), 'quit requested')
assert.ok(!existsSync(dramaSkill) && !existsSync(visualSkill))
assert.ok(!readdirSync(profiles).some(name => name.startsWith('.oxlyc-install-')))

const fresh = await launch({ OXLYC_TEST_HOLD_PROFILES: '1' })
try {
  const library = await fresh.firstWindow()
  await library.locator('.oxlyc-library-heading__title').waitFor()
  await fresh.evaluate(async () => {
    const state = global.__startupProof
    state.beginRequest()
    const deadline = Date.now() + 5000
    while (!state.events.some(item => item.name === 'install') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  })
  await library.locator('.tc-action-card').first().click()
  await library.locator('[data-new-project-dialog] input').first().fill('测试项目')
  assert.equal(existsSync(dramaSkill), false)
  assert.equal(await fresh.evaluate(() => global.__startupProof.requestReady), false)
  const proof = await fresh.evaluate(async () => {
    const state = global.__startupProof
    state.events.push({ name: 'library-interactive', at: Date.now() })
    state.resumeProfiles()
    const deadline = Date.now() + 10_000
    while (!state.requestReady && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
    return { events: state.events, eager: state.eager, maxActive: state.maxActive, requestReady: state.requestReady }
  })
  writeFileSync(path.join(temp, 'fresh.json'), JSON.stringify(proof, null, 2))
  assert.deepEqual(proof.eager, [])
  assert.equal(proof.maxActive, 0)
  assert.equal(proof.requestReady, true)
  assert.deepEqual(proof.events.filter(e => ['install', 'library-interactive', 'installed'].includes(e.name)).map(e => e.name),
    ['install', 'library-interactive', 'installed'])
  assert.ok(proof.events.some(event => event.name === 'MCP'))
} finally {
  await fresh.close()
}
const bundledDrama = readFileSync(dramaSkill)
assert.ok(bundledDrama.length && readFileSync(visualSkill).length)
writeFileSync(visualSkill, '# My workflow')
unlinkSync(dramaSkill)
writeFileSync(path.join(userData, 'hermes-account-compatibility.json'), JSON.stringify({ enabled: true }))
const app = await launch()
let logs = ''
let page
app.process().stdout?.on('data', chunk => { logs += chunk })
app.process().stderr?.on('data', chunk => { logs += chunk })
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  await page.locator('.oxlyc-library-heading__title').waitFor()
  // A restarted library can paint before the background repair. Wait only
  // for the first probe, which follows repair but is itself stalled here.
  await app.evaluate(async () => {
    const deadline = Date.now() + 10_000
    while (global.__startupProof.active < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
  })
  assert.deepEqual(readFileSync(dramaSkill), bundledDrama)
  assert.equal(readFileSync(visualSkill, 'utf8'), '# My workflow')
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
    while (!state.events.some(event => event.name === 'Hermes') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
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
  console.log(JSON.stringify({ ok: true, checks: ['no-eager-generation-sdks', 'fresh-profile-no-account-probes', 'aborted-install-cleaned-up', 'fresh-skills-installed', 'custom-skill-preserved', 'missing-skill-repaired', 'canvas-interactive-with-stalled-accounts', 'two-probes-at-a-time', 'early-AI-request-waits', 'MCP-before-Hermes', 'model-list-refreshes-after-startup', 'no-eager-background-removal-worker'], evidence: temp }))
} catch (error) {
  await page?.screenshot({ path: path.join(temp, 'failure.png') }).catch(() => undefined)
  console.error('Evidence:', temp)
  throw error
} finally {
  writeFileSync(path.join(temp, 'app.log'), logs)
  await app.close()
}
