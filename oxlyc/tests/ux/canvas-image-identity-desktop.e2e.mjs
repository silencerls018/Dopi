// Regression: opening a project must not collapse distinct .bin batch images
// onto output zero, and zoom must preserve each image's identity.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-image-identity-'))
const migrate = process.argv.includes('--migrate')
const shots = path.join(repo, '.artifacts/canvas-image-identity-20261021', migrate ? 'migrated' : process.argv.includes('--audit') ? 'baseline' : 'fixed')
mkdirSync(shots, { recursive: true })
const entry = path.join(root, 'main.cjs')
writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(repo) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);',
  'ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){",
  "const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};",
  "if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};",
  "if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});',
  'require(' + JSON.stringify(path.join(repo, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: path.join(root, 'user'),
  OXLYC_SETTINGS_DIR: path.join(root, 'user'), OXLYC_PROJECTS_DIR: path.join(root, 'projects'),
  HERMES_HOME: path.join(root, 'hermes'), OXLYC_HERMES_PYTHON: path.join(root, 'missing-python.exe'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV']) delete env[key]
let app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: repo, env })
const errors = [], audits = []
let win
try {
  win = await app.firstWindow()
  win.setDefaultTimeout(20000)
  win.on('pageerror', e => errors.push(e.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
  await win.waitForLoadState('domcontentloaded')
  const project = await win.evaluate(async () => {
    const remote = [0, 1, 2, 3].map(i => `https://identity-fixture.invalid/image-${i}.png`)
    const local = i => `oxlyc-local://asset/image-identity/assets/imported/image-${i}.bin`
    const nodes = remote.map((url, i) => {
      const result = { id: `source-task-batch-${i}`, taskId: 'task-batch', type: 'image', createdAt: 1,
        url: local(0), providerUrl: remote[0], thumbnailUrl: local(i), assetId: 'stale-first-asset',
        raw: { data: { id: 'task-batch', status: 'completed', result: { images: [{ url: remote }] } } } }
      return { id: `image-${i}`, kind: 'asset', title: `Image ${i + 1}`, categoryId: 'shots', prompt: '',
        status: 'success', position: { x: i * 280, y: 100 }, size: { width: 220, height: 393 },
        result, history: [result], meta: { imageWidth: 816, imageHeight: 1456 } }
    })
    const snapshot = { nodes, edges: [], groups: [], selectedNodeIds: [] }
    const created = await window.oxlycDesktop.projects.create({ id: 'image-identity', name: 'Image identity regression', payload: {
      generationCanvas: snapshot, generationCanvases: [{ id: 'canvas-1', name: '1-1', snapshot, createdAt: 1, updatedAt: 1 }], activeGenerationCanvasId: 'canvas-1',
    } })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    localStorage.setItem('oxlyc.canvasGesture.scheme', 'modifier-zoom')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=image-identity'
    return created
  })
  const assets = path.join(project.lastKnownRootPath, 'assets/imported')
  assert(path.resolve(assets).startsWith(path.resolve(root) + path.sep))
  mkdirSync(assets, { recursive: true })
  const hashes = []
  for (let i = 0; i < 4; i++) {
    const dest = path.join(assets, `image-${i}.bin`)
    if (process.env.OXLYC_IDENTITY_FIXTURE_DIR) copyFileSync(path.join(process.env.OXLYC_IDENTITY_FIXTURE_DIR, `${i}.png`), dest)
    else execFileSync(require('@ffmpeg-installer/ffmpeg').path, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${['red', 'green', 'blue', 'yellow'][i]}:s=816x1456`, '-frames:v', '1', '-c:v', 'png', '-f', 'image2', dest], { windowsHide: true })
    writeFileSync(dest + '.meta', JSON.stringify({ kind: 'imported', originalUrl: `https://identity-fixture.invalid/image-${i}.png` }))
    hashes.push(createHash('sha256').update(readFileSync(dest)).digest('hex'))
  }
  if (migrate) {
    await app.close()
    execFileSync(process.execPath, [path.join(repo, 'node_modules/tsx/dist/cli.mjs'), 'scripts/migrate-bin-images.ts',
      '--project', project.lastKnownRootPath, '--apply', '--projects-closed', '--backup', path.join(root, 'migration-backup')], { cwd: repo, windowsHide: true })
    app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: repo, env })
    win = await app.firstWindow()
    win.setDefaultTimeout(20000)
    win.on('pageerror', e => errors.push(e.message))
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1000))
    await win.waitForLoadState('domcontentloaded')
    await win.evaluate(() => { location.hash = '/studio?projectId=image-identity' })
  } else await win.reload()
  await win.getByRole('button', { name: '画布', exact: true }).click()
  await win.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  await win.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
  await win.mouse.move(1200, 300)
  // Normalize every rendered image to the same tiny raster and identify the
  // closest original by pixels, independently of URL/data attributes.
  await win.evaluate(async () => {
    const sample = source => {
      const canvas = document.createElement('canvas'); canvas.width = 24; canvas.height = 42
      const ctx = canvas.getContext('2d'); ctx.drawImage(source, 0, 0, 24, 42)
      return Array.from(ctx.getImageData(0, 0, 24, 42).data)
    }
    window.__identitySample = sample
    window.__identityOriginals = await Promise.all([0, 1, 2, 3].map(async i => {
      const response = await fetch(`oxlyc-local://asset/image-identity/assets/imported/image-${i}.bin`)
      const img = await createImageBitmap(await response.blob())
      try { return sample(img) } finally { img.close() }
    }))
  })
  for (const zoom of [0.2, 1.6, 0.4, 1.2]) {
    await win.locator('.generation-canvas-v2__zoom-bar input[type=range]').evaluate((el, value) => {
      const key = Object.keys(el).find(key => key.startsWith('__reactProps$'))
      el[key].onChange({ target: { value: String(value * 100) } })
    }, zoom)
    await win.waitForTimeout(600)
    // Pan each card into view at high zoom so viewport culling is exercised too.
    const identities = []
    for (let i = 0; i < 4; i++) {
      await win.locator('.generation-canvas-v2__stage').evaluate((el, i) => {
        const layer = el.querySelector('.generation-canvas-v2__canvas'), m = new DOMMatrixReadOnly(layer.style.transform)
        const r = el.getBoundingClientRect(), point = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }
        // Keep the inspected card clear of the floating asset sidebar.
        el.dispatchEvent(new WheelEvent('wheel', { ...point, shiftKey: true, deltaY: m.e - (500 - i * 280 * m.a) }))
        el.dispatchEvent(new WheelEvent('wheel', { ...point, deltaY: m.f - 80 }))
      }, i)
      await win.waitForTimeout(500)
      const selector = `[data-node-id="image-${i}"] canvas[data-node-preview-bitmap]`
      await win.waitForFunction(selector => Number(document.querySelector(selector)?.dataset.previewWidth) > 1, selector)
      const distances = await win.locator(selector).evaluate(canvas => {
        const pixels = window.__identitySample(canvas)
        return window.__identityOriginals.map(original => original.reduce((sum, value, j) => sum + (j % 4 === 3 ? 0 : (value - pixels[j]) ** 2), 0) / pixels.length)
      })
      identities.push(distances.indexOf(Math.min(...distances)))
    }
    audits.push({ zoom, identities })
    if (zoom < 1) {
      await win.locator('.generation-canvas-v2__stage').evaluate(el => {
        const m = new DOMMatrixReadOnly(el.querySelector('.generation-canvas-v2__canvas').style.transform)
        const r = el.getBoundingClientRect()
        el.dispatchEvent(new WheelEvent('wheel', { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true, shiftKey: true, deltaY: m.e - 500 }))
      })
      await win.waitForTimeout(600)
    }
    await win.screenshot({ path: path.join(shots, `zoom-${zoom}.png`) })
  }
  const saved = await win.evaluate(() => window.oxlycDesktop.projects.readAsync('image-identity'))
  const nodes = saved.payload.generationCanvas.nodes
  const urls = nodes.map(n => n.result.url)
  writeFileSync(path.join(shots, 'results.json'), JSON.stringify({ audits, urls, errors, root }, null, 2))
  console.log(JSON.stringify({ audits, urls, errors }))
  if (!process.argv.includes('--audit')) {
    for (const audit of audits) assert.deepEqual(audit.identities, [0, 1, 2, 3], `zoom ${audit.zoom} preserves image identity`)
    assert.equal(new Set(urls).size, 4)
    if (migrate) assert(urls.every(url => url.endsWith('.png')))
    nodes.forEach((node, i) => { assert.equal(node.history[0].url, urls[i]); assert.deepEqual(node.position, { x: i * 280, y: 100 }) })
    assert.deepEqual(errors, [])
  }
  assert.deepEqual(hashes, [0, 1, 2, 3].map(i => createHash('sha256').update(readFileSync(path.join(assets, `image-${i}.${migrate ? 'png' : 'bin'}`))).digest('hex')))
  console.log('PASS isolated Electron image identity audit; source image bytes unchanged')
} finally { await app.close() }
