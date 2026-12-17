// Isolated profiles, real main/preload/renderer and verified DeepFilterNet3 weights.
// Reuse the same offline fixture as audio-cleanup-desktop.e2e.mjs.
import { _electron as electron, expect } from 'playwright/test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-audio-settings-'))
const out = path.join(root, '.artifacts/audio-model-settings')
fs.mkdirSync(out, { recursive: true })
const chosen = fs.mkdtempSync(path.join(out, '模型文件夹-'))
const user = path.join(temp, 'user')
const id = 'DeepFilterNet3-c94d91f70911'
const weights = path.join(process.env.OXLYC_TEST_AUDIO_MODELS || path.join(root, '.tmp/audio-check/audio-models'), id)
assert.ok(fs.existsSync(path.join(weights, 'enc.onnx')))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,net,dialog,BrowserWindow}=require('electron')
const fs=require('node:fs'), path=require('node:path')
app.setAppPath(${JSON.stringify(root)})
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
BrowserWindow.prototype.show=function(){}
app.on('browser-window-created',(_,win)=>win.hide())
dialog.showOpenDialog=async()=>({canceled:false,filePaths:[${JSON.stringify(chosen)}]})
globalThis.audioRequests=[]
const fetch=net.fetch.bind(net)
net.fetch=async(url,...args)=>{
  if(!String(url).includes('DeepFilterNet')) return fetch(url,...args)
  globalThis.audioRequests.push(url)
  if(new URL(url).hostname!=='modelscope.cn')throw Error('Unexpected mirror')
  return new Response(fs.readFileSync(path.join(${JSON.stringify(weights)},path.basename(url))))
}
require(${JSON.stringify(path.join(root,'dist-electron/main.js'))})
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: user, OXLYC_SETTINGS_DIR: user, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe') }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(15000)
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    const record = await window.oxlycDesktop.projects.create({ name: '模型管理验收', version: 2, payload: {} })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=' + record.id
  })
  const block = page.locator('[data-audio-models]')
  const button = name => block.getByRole('button', { name, exact: true })
  const row = block.locator('[data-model-id=noise]')
  const location = block.locator('[data-model-path]')
  const open = async () => {
    await page.reload()
    await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
    await page.getByRole('button', { name: '设置', exact: true }).first().click()
    await page.getByRole('tab', { name: '文件与保存', exact: true }).click()
    await block.locator('summary').click()
    await expect(block.locator('[data-model-id]')).toHaveCount(6)
  }
  await open()
  const initial = path.join(user, 'models/audio'), dest = path.join(chosen, 'Dopi/models/audio')
  await expect(location).toHaveText(initial)
  assert.equal(await app.evaluate(() => globalThis.audioRequests.length), 0)
  await row.getByText('下载', { exact: true }).click()
  await expect(row.getByText('移除', { exact: true })).toBeEnabled()
  await expect(block).toContainText('已下载 1 / 6')
  fs.writeFileSync(path.join(initial, id, 'unrelated.wav'), 'keep')
  await button('更改位置').click()
  await expect(location).toHaveText(dest)
  assert.deepEqual(fs.readdirSync(path.join(initial, id)), ['unrelated.wav'])
  assert.equal(fs.readdirSync(path.join(dest, id)).length, 3)
  await open()
  await expect(location).toHaveText(dest)
  await expect(block).toContainText('已下载 1 / 6')
  await block.screenshot({ path: path.join(out, 'settings.png') })
  await button('恢复默认位置').click()
  await expect(location).toHaveText(initial)
  assert.equal(fs.existsSync(path.join(dest, id)), false)
  await row.getByText('移除', { exact: true }).click()
  await button('取消').click()
  assert.equal(fs.existsSync(path.join(initial, id, 'enc.onnx')), true)
  await row.getByText('移除', { exact: true }).click()
  await button('确认移除').click()
  await expect(block).toContainText('已下载 0 / 6')
  assert.equal(fs.readFileSync(path.join(initial, id, 'unrelated.wav'), 'utf8'), 'keep')
  assert.equal(await app.evaluate(() => globalThis.audioRequests.length), 3)
  assert.deepEqual(errors, [])
  console.log('PASS: no eager download, verified prefetch, relocate, reload, reset, cancel and remove')
} catch (error) {
  const page = app.windows()[0]
  if (page) console.error((await page.locator('body').innerText().catch(() => '')).slice(-1200))
  throw error
} finally { await app.close() }
