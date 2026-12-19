// Real Electron with disposable disk roots and controllable save IPC. No model calls.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-save-status-'))
const output = path.join(root, '.artifacts/project-save-status-desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};app.on('browser-window-created',(_e,win)=>win.hide());",
  'globalThis.saveGate={fail:false,delay:0,attempts:0};',
  'globalThis.renameCalls=0;',
  `const {withProjectOperation}=require(${JSON.stringify(path.join(root, 'dist-electron/projects/projectResetGuard.js'))});`,
  'globalThis.startBackgroundRead=()=>{globalThis.readDone=withProjectOperation("save-status-check",()=>new Promise(resolve=>{globalThis.finishBackgroundRead=resolve}));};',
  `const activity=require(${JSON.stringify(path.join(root, 'dist-electron/ai/nativeCanvas/activity.js'))});`,
  'const actualHasWork=activity.hasNativeCanvasWork;activity.hasNativeCanvasWork=(id)=>{const busy=actualHasWork(id);if(busy&&id==="save-status-check")globalThis.sawBusy?.();return busy;};',
  'globalThis.startCanvasWork=()=>{globalThis.busyObserved=new Promise(resolve=>{globalThis.sawBusy=resolve});globalThis.finishCanvasWork=activity.registerNativeCanvasWork("test-run","save-status-check",()=>{throw Error("active work was interrupted")});};',
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:projects:save-async'){const gate=globalThis.saveGate;gate.attempts++;if(gate.delay)await new Promise(r=>setTimeout(r,gate.delay));if(gate.fail)throw new Error('验收模拟：磁盘空间不足');}",
  "if(channel==='oxlyc:projects:rename')globalThis.renameCalls++;",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  `return listener(...args);});require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
].join('\n'))
const userData = path.join(temp, 'user-data')
const env = {
  ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData,
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV']) delete env[key]
let app, page, manifest
const errors = [], checks = []
const indicator = () => page.locator('[data-project-save-state]')
const state = async (phase) => { await page.locator(`[data-project-save-state="${phase}"]`).waitFor() }
const readTitle = () => JSON.parse(fs.readFileSync(manifest, 'utf8')).payload.generationCanvas.nodes.find(n => n.id === 'save-node').title
async function rename(from, to) {
  await page.locator('[data-node-id="save-node"]').getByText(from, { exact: true }).click()
  const input = page.locator('[data-node-id="save-node"] input').first()
  await input.fill(to); await input.press('Enter')
}
async function setTheme(theme) {
  await page.evaluate(theme => {
    const el = document.documentElement
    el.dataset.theme = theme; el.dataset.oxlycColorScheme = theme
    el.setAttribute('data-mantine-color-scheme', theme); el.style.colorScheme = theme
  }, theme)
}
async function capture(name) {
  await page.locator('.workbench-windowbar').screenshot({ path: path.join(output, `${name}-bar.png`) })
  await indicator().locator('..').screenshot({ path: path.join(output, `${name}-detail.png`) })
  await page.screenshot({ path: path.join(output, `${name}.png`) })
}
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  page = await app.firstWindow(); page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForURL(url => url.protocol === 'file:' && url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
  await page.evaluate(async () => {
    localStorage.setItem('__oxlycE2E', '1'); localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    await window.oxlycDesktop.projects.create({ id: 'save-status-check', name: '雨夜剧场', payload: {
      generationCanvas: { nodes: [{ id: 'save-node', kind: 'image', categoryId: 'shots', title: '雨夜剧场',
        position: { x: 300, y: 160 }, size: { width: 320, height: 260 },
        prompt: '仅界面验收，不提交生成', references: [], history: [], status: 'idle', meta: {} }], edges: [], groups: [], selectedNodeIds: [] },
    } })
    location.hash = '/studio?projectId=save-status-check'
  })
  await page.reload()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  await state('saved')
  const scroll = await page.evaluate(async () => {
    const root = document.getElementById('root')
    const top = root.getBoundingClientRect().top
    const input = document.createElement('input')
    input.style.cssText = 'position:absolute;top:calc(100vh + 650px);left:10px'
    document.body.append(input)
    try {
      input.focus()
      input.scrollIntoView({ block: 'end' })
      await new Promise(resolve => requestAnimationFrame(resolve))
      return {
        overflow: getComputedStyle(document.body).overflow,
        pageOffset: window.scrollY,
        rootShift: root.getBoundingClientRect().top - top,
      }
    } finally { input.remove() }
  })
  assert.deepEqual(scroll, { overflow: 'clip', pageOffset: 0, rootShift: 0 })
  checks.push('off-screen focus and scrollIntoView leave the canvas and window bar in place')
  const roots = fs.readdirSync(path.join(temp, 'projects'), { withFileTypes: true }).filter(item => item.isDirectory())
  manifest = roots.map(item => path.join(temp, 'projects', item.name, '.oxlyc', 'project.json')).find(file => fs.existsSync(file))
  assert.ok(manifest)
  await app.evaluate(() => { globalThis.saveGate.delay = 1500 })
  await rename('雨夜剧场', '雨夜剧场 · 已落盘')
  await state('pending')
  await state('saving')
  assert.equal(readTitle(), '雨夜剧场')
  await capture('saving-dark')
  await state('saved')
  assert.equal(readTitle(), '雨夜剧场 · 已落盘')
  assert.ok(fs.existsSync(path.join(path.dirname(manifest), 'project.backup.json')))
  await page.waitForFunction(() => /\d+ 秒前已保存/.test(document.querySelector('[data-project-save-state]')?.textContent || ''))
  await capture('saved-dark')
  checks.push('pending -> saving -> saved follows the real disk receipt; relative seconds update without editing')

  await app.evaluate(() => { globalThis.saveGate.delay = 0; globalThis.saveGate.fail = true })
  await rename('雨夜剧场 · 已落盘', '雨夜剧场 · 失败后待重试')
  await state('error')
  assert.equal(readTitle(), '雨夜剧场 · 已落盘')
  assert.match(await indicator().innerText(), /保存失败 · 重试/)
  assert.equal(await page.getByText('项目保存失败，请保留当前窗口。可在顶栏保存状态处重试。', { exact: true }).count(), 1)
  await indicator().hover()
  await page.getByRole('tooltip').filter({ hasText: '磁盘空间不足' }).waitFor()
  for (const theme of ['dark', 'light']) {
    await setTheme(theme)
    await capture(`failed-${theme}`)
  }
  const bounds = await page.viewportSize()
  await page.setViewportSize({ width: 800, height: 650 })
  assert.equal(await indicator().locator('.project-save-indicator__label').isVisible(), true)
  const bar = page.locator('.workbench-windowbar')
  assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth))
  await capture('failed-narrow')
  checks.push('failed write leaves disk unchanged; persistent error, error details and retry remain accessible in both themes and at 800px')
  await app.evaluate(() => { globalThis.saveGate.fail = false; globalThis.saveGate.delay = 800 })
  await indicator().click()
  await state('saving'); await state('saved')
  assert.equal(readTitle(), '雨夜剧场 · 失败后待重试')
  await page.getByText('项目保存失败，请保留当前窗口。可在顶栏保存状态处重试。', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await indicator().locator('.project-save-indicator__label').isVisible(), false)
  await indicator().evaluate(el => el.blur())
  await indicator().focus()
  await page.getByRole('tooltip').filter({ hasText: '上次成功保存' }).waitFor()
  checks.push('clicking Retry saves the latest edit to disk; compact normal state retains a keyboard-accessible timestamp')
  await page.setViewportSize(bounds || { width: 1440, height: 900 })
  await capture('saved-light')
  const oldRoot = path.dirname(path.dirname(manifest))
  const firstName = '雨夜剧场 第二季 初稿'
  const fullName = '雨夜剧场 第二季'
  const newRoot = path.join(path.dirname(oldRoot), fullName)
  const sample = 'assets/imported/fixture.png'
  const source = fs.readFileSync(path.join(root, 'tests/ux/fixtures/reference-a.png'))
  fs.writeFileSync(path.join(oldRoot, sample), source)
  const idleBot = path.join(oldRoot, '.oxlyc/hermes-bots-native/profiles/gaffer/runtime')
  fs.mkdirSync(idleBot, { recursive: true })
  fs.writeFileSync(path.join(idleBot, 'active_sessions.json'), '\uFEFF[]', 'utf8')
  const projectTitle = bar.getByRole('button', { name: /重命名/ })
  const editProject = () => projectTitle.click()
  const titleInput = bar.getByRole('textbox')
  await editProject()
  await titleInput.fill('撤销改名')
  await titleInput.press('Escape')
  assert.equal(await app.evaluate(() => globalThis.renameCalls), 0)
  await editProject()
  await titleInput.fill(firstName)
  await titleInput.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await titleInput.inputValue(), firstName)
  assert.equal(await app.evaluate(() => globalThis.renameCalls), 0)
  await app.evaluate(() => {
    // Passive BOT routing holds this same project guard while reading its work state.
    globalThis.startBackgroundRead()
    globalThis.saveGate.delay = 0
  })
  await titleInput.press('Enter')
  const pendingNode = '改名等待期间编辑的镜头'
  try {
    assert.equal(await projectTitle.innerText(), firstName)
    await editProject()
    assert.equal(await titleInput.inputValue(), firstName)
    await titleInput.fill(fullName)
    await titleInput.press('Enter')
    assert.equal(await projectTitle.innerText(), fullName)
    await rename('雨夜剧场 · 失败后待重试', pendingNode)
    await state('pending')
    await state('saved')
    assert.equal(readTitle(), pendingNode)
    assert.ok(fs.existsSync(oldRoot))
    assert.equal(fs.existsSync(newRoot), false)
    assert.equal(fs.existsSync(path.join(path.dirname(oldRoot), firstName)), false)
    assert.equal(await projectTitle.innerText(), fullName)
    assert.equal(await page.getByText(/项目文件夹正在执行任务|后台会话仍在使用项目文件夹/).count(), 0)
  } finally {
    await app.evaluate(async () => { globalThis.finishBackgroundRead(); await globalThis.readDone })
  }
  await projectTitle.and(bar.locator('[aria-busy="false"]')).filter({ hasText: fullName }).waitFor()
  await state('saved')
  assert.equal(fs.existsSync(oldRoot), false)
  manifest = path.join(newRoot, '.oxlyc', 'project.json')
  assert.equal(readTitle(), pendingNode)
  const media = await page.evaluate(async () => Array.from(new Uint8Array(await (await fetch(
    'oxlyc-local://asset/save-status-check/assets/imported/fixture.png'
  )).arrayBuffer())))
  assert.deepEqual(Buffer.from(media), source)
  await page.reload()
  await bar.getByRole('button', { name: /重命名.*雨夜剧场 第二季/ }).waitFor()
  assert.equal(readTitle(), pendingNode)
  checks.push('during a real pending project operation, two consecutive title edits stay responsive and node changes reach disk; the latest title moves the folder automatically, preserves media and survives reload')
  const finalName = '雨夜剧场 定稿'
  await app.evaluate(() => globalThis.startCanvasWork())
  try {
    await editProject()
    await titleInput.fill(finalName)
    await titleInput.press('Enter')
    await app.evaluate(() => Promise.race([globalThis.busyObserved, new Promise((_, reject) =>
      setTimeout(() => reject(Error('rename did not observe the registered canvas job')), 5000))]))
    await projectTitle.and(bar.locator('[aria-busy="true"]')).filter({ hasText: finalName }).waitFor()
    assert.ok(fs.existsSync(manifest))
    assert.equal(await page.getByText(/项目文件夹正在执行任务|后台会话仍在使用项目文件夹/).count(), 0)
  } finally { await app.evaluate(() => globalThis.finishCanvasWork()) }
  await projectTitle.and(bar.locator('[aria-busy="false"]')).filter({ hasText: finalName }).waitFor()
  assert.equal(fs.existsSync(newRoot), false)
  const finalRoot = path.join(path.dirname(oldRoot), finalName)
  manifest = path.join(finalRoot, '.oxlyc', 'project.json')
  assert.equal(readTitle(), pendingNode)
  assert.deepEqual(fs.readFileSync(path.join(finalRoot, sample)), source)
  checks.push('an active canvas job finishes normally; the displayed name and actual folder converge without retyping')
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
