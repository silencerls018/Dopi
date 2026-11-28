// Isolated real Electron renderer/preload/IPC/settings; native login is stubbed.
// No model generation, credential reads, or changes to the user's running app.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-account-network-ui-'))
const userData = path.join(temp, 'data'), output = path.join(root, '.artifacts/native-account-network')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,(...args)=>{
 if(/^oxlyc:(qoder|workbuddy|codex|antigravity)-agent:status$/.test(channel))return {installed:false,loggedIn:false,enabled:false,running:false,models:[],model:''};
 if(channel==='oxlyc:native-media:status')return {provider:args[1],version:'',capabilities:[]};
 if(channel==='oxlyc:native-account-network:set'&&global.__rejectNetwork){global.__rejectNetwork=false;throw new Error('fixture save rejected')}
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
global.__accountNetwork=require(${JSON.stringify(path.join(root, 'dist-electron/ai/nativeAccountNetwork.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'missing-python.exe') }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
let app, page
const errors = []
async function start(createProject = false) {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env, timeout: 60000 })
  page = await app.firstWindow(); page.setDefaultTimeout(30000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  if (createProject) await page.evaluate(() => window.oxlycDesktop.projects.create({ name: '账号网络开关验证' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: '账号登录', exact: true }).click()
}
const providers = [['qoder', 'Qoder'], ['workbuddy', 'WorkBuddy'], ['codex', 'Codex'], ['antigravity', 'Antigravity']]
async function select(provider, name) {
  await page.locator('[data-account-login-settings]').getByRole('tab', { name, exact: true }).click()
  const panel = page.locator(`[data-account-panel="${provider}"]`)
  const input = panel.getByLabel(`${name} 跟随全局代理`, { exact: true })
  const id = await input.getAttribute('id')
  await page.waitForFunction(id => { const el = document.getElementById(id); return el && !el.disabled }, id)
  return { panel, input, id }
}
async function toggle(input, id, checked) {
  if (await input.isChecked() !== checked) await page.locator(`label[for="${id}"]`).click()
  await page.waitForFunction(({ id, checked }) => { const el = document.getElementById(id); return el && !el.disabled && el.checked === checked }, { id, checked })
}
try {
  await start(true)
  const initial = JSON.parse(fs.readFileSync(path.join(userData, 'native-account-network.json'), 'utf8'))
  assert.deepEqual(initial, { qoder: true, workbuddy: false, codex: true, antigravity: true })
  await page.evaluate(() => window.oxlycDesktop.proxy.set({ mode: 'custom', customUrl: 'http://127.0.0.1:8765' }))
  for (const [provider, name] of providers) {
    const { panel, input, id } = await select(provider, name)
    assert.equal(await panel.getByLabel(`启用 ${name}`, { exact: true }).isDisabled(), false, 'Enable can prepare a missing CLI while network preferences remain editable')
    await toggle(input, id, true)
    const route = await app.evaluate((_electron, provider) => global.__accountNetwork.buildNativeAccountEnv(provider).HTTPS_PROXY, provider)
    assert.equal(route, 'http://127.0.0.1:8765')
    await toggle(input, id, false)
    const direct = await app.evaluate((_electron, provider) => {
      const env = global.__accountNetwork.buildNativeAccountEnv(provider)
      return { proxy: env.HTTPS_PROXY || '', bypass: env.NO_PROXY }
    }, provider)
    assert.deepEqual(direct, { proxy: '', bypass: '*' })
  }
  const { panel, input, id } = await select('workbuddy', 'WorkBuddy')
  const enableBounds = await panel.getByLabel('启用 WorkBuddy', { exact: true }).boundingBox()
  const proxyBounds = await input.boundingBox()
  assert(proxyBounds.y > enableBounds.y + enableBounds.height, 'Proxy switch is below Enable')
  await app.evaluate(() => { global.__rejectNetwork = true })
  await page.locator(`label[for="${id}"]`).click()
  await panel.getByText('网络设置保存或读取失败，点击重试', { exact: true }).waitFor()
  assert.equal(await input.isChecked(), false, 'A failed save restores the confirmed value')
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'native-account-network.json'), 'utf8')).workbuddy, false)
  await panel.getByText('网络设置保存或读取失败，点击重试', { exact: true }).click()
  await panel.screenshot({ path: path.join(output, 'workbuddy-switch.png') })
  await page.screenshot({ path: path.join(output, 'settings.png') })
  const snapshot = fs.readFileSync(path.join(userData, 'native-account-network.json'), 'utf8')
  await page.evaluate(async () => {
    try { await window.oxlycDesktop.nativeAccountNetwork.set('invalid', true); throw new Error('accepted') }
    catch (error) { if (error.message === 'accepted') throw error }
  })
  assert.equal(fs.readFileSync(path.join(userData, 'native-account-network.json'), 'utf8'), snapshot)
  await app.close(); app = null
  await start()
  for (const [provider, name] of providers) {
    const { input } = await select(provider, name)
    assert.equal(await input.isChecked(), false, `${provider} persists across restart`)
  }
  const global = await page.evaluate(() => window.oxlycDesktop.proxy.get())
  assert.equal(global.status.customUrl, 'http://127.0.0.1:8765')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, isolatedSettings: userData,
    providers: providers.map(([id]) => id), persistence: true, failedSaveRollback: true, globalUnchanged: true,
    nativeLogin: 'stubbed', generationRequests: 0, errors }, null, 2))
  console.log('PASS account network switches, IPC, child environments, rollback and restart persistence')
} catch (error) {
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText().catch(() => '')) }
  throw error
} finally { if (app) await app.close() }
