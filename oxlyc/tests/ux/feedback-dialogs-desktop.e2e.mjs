// Production Electron acceptance in disposable project/settings roots. No model calls.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-feedback-'))
const output = path.join(root, '.artifacts/feedback-dialogs-desktop')
const userData = path.join(temp, 'user-data')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  "app.commandLine.appendSwitch('disable-background-timer-throttling');",
  "app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};",
  // E2E startup normally skips close confirmation; explicitly install the production handler.
  `app.on('browser-window-created',(_event,win)=>{win.hide();require(${JSON.stringify(path.join(root, 'dist-electron/windowCloseConfirmation.js'))}).installWindowCloseConfirmation(win);});`,
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:projects:save-async'&&globalThis.feedbackRejectSave)throw new Error('Simulated storage failure');",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  `return listener(...args);});require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
].join('\n'))
const env = {
  ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData,
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV']) delete env[key]
let app, page, manifest
const errors = []
const checks = []
async function launch() {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForURL(url => url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
}
async function openProject() {
  await page.evaluate(() => { location.hash = '/studio?projectId=feedback-check' })
  await page.reload()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  await page.waitForFunction(() => Boolean(window.__oxlycQueueStore))
}
function readSavedTitle() {
  return JSON.parse(fs.readFileSync(manifest, 'utf8')).payload.generationCanvas.nodes.find(node => node.id === 'feedback-node-1').title
}
async function waitForSavedTitle(title) {
  const deadline = Date.now() + 10000
  while (readSavedTitle() !== title && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100))
  assert.equal(readSavedTitle(), title)
}
async function setTheme(theme) {
  await page.evaluate(theme => {
    const el = document.documentElement
    el.dataset.theme = theme; el.dataset.oxlycColorScheme = theme
    el.setAttribute('data-mantine-color-scheme', theme); el.style.colorScheme = theme
  }, theme)
}
try {
  await launch()
  await page.evaluate(async () => {
    localStorage.setItem('__oxlycE2E', '1')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    await window.oxlycDesktop.projects.create({ id: 'feedback-check', name: '提示与保存验收', payload: {
      generationCanvas: { nodes: ['雨后庭院', '海边戏台', '人物近景', '环境空镜'].map((title, i) => ({
        id: `feedback-node-${i}`, kind: 'image', categoryId: 'shots', title,
        position: { x: 150 + i * 360, y: 160 }, size: { width: 320, height: 260 },
        prompt: '仅界面验收，不提交生成', references: [], history: [], status: 'idle', meta: {},
      })), edges: [], groups: [], selectedNodeIds: [] },
    } })
  })
  await openProject()
  const roots = fs.readdirSync(path.join(temp, 'projects'), { withFileTypes: true }).filter(item => item.isDirectory())
  manifest = roots.map(item => path.join(temp, 'projects', item.name, '.oxlyc', 'project.json')).find(file => fs.existsSync(file))
  assert.ok(manifest)

  await page.getByText('海边戏台', { exact: true }).click()
  const titleInput = page.locator('[data-node-id="feedback-node-1"] input').first()
  await titleInput.fill('自动保存已验证')
  await titleInput.press('Enter')
  // readAsync can already include the event tail; inspect the actual manifest on disk.
  await waitForSavedTitle('自动保存已验证')
  assert.ok(fs.existsSync(path.join(path.dirname(manifest), 'project.backup.json')))
  checks.push('autosave reaches disk and retains previous manifest backup')

  await page.evaluate(() => {
    const q = window.__oxlycQueueStore.getState()
    const id = q.enqueueBatch([['feedback-node-0', 'feedback-node-1', 'feedback-node-2', 'feedback-node-3']])
    q.markRunning(id, 'feedback-node-0')
    q.markRunning(id, 'feedback-node-1'); q.markSettled(id, 'feedback-node-1', 'success')
    q.markRunning(id, 'feedback-node-2'); q.markSettled(id, 'feedback-node-2', 'error', { error: '示例：服务暂时不可用，请稍后重试' })
  })
  await page.locator('[data-task-center-trigger]').click()
  const taskPanel = page.locator('[data-oxlyc-right-panel="tasks"]')
  await taskPanel.waitFor()
  assert.ok(await taskPanel.locator('.dot-matrix-icon').count() >= 8)
  for (const theme of ['dark', 'light']) {
    await setTheme(theme)
    await taskPanel.screenshot({ path: path.join(output, `tasks-${theme}.png`) })
  }
  await taskPanel.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await page.evaluate(() => window.__oxlycQueueStore.getState().entries.find(e => e.nodeId === 'feedback-node-3').state), 'cancelled')
  await page.keyboard.press('Escape')
  await taskPanel.waitFor({ state: 'hidden' })
  checks.push('task states, cancellation and Escape preserved in both themes')

  for (const theme of ['dark', 'light']) {
    await setTheme(theme)
    await page.evaluate(() => window.oxlycDesktop.window.close())
    const dialog = page.getByRole('dialog', { name: '关闭 Dopi？', exact: true })
    await dialog.waitFor()
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-confirm-dialog-cancel'))
    await dialog.getByText('提示与保存验收', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: '保存并关闭', exact: true }).waitFor()
    await dialog.locator('.window-close__art img').evaluate(img => img.decode())
    await page.screenshot({ path: path.join(output, `close-${theme}.png`) })
    await dialog.screenshot({ path: path.join(output, `close-${theme}-detail.png`) })
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
  checks.push('native close request uses shared dialog; Escape cancels without closing')

  await app.evaluate(() => { globalThis.feedbackRejectSave = true })
  await page.evaluate(() => window.oxlycDesktop.window.close())
  await page.locator('[data-confirm-dialog-confirm]').click()
  await page.locator('[data-project-save-state="error"]').first().waitFor({ state: 'attached' })
  await page.evaluate(() => window.oxlycDesktop.window.close())
  const retry = page.getByRole('dialog', { name: '关闭 Dopi？', exact: true })
  await retry.getByText('保存失败', { exact: true }).waitFor()
  await retry.getByRole('button', { name: '继续创作' }).click()
  await retry.waitFor({ state: 'hidden' })
  await app.evaluate(() => { globalThis.feedbackRejectSave = false })
  assert.equal(readSavedTitle(), '自动保存已验证')
  checks.push('failed save keeps the window open and permits a later retry')

  await page.getByText('自动保存已验证', { exact: true }).click()
  await titleInput.fill('关闭前最后一次编辑')
  // Opening the modal blurs the title editor; confirmation must save that last edit.
  await page.evaluate(() => window.oxlycDesktop.window.close())
  const confirm = page.locator('[data-confirm-dialog-confirm]')
  await confirm.waitFor()
  const closed = page.waitForEvent('close')
  await confirm.click()
  await closed
  assert.equal(readSavedTitle(), '关闭前最后一次编辑')
  checks.push('close confirmation flushes the title edit that was focused when close was requested')
  await app.close().catch(() => {})
  app = null
  await launch()
  await openProject()
  await page.getByText('关闭前最后一次编辑', { exact: true }).waitFor()
  checks.push('saved canvas restores after a real Electron restart')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, temp, manifest, checks, errors }, null, 2))
  console.log(JSON.stringify({ passed: true, output, checks, errors }))
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png'), timeout: 8000 }).catch(() => {})
  console.error('Evidence:', output, 'Isolated data:', temp)
  throw error
} finally {
  if (app) {
    await app.evaluate(({ BrowserWindow }) => { for (const win of BrowserWindow.getAllWindows()) win.removeAllListeners('close') }).catch(() => {})
    await app.close().catch(() => {})
  }
}
