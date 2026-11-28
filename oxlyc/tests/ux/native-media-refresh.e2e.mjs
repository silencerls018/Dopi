// Exercise account switches after the production canvas has cached its model list.
// Isolated projects/catalog; native discovery is deterministic and no generation runs.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-media-refresh-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/native-media/refresh')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
global.__nativeMediaFuture=false;
const inv=require(${JSON.stringify(path.join(root, 'dist-electron/ai/nativeMedia/inventory.js'))});
inv.mediaEntry=()=>({hostExe:'native-test',installDir:'.'});inv.mediaLogin=async()=>({installed:true,loggedIn:true});inv.nativeVersion=async()=>'9.0.0';
inv.nativeMediaModels=async(p,k)=>k==='video'&&!['qoder','workbuddy'].includes(p)?[]:[{id:'default',name:'平台默认（跟随原生更新）',modes:k==='image'?(p==='qoder'?['text_to_image']:['text_to_image','image_edit']):['text_to_video','image_to_video']},...(global.__nativeMediaFuture&&p==='workbuddy'&&k==='image'?[{id:'future-image-v9',name:'未来图片模型 V9',modes:['text_to_image']}]:[])];
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,(...args)=>{
 if(/^oxlyc:(qoder|workbuddy|codex|antigravity)-agent:status$/.test(channel))return {installed:true,loggedIn:true,enabled:false,running:false,models:['auto'],model:'auto'};
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
let page
const errors = [], snapshots = {}
const labels = { qoder: 'Qoder', workbuddy: 'WorkBuddy', codex: 'Codex', antigravity: 'Antigravity' }
async function settings() {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: '账号登录', exact: true }).click()
}
async function closeSettings() {
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭', exact: true }).click()
}
async function switchImage(provider, checked) {
  await page.getByRole('tab', { name: labels[provider], exact: true }).click()
  const input = page.locator(`[data-native-media="${provider}"]`).getByLabel(`使用 ${provider} 生成图片`)
  await input.waitFor({ state: 'attached' })
  const id = await input.getAttribute('id')
  await page.waitForFunction(id => { const el = document.getElementById(id); return el && !el.disabled }, id)
  if (await input.isChecked() !== checked) await page.locator(`label[for="${id}"]`).click()
  await page.waitForFunction(({ id, checked }) => { const el = document.getElementById(id); return el?.checked === checked && !el.disabled }, { id, checked })
}
async function menu() {
  await page.locator('[data-node-id="media-refresh-node"]').getByRole('button', { name: '模型', exact: true }).click()
  await page.getByRole('option').first().waitFor()
  return page.getByRole('option').allTextContents()
}
try {
  page = await app.firstWindow(); page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    for (const provider of ['qoder', 'workbuddy', 'codex', 'antigravity']) await window.oxlycDesktop.nativeMedia.setEnabled(provider, 'image', provider === 'qoder')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const node = { id: 'media-refresh-node', kind: 'image', categoryId: 'shots', title: '账号开关刷新验收', position: { x: 250, y: 200 },
      size: { width: 420, height: 240 }, prompt: '保留节点、提示词和当前账号', references: [], history: [], status: 'idle',
      meta: { modelKey: 'qoder-native-image/default', vendor: 'qoder-native-image', modelVendor: 'qoder-native-image',
        nativeMedia: { provider: 'qoder', kind: 'image', model: 'default', modes: ['text_to_image'], available: true } } }
    window.oxlycDesktop.projects.create({ id: 'native-refresh', name: '媒体开关刷新验收', version: 2,
      payload: { generationCanvas: { nodes: [node], edges: [], groups: [], selectedNodeIds: [node.id] } } })
    location.hash = '/studio?projectId=native-refresh'
  })
  await page.reload()
  const node = page.locator('[data-node-id="media-refresh-node"]'); await node.waitFor(); await node.click()
  const preview = node.locator('.node-inline-composer__prompt-preview')
  if (await preview.count()) await preview.click()
  snapshots.before = await menu()
  assert(snapshots.before.some(label => label.includes('Qoder')))
  for (const label of ['WorkBuddy', 'Codex', 'Antigravity']) assert(!snapshots.before.some(text => text.includes(label)))
  await page.keyboard.press('Escape')
  await settings()
  for (const provider of ['workbuddy', 'codex', 'antigravity']) await switchImage(provider, true)
  await closeSettings()
  snapshots.enabled = await menu()
  for (const label of Object.values(labels)) assert(snapshots.enabled.some(text => text.includes(label)), `${label} missing after enable with a warm canvas cache`)
  await page.screenshot({ path: path.join(output, 'all-accounts.png') })
  await page.keyboard.press('Escape')
  await settings()
  for (const provider of ['workbuddy', 'codex', 'antigravity']) await switchImage(provider, false)
  await closeSettings()
  snapshots.disabled = await menu()
  for (const label of ['WorkBuddy', 'Codex', 'Antigravity']) assert(!snapshots.disabled.some(text => text.includes(label)), `${label} still shown after disable`)
  assert(snapshots.disabled.some(text => text.includes('Qoder')))
  await page.keyboard.press('Escape')
  await settings(); await switchImage('workbuddy', true)
  await app.evaluate(() => { global.__nativeMediaFuture = true })
  await page.locator('[data-native-media="workbuddy"]').getByRole('button', { name: '刷新媒体能力', exact: true }).click()
  await page.locator('[data-native-media="workbuddy"]').getByText(/未来图片模型 V9/).waitFor()
  await closeSettings()
  snapshots.refreshed = await menu()
  assert(snapshots.refreshed.some(text => text.includes('未来图片模型 V9')))
  await page.keyboard.press('Escape')
  assert.match(await node.getByRole('button', { name: '模型', exact: true }).textContent(), /Qoder/)
  assert.match(await node.innerText(), /保留节点、提示词和当前账号/)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, noGeneration: true, isolatedUserData: userData, snapshots, errors }, null, 2))
  console.log('PASS: warm canvas reflects all four account switches, disable, capability refresh and preserves the selected node')
} catch (error) {
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText().catch(() => '')) }
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), snapshots, errors, temp }, null, 2))
  throw error
} finally { await app.close() }
