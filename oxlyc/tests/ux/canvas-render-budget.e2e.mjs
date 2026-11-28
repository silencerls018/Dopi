// Production Electron tasks: original preview + rename, connected-node edit,
// viewport resource recovery and browser-only formats. No live model calls.
// Run: pnpm build && node tests/ux/canvas-render-budget.e2e.mjs
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, '.artifacts/canvas-borrow-20261004/functional')
const sandbox = await fs.mkdtemp(path.join(out + '-'))
const userData = path.join(sandbox, 'user-data'), projects = path.join(sandbox, 'projects')
const projectId = 'canvas-render-budget-e2e', projectRoot = path.join(projects, 'fixture')
await fs.mkdir(path.join(projectRoot, '.oxlyc'), { recursive: true })
await fs.mkdir(path.join(projectRoot, 'assets/generated'), { recursive: true })
await fs.mkdir(userData, { recursive: true }); await fs.mkdir(out, { recursive: true })

// Deterministic 960x540 PNG; no fixture generation dependencies.
function crc32(buffer) {
  let crc = -1
  for (const byte of buffer) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0) }
  return (crc ^ -1) >>> 0
}
function pngChunk(type, bytes) {
  const name = Buffer.from(type), length = Buffer.alloc(4), crc = Buffer.alloc(4)
  length.writeUInt32BE(bytes.length); crc.writeUInt32BE(crc32(Buffer.concat([name, bytes])))
  return Buffer.concat([length, name, bytes, crc])
}
const w = 960, h = 540, pixels = Buffer.alloc((w * 4 + 1) * h)
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const i = y * (w * 4 + 1) + 1 + x * 4
  pixels[i] = Math.round(x / w * 230); pixels[i + 1] = Math.round(y / h * 180); pixels[i + 2] = (Math.floor(x / 40) + Math.floor(y / 40)) % 2 ? 200 : 60; pixels[i + 3] = 255
}
const header = Buffer.alloc(13); header.writeUInt32BE(w); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 6
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0))])
const pngPath = path.join(projectRoot, 'assets/generated/fixture.png')
await fs.writeFile(pngPath, png)
const originalHash = createHash('sha256').update(png).digest('hex')
await fs.writeFile(path.join(projectRoot, 'assets/generated/animated.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="navy"/><circle cy="60" r="25" fill="gold"><animate attributeName="cx" values="30;170;30" dur="2s" repeatCount="indefinite"/></circle></svg>')
const url = (name) => `oxlyc-local://asset/${projectId}/assets/generated/${name}`
const nodes = [
  { id: 'image-a', kind: 'image', title: '原图', position: { x: 120, y: 170 }, size: { width: 480, height: 270 }, meta: { imageWidth: w, imageHeight: h }, result: { id: 'a', type: 'image', url: url('fixture.png'), createdAt: 1 } },
  { id: 'image-b', kind: 'image', title: '关联镜头', position: { x: 780, y: 170 }, size: { width: 320, height: 180 }, meta: { imageWidth: w, imageHeight: h }, result: { id: 'b', type: 'image', url: url('fixture.png'), createdAt: 1 } },
  { id: 'svg', kind: 'image', title: '动画矢量素材', position: { x: 130, y: 650 }, size: { width: 200, height: 120 }, meta: { imageWidth: 200, imageHeight: 120 }, result: { id: 'svg', type: 'image', url: url('animated.svg'), createdAt: 1 } },
  { id: 'far', kind: 'image', title: '远处素材', position: { x: 30000, y: 170 }, size: { width: 480, height: 270 }, meta: { imageWidth: w, imageHeight: h }, result: { id: 'far', type: 'image', url: url('fixture.png'), createdAt: 1 } },
].map((node) => ({ ...node, categoryId: 'shots', exactPosition: true, status: 'success' }))
const generationCanvas = { nodes, edges: [{ id: 'edge-ab', source: 'image-a', target: 'image-b', mode: 'reference' }], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } }
const payload = { workbenchDocument: null, timeline: null, generationCanvas, storyboardPlan: null, storyboardPlanCommitted: false }
const record = { id: projectId, name: '渲染预算验收', version: 2, revision: 1, createdAt: 1, updatedAt: 1, savedAt: 1, lastKnownRootPath: projectRoot, ...payload, payload }
await fs.writeFile(path.join(projectRoot, '.oxlyc/project.json'), JSON.stringify(record))
await fs.writeFile(path.join(userData, 'recent-workspaces.json'), JSON.stringify([{ id: projectId, name: record.name, rootPath: projectRoot, lastOpenedAt: Date.now(), source: 'native', nativeRootPath: projects }]))
const entry = path.join(sandbox, 'main.cjs')
await fs.writeFile(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
const originalShow=BrowserWindow.prototype.show;
BrowserWindow.prototype.show=function(){if(process.env.OXLYC_CANVAS_TEST_VISIBLE==='1'){this.setBounds({x:0,y:0,width:1707,height:1019});originalShow.call(this);this.focus()}else{this.setBounds({x:-12000,y:-12000,width:1707,height:1019});this.showInactive()}};BrowserWindow.prototype.maximize=function(){};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{}}return listener(...args)});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: projects, HERMES_HOME: path.join(sandbox, 'hermes'), OXLYC_HERMES_PYTHON: path.join(sandbox, 'unconfigured-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
const checks = {}, errors = []
let win
try {
  win = await app.firstWindow(); win.on('pageerror', (e) => errors.push(e.message)); win.setDefaultTimeout(12000)
  await win.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1707, 1019))
  await win.evaluate(() => { for (const k of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(k, 'seen') })
  await win.goto(`file:///${path.join(root, 'dist/index.html').replaceAll('\\', '/')}?step=generate#/studio?projectId=${projectId}`)
  const layer = win.locator('.generation-canvas-v2__canvas'), stage = win.locator('.generation-canvas-v2__stage')
  await win.waitForFunction(() => document.querySelector('.generation-canvas-v2')?.dataset.viewportReady === 'true')
  if (await win.locator('[data-preview-asset-id]').count()) await win.getByRole('button', { name: '素材库', exact: true }).click()
  const zoom = (value) => win.locator('.generation-canvas-v2__zoom-bar input[type=range]').evaluate((el, value) => {
    const key = Object.keys(el).find((key) => key.startsWith('__reactProps$')); el[key].onChange({ target: { value: String(value * 100) } })
  }, value)
  // Persisted camera is deliberately used; fit-all would include the far fixture.
  const pan = async (dx, dy) => {
    await stage.evaluate((el, dx) => {
      const r = el.getBoundingClientRect(), position = { clientX: r.x + r.width - 130, clientY: r.y + r.height - 150 }
      el.dispatchEvent(new WheelEvent('wheel', { ...position, bubbles: true, cancelable: true, shiftKey: true, deltaY: -dx }))
    }, dx)
    await win.waitForTimeout(100)
    await stage.evaluate((el, dy) => {
      const r = el.getBoundingClientRect(), position = { clientX: r.x + r.width - 130, clientY: r.y + r.height - 150 }
      el.dispatchEvent(new WheelEvent('wheel', { ...position, bubbles: true, cancelable: true, deltaY: -dy }))
    }, dy); await win.waitForTimeout(350)
  }
  await zoom(1); await win.waitForTimeout(1000)
  // Initial project-open fit may include the far node; restore a useful working viewport through the camera gesture.
  const transform = await layer.evaluate((el) => { const m = new DOMMatrixReadOnly(el.style.transform); return { x: m.e, y: m.f } })
  await pan(-transform.x, -transform.y)
  const image = win.locator('[data-node-id="image-a"]')
  await image.waitFor({ state: 'visible' })
  await win.waitForFunction(() => document.querySelector('[data-node-id="image-a"] canvas')?.dataset.previewWidth)
  const dimensions = await image.locator('[data-node-preview-bitmap]').evaluate((el) => ({ original: [Number(el.dataset.naturalWidth), Number(el.dataset.naturalHeight)], backing: [el.width, el.height], pixel: [...el.getContext('2d').getImageData(el.width / 2, el.height / 2, 1, 1).data] }))
  assert.deepEqual(dimensions.original, [w, h]); assert(dimensions.pixel[3] > 0); checks.bitmapShowsOriginal = true
  await win.screenshot({ path: path.join(out, '01-working-canvas.png') })

  await image.locator('.generation-canvas-v2-node__preview').dblclick({ position: { x: 100, y: 100 } })
  const lightbox = win.locator('[role="dialog"][aria-modal="true"]')
  await lightbox.waitFor({ state: 'visible' }); assert.equal(await lightbox.locator('img').getAttribute('src'), url('fixture.png'))
  await win.waitForFunction(() => document.querySelector('[role="dialog"][aria-modal="true"] img')?.naturalWidth === 960)
  checks.fullscreenUsesOriginal = true
  await win.screenshot({ path: path.join(out, '02-original-preview.png') })
  await win.keyboard.press('Escape'); await lightbox.waitFor({ state: 'detached' })
  await image.hover(); const title = image.locator('[data-canvas-node-title]'); await title.click()
  await title.locator('input').fill('主角入场'); await title.locator('input').press('Enter'); await win.waitForTimeout(1400)
  await win.reload(); await image.waitFor({ state: 'visible' }); await image.hover(); assert.match(await title.textContent(), /主角入场/); checks.renameSurvivesReload = true
  await win.waitForFunction(() => document.querySelector('.generation-canvas-v2')?.dataset.viewportReady === 'true')
  await zoom(1); await win.waitForTimeout(700)
  const reloadedCamera = await layer.evaluate((el) => { const m = new DOMMatrixReadOnly(el.style.transform); return { x: m.e, y: m.f } })
  await pan(-reloadedCamera.x, -reloadedCamera.y)

  const edge = win.locator('[data-edge-id="edge-ab"] .generation-canvas-v2__edge-hit')
  await edge.waitFor({ state: 'attached' }); const originalPath = await edge.getAttribute('d')
  await win.evaluate(() => { window.dragSamples = []; for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) document.addEventListener(type, (e) => window.dragSamples.push({ type, x: e.clientX, y: e.clientY, buttons: e.buttons, tag: e.target?.tagName, node: e.target?.closest('[data-node-id]')?.dataset.nodeId }), true) })
  const box = await image.boundingBox(); await win.mouse.move(box.x + 80, box.y + 90); await win.mouse.down(); await win.mouse.move(box.x + 165, box.y + 135, { steps: 8 })
  await win.waitForTimeout(150)
  if (await stage.getAttribute('data-dragging') !== 'true') console.error(JSON.stringify(await win.evaluate(() => window.dragSamples)))
  assert.equal(await stage.getAttribute('data-dragging'), 'true')
  assert.equal(await win.locator('[data-edge-id="edge-ab"] .generation-canvas-v2__edge-path').evaluate((el) => getComputedStyle(el).display), 'inline')
  assert.notEqual(await edge.getAttribute('d'), originalPath)
  await win.screenshot({ path: path.join(out, '03-connected-drag.png') })
  await win.mouse.up(); await win.waitForTimeout(350); checks.connectedDragPreview = true
  await edge.focus(); await edge.press('Enter')
  const cut = win.locator('.generation-canvas-v2__edge-control[data-edge-id="edge-ab"]')
  await cut.waitFor({ state: 'visible' }); await cut.click(); await win.waitForTimeout(1400)
  await win.reload(); await image.waitFor({ state: 'visible' }); assert.equal(await win.locator('[data-edge-id="edge-ab"]').count(), 0); checks.edgeDisconnectSurvivesReload = true
  await win.waitForFunction(() => document.querySelector('.generation-canvas-v2')?.dataset.viewportReady === 'true')

  await win.getByRole('button', { name: '适应视图', exact: true }).click(); await win.waitForTimeout(700)
  const titleDisplay = await win.locator('[data-node-id="image-b"] [data-canvas-node-title]').evaluate((el) => getComputedStyle(el).display)
  assert.equal(titleDisplay, 'none'); checks.overviewTitlesAreReduced = true
  await zoom(1); await win.waitForTimeout(900)
  const current = await layer.evaluate((el) => { const m = new DOMMatrixReadOnly(el.style.transform); return { x: m.e, y: m.f } })
  await pan(-current.x, -current.y)
  await win.waitForFunction(() => document.querySelector('[data-node-id="image-a"] canvas')?.dataset.previewWidth)
  const originalBitmap = await image.locator('canvas').getAttribute('data-preview-width')
  await pan(-30000, 0); await win.locator('[data-node-id="far"]').waitFor({ state: 'visible' })
  await image.waitFor({ state: 'detached' }); assert(await win.locator('[data-node-id]').count() <= 2)
  await pan(30000, 0); await image.waitFor({ state: 'visible' })
  await win.waitForFunction(() => document.querySelector('[data-node-id="image-a"] canvas')?.dataset.previewWidth)
  assert.equal(await image.locator('canvas').getAttribute('data-preview-width'), originalBitmap); checks.farJumpUnloadsAndReturns = true
  const svgImage = win.locator('[data-node-id="svg"] img')
  await svgImage.waitFor({ state: 'visible' }); await win.waitForFunction(() => document.querySelector('[data-node-id="svg"] img')?.naturalWidth === 200)
  assert.equal(await svgImage.getAttribute('src'), url('animated.svg')); checks.vectorAnimationKeepsNativeImage = true
  await win.screenshot({ path: path.join(out, '04-returned-canvas.png') })

  const persisted = JSON.parse(await fs.readFile(path.join(projectRoot, '.oxlyc/project.json'), 'utf8'))
  const stored = persisted.payload?.generationCanvas || persisted.generationCanvas
  assert(stored.nodes.some((n) => n.id === 'image-a' && n.result.url === url('fixture.png')))
  assert.equal(createHash('sha256').update(await fs.readFile(pngPath)).digest('hex'), originalHash); checks.originalFileAndUrlPreserved = true
  assert.deepEqual(errors, []); checks.noRendererErrors = true
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ checks, dimensions, errors, sandbox }, null, 2)); console.log(JSON.stringify({ checks, dimensions, errors }))
} catch (error) {
  console.error(JSON.stringify(await win?.evaluate(() => ({ url: location.href, nodes: [...document.querySelectorAll('[data-node-id]')].map((n) => ({ id: n.dataset.nodeId, text: n.textContent?.slice(0,80) })), transform: document.querySelector('.generation-canvas-v2__canvas')?.style.transform })).catch(() => null)))
  await win?.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {})
  console.error(error); throw error
} finally {
  await app.close()
}
