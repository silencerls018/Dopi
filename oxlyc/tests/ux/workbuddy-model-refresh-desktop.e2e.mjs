// Production settings + real installed CLI; isolated data, zero generation.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-workbuddy-inventory-ui-'))
const userData = path.join(temp, 'user-data'), output = path.join(root, '.artifacts/workbuddy-model-refresh')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const { CURRENT_CATALOG_VERSION } = require(path.join(root, 'dist-electron/catalog/types.js'))
const at = new Date().toISOString()
fs.writeFileSync(path.join(userData, 'model-catalog.json'), JSON.stringify({ version: CURRENT_CATALOG_VERSION,
  vendors: [{ key: 'existing-text', name: 'Existing text API', enabled: true, authType: 'bearer', baseUrlHint: 'http://127.0.0.1:9/v1', createdAt: at, updatedAt: at }],
  models: [{ vendorKey: 'existing-text', modelKey: 'existing-model', labelZh: 'Existing model', kind: 'text', enabled: true, createdAt: at, updatedAt: at }], mappings: [],
  apiKeysByVendor: { 'existing-text': { vendorKey: 'existing-text', apiKey: 'isolated-test-only', enc: 'plain', enabled: true, createdAt: at, updatedAt: at } },
}))
const savedRoot = path.join(os.homedir(), 'AppData/Roaming/Oxlyc')
const saved = JSON.parse(fs.readFileSync(path.join(savedRoot, 'workbuddy-agent.json'), 'utf8'))
const hash = file => fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null
const protectedFiles = ['workbuddy-agent.json', 'model-catalog.json', 'proxy-prefs.json'].map(file => path.join(savedRoot, file))
const before = protectedFiles.map(hash)
fs.writeFileSync(path.join(userData, 'workbuddy-agent.json'), JSON.stringify({ executablePath: saved.executablePath || 'E:/WorkBuddy/WorkBuddy.exe', model: saved.model, reasoningEffort: saved.reasoningEffort, enabled: false, token: '' }))
if (fs.existsSync(path.join(savedRoot, 'proxy-prefs.json')))
  fs.copyFileSync(path.join(savedRoot, 'proxy-prefs.json'), path.join(userData, 'proxy-prefs.json'))
