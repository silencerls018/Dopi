// Production Electron acceptance in disposable projects/settings; no model calls.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url)
const root = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-stickers-'))
const output = path.join(root, '.artifacts/canvas-stickers'), userData = path.join(temp, 'user-data')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
let app, page
const errors = []
async function start() {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  page = await app.firstWindow(); page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  // firstWindow() can still point at the initial empty document on restart.
  await page.waitForURL(url => url.hash.startsWith('#/studio'), { waitUntil: 'load' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
}
const node = id => page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)
const stickers = id => node(id).locator('[data-sticker-id]')
const toggle = () => page.locator('[data-canvas-sticker-toggle]')
async function choose(kind) { await toggle().click(); await page.locator(`[data-sticker-choice="${kind}"]`).click() }
async function stamp(id, x, y) {
  const box = await node(id).boundingBox()
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y)
}
async function open() {
  await page.evaluate(() => { location.hash = '/studio?projectId=stickers-test' }); await page.reload()
  await node('first').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
}
async function waitSaved(expected) {
  const handle = await page.waitForFunction(count => {
    const record = window.oxlycDesktop.projects.read('stickers-test')
    return record.payload.generationCanvas.nodes.reduce((n, node) => n + (node.stickers?.length || 0), 0) === count ? record : false
  }, expected)
  const record = await handle.jsonValue(); await handle.dispose()
  return record
}
try {
  await start()
  const seeded = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const nodes = ['first', 'second'].map((id, index) => ({ id, kind: 'image', categoryId: 'shots', title: index ? '镜头 B · 待确认' : '镜头 A · 构图参考',
      position: { x: 120 + index * 450, y: 150 }, size: { width: 320, height: 220 }, prompt: '保留原始提示词', meta: {}, status: 'success',
      result: { id: `r-${id}`, type: 'image', url: `oxlyc-local://asset/stickers-test/assets/${id}.png`, createdAt: 100 } }))
    const record = await window.oxlycDesktop.projects.create({ id: 'stickers-test', name: '画布贴纸验收', version: 2,
      payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 220
    const ctx = canvas.getContext('2d')
    const images = []
    for (const [index, id] of ['first', 'second'].entries()) {
      const gradient = ctx.createLinearGradient(0, 0, 320, 220)
      gradient.addColorStop(0, index ? '#694d79' : '#236979'); gradient.addColorStop(1, index ? '#d1a27d' : '#99c6aa')
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, 320, 220)
      ctx.fillStyle = '#ffffff30'; ctx.beginPath(); ctx.arc(235, 64, 35, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = '#193b4b'; ctx.beginPath(); ctx.moveTo(0, 220); ctx.lineTo(120, 90); ctx.lineTo(240, 220); ctx.fill()
      ctx.fillStyle = '#142a3b'; ctx.beginPath(); ctx.moveTo(90, 220); ctx.lineTo(245, 120); ctx.lineTo(320, 220); ctx.fill()
      images.push({ id, png: canvas.toDataURL('image/png').split(',')[1] })
    }
    return { root: record.lastKnownRootPath, images }
  })
  fs.mkdirSync(path.join(seeded.root, 'assets'), { recursive: true })
  for (const { id, png } of seeded.images) fs.writeFileSync(path.join(seeded.root, 'assets', id + '.png'), Buffer.from(png, 'base64'))
  await open()
  await toggle().hover()
  await page.getByRole('tooltip').filter({ hasText: '选择贴纸后可连续盖章' }).waitFor()
  const settingsBox = await page.getByRole('button', { name: '画布生成设定', exact: true }).boundingBox()
  const toggleBox = await toggle().boundingBox()
  assert.ok(toggleBox.x > settingsBox.x && Math.abs(toggleBox.y - settingsBox.y) < 5, 'Sticker button follows settings')
  await toggle().click()
  assert.equal(await page.locator('[data-sticker-choice]').count(), 12)
  await page.locator('[data-sticker-choice] img').evaluateAll(images => Promise.all(images.map(image => image.decode())))
  await page.screenshot({ path: path.join(output, 'picker-dark.png') })
  await page.locator('[data-sticker-choice="star"]').click()
  assert.equal(await toggle().getAttribute('aria-pressed'), 'true')
  assert.equal(await toggle().locator('.canvas-sticker-toggle__frame').first().evaluate(el => getComputedStyle(el).animationName), 'canvas-sticker-reel')
  assert.match(await node('first').evaluate(el => getComputedStyle(el).cursor), /data:image\/svg\+xml/)
  const canvasCursor = await node('first').evaluate(el => getComputedStyle(el).cursor)
  const cursorMismatches = await node('first').evaluate((el, expected) => [...el.querySelectorAll('*')]
    .filter(child => child.getBoundingClientRect().width && getComputedStyle(child).cursor !== expected)
    .map(child => ({ tag: child.tagName, className: child.getAttribute('class'), cursor: getComputedStyle(child).cursor })), canvasCursor)
  assert.deepEqual(cursorMismatches, [], 'Media, buttons, text and handles all keep the stamp cursor')
  await toggle().hover()
  assert.notEqual(await toggle().evaluate(el => getComputedStyle(el).cursor), canvasCursor, 'Leaving the canvas restores the ordinary cursor')
  assert.equal(await toggle().getAttribute('aria-pressed'), 'true', 'Leaving the canvas does not cancel stamping')
  await node('first').hover()
  assert.equal(await node('first').evaluate(el => getComputedStyle(el).cursor), canvasCursor, 'Returning to the canvas keeps the stamp cursor')
  await stamp('first', .3, .35)
  assert.equal(await stickers('first').first().locator('.canvas-sticker-art').evaluate(el => getComputedStyle(el).animationName), 'canvas-sticker-press')
  assert.equal(await stickers('first').first().locator('.canvas-node-sticker__burst i').count(), 4)
  await stamp('first', .7, .65); await stamp('second', .5, .5)
  assert.equal(await stickers('first').count(), 2); assert.equal(await stickers('second').count(), 1)
  assert.equal(await toggle().getAttribute('aria-pressed'), 'true', 'Continuous stamps require no modifier')
  await page.screenshot({ path: path.join(output, 'stamping-dark.png') })
  const stageBox = await page.locator('.generation-canvas-v2__stage').boundingBox()
  const blank = { x: stageBox.x + stageBox.width - 60, y: stageBox.y + stageBox.height - 140 }
  await node('first').hover(); await page.mouse.down({ button: 'right' })
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false', 'Right-down on a node exits immediately')
  await page.mouse.up({ button: 'right' })
  assert.equal(await page.locator('.generation-canvas-v2__context-node-menu').count(), 0, 'Exit gesture must not open a menu')
  assert.notEqual(await node('first').evaluate(el => getComputedStyle(el).cursor), canvasCursor)
  await choose('flag'); await page.mouse.click(blank.x, blank.y, { button: 'right' })
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false', 'Right-click on blank canvas also exits')
  assert.equal(await page.locator('.generation-canvas-v2__context-node-menu').count(), 0)
  await page.mouse.click(blank.x, blank.y, { button: 'right' })
  await page.locator('.generation-canvas-v2__context-node-menu').waitFor()
  await page.keyboard.press('Escape')
  await choose('star')
  await page.keyboard.press('Escape')
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false', 'Esc still exits')
  await choose('flag')
  await page.locator('.canvas-category-strip [data-category-id="cast"]').click()
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false', 'Changing category cancels stamping')
  await page.locator('.canvas-category-strip [data-category-id="shots"]').click()
  await node('first').waitFor()
  assert.equal(await stickers('first').count(), 2)
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('[data-sticker-mode="true"]').count(), 0)
  const firstBefore = await node('first').boundingBox()
  const sticker = stickers('first').first(), before = await sticker.boundingBox()
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2); await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 + 48, before.y + before.height / 2 + 30, { steps: 8 }); await page.mouse.up()
  const moved = await sticker.boundingBox()
  assert.ok(Math.abs(moved.x - before.x - 48) < 2 && Math.abs(moved.y - before.y - 30) < 2)
  assert.deepEqual(await node('first').boundingBox(), firstBefore, 'Moving a sticker does not move its owner')
  await page.keyboard.press('Control+z')
  assert.ok(Math.abs((await sticker.boundingBox()).x - before.x) < 2)
  await page.keyboard.press('Control+Shift+z')
  assert.ok(Math.abs((await sticker.boundingBox()).x - moved.x) < 2)
  await sticker.locator('.canvas-node-sticker__stamp').focus(); await page.keyboard.press('Delete')
  assert.equal(await stickers('first').count(), 1); assert.equal(await node('first').count(), 1)
  await page.keyboard.press('Control+z'); assert.equal(await stickers('first').count(), 2)
  await stickers('second').first().hover()
  await stickers('second').getByRole('button', { name: '删除贴纸', exact: true }).click()
  assert.equal(await stickers('second').count(), 0); assert.equal(await node('second').count(), 1)
  await choose('heart'); await stamp('second', .65, .4); await toggle().click()
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false', 'Clicking the active button exits')
  // Actual node drag: nested decorations must follow even before persistence commits.
  const ownerBefore = await node('second').boundingBox(), attachedBefore = await stickers('second').first().boundingBox()
  await page.mouse.move(ownerBefore.x + ownerBefore.width * .25, ownerBefore.y + ownerBefore.height * .65); await page.mouse.down()
  await page.mouse.move(ownerBefore.x + ownerBefore.width * .25 + 42, ownerBefore.y + ownerBefore.height * .65 + 24, { steps: 10 })
  await page.waitForTimeout(60)
  const ownerDuring = await node('second').boundingBox(), attachedDuring = await stickers('second').first().boundingBox()
  assert.ok(ownerDuring.x - ownerBefore.x > 35, 'Node actually moved')
  assert.ok(Math.abs((ownerDuring.x - ownerBefore.x) - (attachedDuring.x - attachedBefore.x)) < 2, 'Sticker follows live drag')
  await page.mouse.up()
  const record = await waitSaved(3)
  for (const owner of record.payload.generationCanvas.nodes) for (const sticker of owner.stickers || []) {
    assert.ok(Number.isFinite(sticker.rotation) && Math.abs(sticker.rotation) <= 15, 'Saved rotation stays upright')
  }
  assert.equal(record.payload.generationCanvas.nodes.find(n => n.id === 'first').prompt, '保留原始提示词')
  await choose('question'); await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false', 'Lost focus cancels mode')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await choose('approved')
  assert.equal(await toggle().locator('.canvas-sticker-toggle__frame').first().evaluate(el => getComputedStyle(el).animationName), 'none')
  await page.keyboard.press('Escape')
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; document.documentElement.dataset.oxlycColorScheme = 'light'; document.documentElement.setAttribute('data-mantine-color-scheme', 'light') })
  await toggle().click(); await page.screenshot({ path: path.join(output, 'picker-light.png') }); await page.keyboard.press('Escape')
  await app.close(); app = null
  await start(); await open()
  assert.equal(await stickers('first').count(), 2); assert.equal(await stickers('second').count(), 1)
  assert.equal(await toggle().getAttribute('aria-pressed'), 'false', 'Stamp mode is session-only')
  assert.equal(await page.locator('[data-sticker-fresh="true"]').count(), 0, 'Restored stickers do not replay placement animation')
  const restored = await waitSaved(3)
  for (const id of ['first', 'second']) assert.deepEqual(restored.payload.generationCanvas.nodes.find(n => n.id === id).stickers, record.payload.generationCanvas.nodes.find(n => n.id === id).stickers)
  await page.screenshot({ path: path.join(output, 'persisted.png') })
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, errors, temp, checks: ['picker', 'button placement', 'continuous stamping', 'cursor on all node descendants and canvas re-entry', 'right-click exit on node and blank canvas', 'normal context menu restored', 'upright random rotation persisted', 'placement animation and sparks', 'no animation on reload', 'animated active button', 'Esc', 'category switching', 'toggle exit', 'move sticker', 'delete sticker', 'undo/redo', 'live node drag', 'blur', 'reduced motion', 'restart persistence'] }, null, 2))
  console.log('PASS: canvas stickers production Electron acceptance; evidence ' + output)
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally { if (app) await app.close() }
