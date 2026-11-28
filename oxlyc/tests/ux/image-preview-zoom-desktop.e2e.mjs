// Production renderer + real Electron main/preload, disposable project and original local PNGs.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-image-zoom-'))
const output = path.join(root, '.artifacts/image-preview-zoom')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "global.__previewShow=BrowserWindow.prototype.show;BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.webContents.setBackgroundThrottling(false);win.hide()});",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  `return listener(...args);});require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_RENDERER_URL: pathToFileURL(path.resolve(process.env.OXLYC_IMAGE_PREVIEW_BUILD_DIR || '.artifacts/image-preview-build/dist', 'index.html')).href }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
const checks = [], errors = []
try {
  page = await app.firstWindow(); page.setDefaultTimeout(15000)
  // Hidden Electron windows can pause CSS transitions; assert their final states deterministically.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
  const seeded = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const url = name => `oxlyc-local://asset/image-zoom/assets/${name}.png`
    const nodes = [{ id: 'image', kind: 'image', categoryId: 'shots', title: '原图细节检查', position: { x: 180, y: 180 }, size: { width: 480, height: 300 },
      status: 'success', result: { id: 'large', type: 'image', url: url('large'), thumbnailUrl: url('thumb'), createdAt: 200 },
      history: [{ id: 'portrait', type: 'image', url: url('portrait'), createdAt: 100 }] },
    { id: 'small', kind: 'image', categoryId: 'shots', title: '小图检查', position: { x: 760, y: 180 }, size: { width: 320, height: 200 },
      status: 'success', result: { id: 'small', type: 'image', url: url('small'), createdAt: 300 } }]
    const record = await window.oxlycDesktop.projects.create({ id: 'image-zoom', name: '图片缩放隔离验收', version: 2,
      payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
    const images = {}
    for (const [name, width, height] of [['large', 3200, 2000], ['portrait', 1000, 4000], ['small', 160, 100], ['thumb', 80, 50]]) {
      const c = document.createElement('canvas'); c.width = width; c.height = height
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#d8cfb9'; ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = '#48776e'; ctx.fillRect(width * .5, 0, width * .5, height)
      ctx.strokeStyle = '#213a3f'; ctx.lineWidth = 2
      for (let x = 0; x < width; x += 80) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke() }
      for (let y = 0; y < height; y += 80) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke() }
      ctx.fillStyle = '#fbe1b2'; ctx.fillRect(width * .66, height * .35, Math.min(320, width * .25), Math.min(240, height * .3))
      ctx.fillStyle = '#213a3f'; ctx.font = '28px sans-serif'; ctx.fillText('DETAIL 0123456789', width * .66 + 16, height * .35 + 60)
      images[name] = c.toDataURL('image/png').split(',')[1]
    }
    return { root: record.lastKnownRootPath, images }
  })
  fs.mkdirSync(path.join(seeded.root, 'assets'), { recursive: true })
  for (const [name, png] of Object.entries(seeded.images)) fs.writeFileSync(path.join(seeded.root, 'assets', `${name}.png`), Buffer.from(png, 'base64'))
  await page.evaluate(() => { location.hash = '/studio?projectId=image-zoom' }); await page.reload()
  await page.locator('[data-node-id="image"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.unmaximize(); w.setSize(1440, 1000) })
  await page.waitForTimeout(300)
  const dialog = page.locator('.image-preview-dialog'), img = dialog.locator('img')
  const camera = world => world.evaluate(el => getComputedStyle(el).transform)
  const mainWorld = page.locator('.generation-canvas-v2__canvas')
  const state = () => img.evaluate(el => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height, naturalWidth: el.naturalWidth, naturalHeight: el.naturalHeight, src: el.currentSrc, dpr: devicePixelRatio }
  })
  const open = async locator => {
    await locator.hover(); await page.keyboard.press('Space'); await dialog.waitFor()
    await page.waitForFunction(() => document.querySelector('.image-preview-dialog img')?.naturalWidth > 0)
    await page.waitForTimeout(80)
  }
  const close = async key => { await page.keyboard.press(key); await dialog.waitFor({ state: 'detached' }) }
  async function checkPreview(locator, world, label) {
    const positionBefore = await locator.evaluate(el => ({ left: el.style.left, top: el.style.top, selected: el.getAttribute('data-selected') }))
    await open(locator)
    const canvasBefore = await camera(world), mainBefore = await camera(mainWorld)
    const fit = await state()
    assert.equal(fit.naturalWidth, 3200, label + ' decodes original rather than thumbnail')
    assert.ok(!fit.src.includes('thumb'))
    assert.ok(fit.width < fit.naturalWidth / fit.dpr)
    const anchor = { x: fit.x + fit.width * .72, y: fit.y + fit.height * .48 }
    await page.mouse.move(anchor.x, anchor.y); await page.mouse.wheel(0, -160)
    await page.waitForFunction(width => document.querySelector('.image-preview-dialog img').getBoundingClientRect().width > width * 1.2, fit.width)
    const zoomed = await state()
    // Windows input is rounded to device pixels, so allow less than one CSS pixel of drift.
    assert.ok(Math.abs(anchor.x - zoomed.x - .72 * zoomed.width) < 1, label + ' X anchor stays on the same pixel')
    assert.ok(Math.abs(anchor.y - zoomed.y - .48 * zoomed.height) < 1, label + ' Y anchor stays on the same pixel')
    await page.mouse.down(); await page.mouse.move(anchor.x + 95, anchor.y + 62, { steps: 8 }); await page.mouse.up()
    const panned = await state()
    assert.ok(Math.abs(panned.x - zoomed.x - 95) < 2 && Math.abs(panned.y - zoomed.y - 62) < 2, label + ' left drag moves only the image: ' + JSON.stringify({zoomed,panned}))
    assert.equal(await dialog.count(), 1, 'drag release cannot close preview')
    await page.mouse.dblclick(anchor.x, anchor.y)
    const fitted = await state()
    assert.ok(Math.abs(fitted.width - fit.width) < 1 && Math.abs(fitted.x - fit.x) < 1, 'double-click restores fit')
    await page.mouse.dblclick(anchor.x, anchor.y)
    const native = await state()
    assert.ok(Math.abs(native.width * native.dpr - native.naturalWidth) < 1, '100% displays source pixels at physical 1:1')
    assert.ok(Math.abs(anchor.x - native.x - .72 * native.width) < 1, 'double-click anchors the clicked detail')
    assert.ok(await dialog.locator('.dot-matrix-icon circle').count() > 30, 'shared dot matrix controls')
    await page.screenshot({ path: path.join(output, `${label}-native.png`) })
    await dialog.getByRole('button', { name: '适应窗口', exact: true }).click()
    assert.ok(Math.abs((await state()).width - fit.width) < 1)
    await dialog.getByRole('button', { name: '放大图片', exact: true }).click()
    assert.ok((await state()).width > fit.width)
    await dialog.getByRole('button', { name: '缩小图片', exact: true }).click()
    assert.ok(Math.abs((await state()).width - fit.width) < 1)
    await dialog.getByRole('button', { name: '100% 原尺寸', exact: true }).click()
    await page.keyboard.press('Tab')
    assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest('.image-preview-dialog'))), 'keyboard focus stays in viewer')
    await close('Escape')
    assert.equal(await camera(world), canvasBefore, label + ' canvas camera unchanged')
    assert.equal(await camera(mainWorld), mainBefore, label + ' hidden main camera unchanged')
    assert.deepEqual(await locator.evaluate(el => ({ left: el.style.left, top: el.style.top, selected: el.getAttribute('data-selected') })), positionBefore)
    await open(locator)
    assert.ok(Math.abs((await state()).width - fit.width) < 1, 'reopen resets the view')
    await close('Space')
    checks.push(label + ': original, wheel anchor, pan, double-click, controls, Esc/Space, camera and node isolation, reopen reset')
  }

  const mainNode = page.locator('[data-node-id="image"] .generation-canvas-v2-node__preview')
  await checkPreview(mainNode, mainWorld, 'main')
  await open(mainNode)
  await page.mouse.move(800, 450)
  await page.waitForTimeout(2500)
  assert.equal(await dialog.locator('.image-preview-dialog__controls').evaluate(el => getComputedStyle(el).opacity), '0', 'idle controls fade out')
  await page.mouse.move(810, 455); await page.waitForTimeout(220)
  assert.equal(await dialog.locator('.image-preview-dialog__controls').evaluate(el => getComputedStyle(el).opacity), '1')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 760))
  await page.waitForTimeout(180)
  const resized = await state()
  assert.ok(resized.height <= 760 && resized.width <= 1100, 'fit follows window resize')
  await page.mouse.move(700, 400); await page.keyboard.down('Control'); await page.mouse.wheel(0, -200); await page.keyboard.up('Control')
  await page.waitForTimeout(100)
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor()), 1, 'Ctrl wheel does not zoom the app')
  await close('Escape')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
  checks.push('idle toolbar, resize, Ctrl wheel isolation')
  await page.locator('.canvas-category-strip').getByRole('button', { name: '成果', exact: true }).click()
  await page.getByRole('tab', { name: /^图片/ }).click()
  await page.getByRole('button', { name: '适应画布', exact: true }).click()
  await page.waitForTimeout(120)
  const board = page.locator('[data-orb-board-world]')
  const large = page.locator('[data-orb-node$="image:large"]').first()
  await checkPreview(large, board, 'results')
  const portrait = page.locator('[data-orb-node$="image:portrait"]').first()
  await open(portrait)
  assert.equal((await state()).naturalHeight, 4000)
  await page.mouse.move(720, 440); await page.mouse.wheel(0, -200)
  await page.waitForTimeout(80)
  const portraitZoomed = await state()
  await page.mouse.move(720, 440); await page.mouse.down(); await page.mouse.move(760, 490, { steps: 5 }); await page.mouse.up()
  assert.ok(Math.abs((await state()).x - portraitZoomed.x - 40) < 1, 'letterboxed portrait can pan horizontally')
  await close('Space')
  const small = page.locator('[data-orb-node$="small:small"]').first()
  await open(small)
  const smallFit = await state()
  assert.ok(Math.abs(smallFit.width * smallFit.dpr - 160) < 1, 'small image is not upscaled on open')
  await img.dblclick()
  assert.equal(await dialog.count(), 1, 'small-image double-click cannot close')
  await page.mouse.wheel(0, -220)
  await page.waitForFunction(width => document.querySelector('.image-preview-dialog img').getBoundingClientRect().width > width, smallFit.width)
  await dialog.getByRole('button', { name: '适应窗口', exact: true }).click()
  // Moving over the background must not be interpreted as a click to close.
  await page.mouse.move(30, 300); await page.mouse.down(); await page.mouse.move(90, 360, { steps: 5 }); await page.mouse.up()
  assert.equal(await dialog.count(), 1)
  await page.mouse.click(30, 300); await dialog.waitFor({ state: 'detached' })
  checks.push('results historical portrait, small image, background drag/click distinction')
  await open(large)
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await page.screenshot({ path: path.join(output, 'results-light-fit.png') })
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ passed: true, renderer: env.OXLYC_RENDERER_URL, checks, rendererErrors: errors, isolatedProject: seeded.root }, null, 2))
  console.log('PASS ' + JSON.stringify(checks))
  if (process.env.OXLYC_IMAGE_PREVIEW_MANUAL === '1') {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'dark'))
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setTitle('Oxlyc — 图片缩放隔离验收'); global.__previewShow.call(w) })
    const done = path.join(output, `manual-done-${process.pid}`)
    console.log('MANUAL_WINDOW_READY; create ' + done + ' to close this test instance')
    await new Promise(resolve => { const timer = setInterval(() => { if (fs.existsSync(done)) { clearInterval(timer); resolve() } }, 500) })
  }
} catch (error) {
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); console.error((await page.locator('body').innerText()).slice(-1500)) }
  throw error
} finally { await app.close() }