const main = path.join(temp, 'main.cjs')
fs.writeFileSync(main, `
const {app,ipcMain,BrowserWindow}=require('electron'),cp=require('node:child_process');
app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){this.setBounds({x:-12000,y:-12000,width:1440,height:1100});this.showInactive()};
BrowserWindow.prototype.maximize=function(){};
global.inventoryEvidence={generationRequests:0,probeCount:0,methods:[]};
const spawn=cp.spawn;
cp.spawn=function(command,args,options){
 const child=spawn.call(this,command,args,options);
 if(!/WorkBuddy\\.exe$/i.test(command)||!args.includes('--acp'))return child;
 inventoryEvidence.probeCount++;const write=child.stdin.write;
 child.stdin.write=function(chunk){const frame=JSON.parse(String(chunk));
  if(['session/prompt','authenticate'].includes(frame.method))throw Error('Inventory test attempted generation or authentication');
  if(frame.method)inventoryEvidence.methods.push(frame.method);
  return write.apply(this,arguments);
 };return child;
};
const workbuddy=require(${JSON.stringify(path.join(root, 'dist-electron/ai/workbuddyAgent/service.js'))});
const enable=workbuddy.setWorkBuddyAgentEnabled;workbuddy.setWorkBuddyAgentEnabled=enabled=>enable(enabled,{port:0});
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 if(['oxlyc:qoder-agent:status','oxlyc:codex-agent:status','oxlyc:antigravity-agent:status','oxlyc:dreamina:status','oxlyc:libtv:status'].includes(channel))return {installed:false,loggedIn:false,enabled:false,running:false,checkState:'unavailable',message:'',models:[]};
 if(channel==='oxlyc:capability:mcp-info-async')return {tokenReady:false,rpcRunning:false,server:{command:'',args:[]},clients:{claude:{installed:false},codex:{installed:false},cursor:{installed:false}}};
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV; delete env.ELECTRON_RUN_AS_NODE
const evidence = { at: new Date().toISOString(), passed: false }
let app, processHandle
try {
  app = await electron.launch({ executablePath: require('electron'), args: [main, `--user-data-dir=${userData}`], cwd: root, env, timeout: 45000 })
  processHandle = app.process()
  const page = await app.firstWindow({ timeout: 30000 }); page.setDefaultTimeout(30000)
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(() => window.oxlycDesktop.projects.create({ name: '模型清单兼容验证' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 与模型', exact: true }).click()
  const accounts = page.locator('[data-account-login-settings]')
  await accounts.getByRole('tab', { name: 'WorkBuddy', exact: true }).click()
  const card = accounts.locator('[data-account-panel="workbuddy"]')
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  const models = card.locator('#workbuddy-model-select'), effort = card.locator('#workbuddy-reasoning-select')
  const modelIds = await models.locator('option').evaluateAll(options => options.map(option => option.value))
  assert(modelIds.includes(saved.model)); assert.equal(await models.inputValue(), saved.model)
  assert.equal(await effort.inputValue(), saved.reasoningEffort)
  assert.equal(await card.getByText(/不支持模型清单刷新|请更新客户端/).count(), 0)
  await page.evaluate(() => window.oxlycDesktop.roleProfiles.setDefaultTextApi({ vendorKey: 'existing-text', modelKey: 'existing-model' }))
  const defaultBefore = (await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).selected
  assert.deepEqual(defaultBefore, { vendorKey: 'existing-text', modelKey: 'existing-model' })
  await card.getByRole('button', { name: '刷新检测与模型', exact: true }).click()
  await page.waitForFunction(() => !document.getElementById('workbuddy-model-select').disabled)
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  const refreshed = await page.evaluate(() => window.oxlycDesktop.workbuddyAgent.status())
  assert.equal(refreshed.modelWarning, undefined); assert.deepEqual(refreshed.models, modelIds)
  assert.equal(await models.inputValue(), saved.model); assert.equal(await effort.inputValue(), saved.reasoningEffort)
  const toggle = card.getByRole('switch', { name: '启用 WorkBuddy' })
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('已开启并监听', { exact: true }).waitFor()
  assert(await toggle.isChecked())
  assert.deepEqual((await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).selected, defaultBefore)
  await page.evaluate(() => document.fonts.ready)
  await accounts.screenshot({ path: path.join(output, 'settings.png') })
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  assert.equal(await toggle.isChecked(), false)
  const metadata = await app.evaluate(() => global.inventoryEvidence)
  assert(metadata.probeCount >= 2); assert.equal(metadata.generationRequests, 0)
  assert.deepEqual(errors, [])
  evidence.originalSettingsUnchanged = protectedFiles.every((file, i) => hash(file) === before[i]); assert(evidence.originalSettingsUnchanged)
  Object.assign(evidence, { passed: true, productionRenderer: true, modelCount: refreshed.models.length,
    savedModel: saved.model, savedEffort: saved.reasoningEffort, refreshAndEnableSucceeded: true, defaultPreserved: true, ...metadata })
} catch (error) { evidence.error = error.message; console.error(error.message); process.exitCode = 1 }
finally {
  if (app) await Promise.race([app.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 8000))])
  if (processHandle?.exitCode === null) processHandle.kill()
  fs.writeFileSync(path.join(output, 'ui-result.json'), JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify(evidence))
  const resolved = path.resolve(temp)
  if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('oxlyc-workbuddy-inventory-ui-'))
    await fs.promises.rm(resolved, { recursive: true, force: true }).catch(() => {})
  process.exit(process.exitCode || 0)
}
