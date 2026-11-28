// Production Electron, isolated projects/settings; no account or generation calls.
import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-canvas-interaction-'))
const output = path.join(repo, '.artifacts/canvas-interaction-performance')
const starfieldMode = process.env.OXLYC_TEST_STARFIELD
if (starfieldMode) assert.ok(['space', 'nebula'].includes(starfieldMode))
fs.mkdirSync(output, { recursive: true })
const entry = path.join(root, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(repo)});
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_,w)=>{w.hide();w.webContents.setBackgroundThrottling(false)});
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
if(channel==='oxlyc:bots:desktop'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};return{};}
return listener(...args);});require(${JSON.stringify(path.join(repo, 'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(root, 'user'), OXLYC_SETTINGS_DIR: path.join(root, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(root, 'projects'), HERMES_HOME: path.join(root, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(root, 'missing-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV']) delete env[key]
const app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: repo, env })
const errors = [], measurements = {}
let page
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => errors.push(error.message))
  if (starfieldMode) await page.addInitScript(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }) })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1050))
  await page.waitForLoadState('domcontentloaded')
  const projects = await page.evaluate(async () => {
    const create = async (id, count) => {
      const nodes = Array.from({ length: count }, (_, i) => ({ id: `image-${i}`, kind: 'asset', title: `Image ${i}`, categoryId: 'shots',
        status: 'success', prompt: '', position: { x: (i % 10) * 360, y: Math.floor(i / 10) * 260 }, size: { width: 300, height: 169 },
        result: { id: `result-${i}`, type: 'image', url: `oxlyc-local://asset/${id}/assets/generated/image-${i}.png`, createdAt: 1 },
        meta: { imageWidth: 3840, imageHeight: 2160 } }))
      const snapshot = { nodes, edges: count > 1 ? [{ id: 'edge-0', source: 'image-0', target: 'image-1', mode: 'reference' }] : [], groups: [], selectedNodeIds: [] }
      return window.oxlycDesktop.projects.create({ id, name: id, payload: { generationCanvas: snapshot,
        generationCanvases: [{ id: 'scene-1', name: '1-1', snapshot, createdAt: 1, updatedAt: 1 }], activeGenerationCanvasId: 'scene-1' } })
    }
    const a = await create('canvas-perf-a', 120), b = await create('canvas-perf-b', 1)
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    localStorage.setItem('oxlyc.canvasGesture.scheme', 'modifier-zoom')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    return [a, b]
  })
  if (starfieldMode) await page.evaluate(mode => localStorage.setItem('oxlyc.canvas-appearance.v1', JSON.stringify({ style: 'dots', color: 'default', starfield: true, starfieldStyle: mode })), starfieldMode)
  const original = path.join(root, 'original.png')
  execFileSync(require('@ffmpeg-installer/ffmpeg').path, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=3840x2160', '-frames:v', '1', '-threads', '1', original], { windowsHide: true })
  const originalHash = hash(original)
  const originals = []
  for (const [index, project] of projects.entries()) {
    assert(path.resolve(project.lastKnownRootPath).startsWith(path.resolve(root) + path.sep))
    const dir = path.join(project.lastKnownRootPath, 'assets/generated')
    fs.mkdirSync(dir, { recursive: true })
    for (let i = 0; i < (index === 0 ? 120 : 1); i++) {
      const file = path.join(dir, `image-${i}.png`)
      fs.copyFileSync(original, file); originals.push(file)
    }
  }
  const open = async id => {
    await page.evaluate(id => { location.hash = '/studio?projectId=' + id }, id)
    await page.reload()
    await page.getByRole('button', { name: '画布', exact: true }).click()
    await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
    await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
    // Leave the navigation hover area so its asset flyout cannot cover a drag target.
    const stage = await page.locator('.generation-canvas-v2__stage').boundingBox()
    await page.mouse.move(stage.x + stage.width * .7, stage.y + stage.height * .7)
    await page.keyboard.press('Escape')
  }
  const zoom = async value => {
    await page.locator('.generation-canvas-v2__zoom-bar input[type=range]').evaluate((el, value) => {
      const key = Object.keys(el).find(key => key.startsWith('__reactProps$'))
      el[key].onChange({ target: { value: String(value * 100) } })
    }, value)
    await page.waitForTimeout(350)
  }
  const origin = async () => {
    await page.locator('.generation-canvas-v2__stage').evaluate(el => {
      const matrix = new DOMMatrixReadOnly(el.querySelector('.generation-canvas-v2__canvas').style.transform)
      const rect = el.getBoundingClientRect()
      const base = { bubbles: true, cancelable: true, clientX: rect.x + 200, clientY: rect.y + 200 }
      el.dispatchEvent(new WheelEvent('wheel', { ...base, deltaY: matrix.e - 80, shiftKey: true }))
      el.dispatchEvent(new WheelEvent('wheel', { ...base, deltaY: matrix.f - 120 }))
    })
    await page.waitForTimeout(300)
  }
  const read = id => page.evaluate(id => window.oxlycDesktop.projects.readAsync(id), id)
  await open('canvas-perf-a')
  await zoom(0.25); await origin()
  await page.waitForFunction(() => document.querySelectorAll('[data-node-preview-bitmap][data-preview-width]').length >= 100, null, { timeout: 60000 })
  assert.equal(await page.locator('[data-minimap-raster]').count(), 1)
  assert.ok(await page.locator('[data-minimap-node-count] > div').count() <= 1)
  if (starfieldMode) await page.evaluate(() => {
    const stage = document.querySelector('.generation-canvas-v2__stage')
    const [base, twinkle] = stage.querySelectorAll(':scope > canvas')
    if (!base || !twinkle || base.width <= 300) throw new Error('Depth starfield is not painting')
    window.starfieldFrames = 0
    window.starfieldMismatches = 0
    const camera = () => stage.querySelector('.generation-canvas-v2__canvas').style.transform
    window.starfieldBaseCamera = window.starfieldTwinkleCamera = camera()
    for (const [canvas, method, key] of [[base, 'fillRect', 'starfieldBaseCamera'], [twinkle, 'clearRect', 'starfieldTwinkleCamera']]) {
      const ctx = canvas.getContext('2d'), original = ctx[method]
      ctx[method] = function (...args) {
        window[key] = camera()
        if (key === 'starfieldBaseCamera') window.starfieldFrames++
        return original.apply(this, args)
      }
    }
  })
  // Count synchronous style reads in the actual edge painter while zooming.
  await page.evaluate(() => {
    window.edgeStyleReads = 0
    const original = window.getComputedStyle
    window.getComputedStyle = function(el, ...rest) {
      if (el?.classList?.contains('generation-canvas-v2__edge-raster')) window.edgeStyleReads++
      return original.call(this, el, ...rest)
    }
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  for (const mode of ['pan', 'zoom']) {
    const before = (await cdp.send('Performance.getMetrics')).metrics
    measurements[mode] = await page.evaluate(async mode => {
      const stage = document.querySelector('.generation-canvas-v2__stage'), rect = stage.getBoundingClientRect()
      const samples = []; let previous = performance.now()
      for (let i = 0; i < 90; i++) {
        await new Promise(r => setTimeout(r, 16)); await new Promise(requestAnimationFrame)
        if ('starfieldFrames' in window) {
          const camera = stage.querySelector('.generation-canvas-v2__canvas').style.transform
          if (window.starfieldBaseCamera !== camera || window.starfieldTwinkleCamera !== camera) window.starfieldMismatches++
        }
        const now = performance.now(); samples.push(now - previous); previous = now
        stage.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2,
          deltaY: (i % 30 < 15 ? 1 : -1) * (mode === 'pan' ? 3 : 1), shiftKey: mode === 'pan', ctrlKey: mode === 'zoom' }))
      }
      samples.sort((a, b) => a - b)
      return { p50: samples[45], p95: samples[85], over50ms: samples.filter(n => n > 50).length,
        images: stage.querySelectorAll('[data-node-preview-bitmap]').length,
        backingPixels: [...stage.querySelectorAll('[data-node-preview-bitmap]')].reduce((n, el) => n + el.width * el.height, 0) }
    }, mode)
    const after = (await cdp.send('Performance.getMetrics')).metrics
    measurements[mode].work = Object.fromEntries(after.filter(m => /^(LayoutCount|RecalcStyleCount|LayoutDuration|RecalcStyleDuration|ScriptDuration)$/.test(m.name)).map(m => [m.name, m.value - before.find(b => b.name === m.name).value]))
  }
  assert.ok(await page.evaluate(() => window.edgeStyleReads) <= 2, 'camera frames do not repeatedly resolve edge colors')
  if (starfieldMode) {
    measurements.starfield = await page.evaluate(() => ({ frames: window.starfieldFrames, mismatches: window.starfieldMismatches }))
    assert.ok(measurements.starfield.frames > 100)
    assert.equal(measurements.starfield.mismatches, 0, 'Production canvas keeps both star layers at the live camera')
  }
  await zoom(1); await origin()
  const node = page.locator('[data-node-id="image-0"]').first()
  await node.waitFor()
  const position = () => node.evaluate(el => { const matrix = new DOMMatrixReadOnly(el.style.transform); return { x: matrix.e, y: matrix.f } })
  const start = await position()
  const dragTarget = await page.waitForFunction(() => {
    const el = document.querySelector('[data-node-id="image-0"]')
    if (!el) return null
    const rect = el.getBoundingClientRect()
    for (let y = rect.top + 45; y < rect.bottom - 16; y += 10) for (let x = rect.left + 45; x < rect.right - 16; x += 10) {
      const target = document.elementFromPoint(x, y)
      if (target?.closest('[data-node-id]') === el && !target.closest('button,input,textarea,[contenteditable="true"]')) return { x, y }
    }
    return null
  })
  const point = await dragTarget.jsonValue()
  assert.ok(point, 'node exposes a normal drag target')
  await page.mouse.move(point.x, point.y); await page.mouse.down()
  await page.mouse.move(point.x + 80, point.y + 50, { steps: 20 })
  await page.mouse.up(); await page.waitForTimeout(300)
  const moved = await position()
  assert.ok(Math.abs(moved.x - start.x - 80) <= 2 && Math.abs(moved.y - start.y - 50) <= 2, 'node follows pointer at live zoom')
  await page.keyboard.press('Control+z'); await page.waitForTimeout(250)
  assert.deepEqual(await position(), start, 'undo restores drag position')
  await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(250)
  assert.deepEqual(await position(), moved, 'redo restores drag position')
  // Middle-button pan over a node must move only the camera.
  const box = await node.boundingBox()
  const camera = () => page.locator('.generation-canvas-v2__canvas').evaluate(el => { const m = new DOMMatrixReadOnly(el.style.transform); return { x: m.e, y: m.f } })
  const beforePan = await camera()
  await page.mouse.move(box.x + 100, box.y + 60); await page.mouse.down({ button: 'middle' })
  await page.mouse.move(box.x + 160, box.y + 90, { steps: 20 }); await page.mouse.up({ button: 'middle' })
  await page.waitForTimeout(250)
  const afterPan = await camera()
  assert.ok(Math.abs(afterPan.x - beforePan.x - 60) <= 2 && Math.abs(afterPan.y - beforePan.y - 30) <= 2)
  assert.deepEqual(await position(), moved)
  await page.waitForTimeout(1200)
  const saved = await read('canvas-perf-a')
  assert.equal(saved.payload.generationCanvas.nodes.length, 120)
  assert.equal(saved.payload.generationCanvas.edges.length, 1)
  for (const n of saved.payload.generationCanvas.nodes) {
    assert.equal(n.result.url, `oxlyc-local://asset/canvas-perf-a/assets/generated/${n.id}.png`)
    assert.equal(n.meta.imageWidth, 3840); assert.equal(n.meta.imageHeight, 2160)
  }
  await open('canvas-perf-b')
  assert.equal((await read('canvas-perf-b')).payload.generationCanvas.nodes.length, 1)
  assert.ok(!(await read('canvas-perf-b')).payload.generationCanvas.nodes[0].result.url.includes('canvas-perf-a'))
  await open('canvas-perf-a'); await zoom(1); await origin()
  assert.deepEqual(await position(), moved, 'saved drag survives project switch and reload')
  for (const file of originals) assert.equal(hash(file), originalHash, 'original bytes are untouched')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, starfieldMode ? `result-${starfieldMode}.json` : 'result.json'), JSON.stringify({ root, isolated: true, hiddenElectron: true, productionFrameRateMeasured: false,
    originalFilesChecked: originals.length, measurements, dragUndoRedo: true, pan: true, projectIsolation: true, reload: true, errors }, null, 2))
  console.log(JSON.stringify({ pass: true, originalFilesChecked: originals.length, measurements, dragUndoRedo: true, projectIsolation: true, reload: true }))
} catch (error) {
  const diagnostic = await page?.evaluate(() => {
    const stage = document.querySelector('.generation-canvas-v2__stage'), node = document.querySelector('[data-node-id="image-0"]')
    const rect = node?.getBoundingClientRect()
    return { transform: document.querySelector('.generation-canvas-v2__canvas')?.getAttribute('style'),
      stage: stage?.getBoundingClientRect().toJSON(), node: rect?.toJSON(), nodeStyle: node?.getAttribute('style'),
      hit: rect ? document.elementFromPoint(rect.left + 45, rect.top + 45)?.outerHTML.slice(0, 700) : null,
      dialogs: [...document.querySelectorAll('[role="dialog"]')].map(el => el.textContent.slice(0, 160)) }
  }).catch(() => null)
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), diagnostic, root, measurements }, null, 2))
  console.error(JSON.stringify(diagnostic))
  throw error
} finally { await app.close() }
