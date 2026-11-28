// Real Electron, isolated userData, no user project or running desktop changes.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { build } from 'vite'

const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-starfield-camera-'))
const output = path.join(temp, 'renderer')
await build({ logLevel: 'error', publicDir: false, build: { outDir: output, emptyOutDir: true,
  rollupOptions: { input: 'tests/ux/canvas-starfield-camera.fixture.html' } } })
const server = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
  const file = path.resolve(output, '.' + pathname)
  if (!file.startsWith(output + path.sep)) { res.writeHead(403).end(); return }
  const target = pathname === '/tailwind.generated.css' ? path.resolve('public/tailwind.generated.css') : file
  const type = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' }[path.extname(target)] || 'application/octet-stream'
  fs.readFile(target, (error, data) => { res.writeHead(error ? 404 : 200, { 'content-type': type }); res.end(error ? '' : data) })
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const entry = path.join(temp, 'main.cjs')
const url = `http://127.0.0.1:${server.address().port}/tests/ux/canvas-starfield-camera.fixture.html`
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');
app.setPath('userData', ${JSON.stringify(path.join(temp, 'user-data'))});
app.whenReady().then(()=>new BrowserWindow({show:false,width:1100,height:900,webPreferences:{backgroundThrottling:false,offscreen:true}}).loadURL(${JSON.stringify(url)}));`)
let app
try {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: process.cwd(), env })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  // Keep the test window hidden from the user, but exercise foreground painting.
  await page.addInitScript(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }) })
  await page.goto(url)
  await page.waitForFunction(() => {
    const canvas = document.querySelector('[data-audit="active"] canvas')
    return window.starfieldAudit?.active && canvas?.width === Math.round(900 * Math.min(devicePixelRatio || 1, 1.5))
  }, null, { timeout: 30000 })
  const results = []
  for (const mode of ['space', 'nebula']) {
    if (mode === 'nebula') await page.getByRole('button', { name: 'Switch active', exact: true }).click()
    await page.waitForTimeout(150)
    const report = await page.evaluate(async mode => {
      const section = document.querySelector('[data-audit="active"]')
      const stage = section.querySelector('.generation-canvas-v2__stage')
      const [base, twinkle] = stage.querySelectorAll('canvas')
      const other = document.querySelector('[data-audit="other"] canvas')
      const baseCtx = base.getContext('2d'), twinkleCtx = twinkle.getContext('2d')
      const fill = baseCtx.fillRect, clear = twinkleCtx.clearRect, arc = twinkleCtx.arc
      let baseDraws = 0, twinkleDraws = 0, points = []
      baseCtx.fillRect = function (...args) { baseDraws++; return fill.apply(this, args) }
      twinkleCtx.clearRect = function (...args) { twinkleDraws++; points = []; return clear.apply(this, args) }
      twinkleCtx.arc = function (...args) { points.push(args.slice(0, 3)); return arc.apply(this, args) }
      const otherPixels = other.toDataURL()
      const camera = window.starfieldAudit.active
      const beforeSnapshot = camera.viewport
      stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 77 }))
      // React cannot flush between these updates; imperative layers must stay live.
      for (let i = 0; i < 12; i++) camera.setViewport(view => ({ ...view, offset: { x: view.offset.x + 2, y: view.offset.y + 1 } }))
      const burst = { base: baseDraws, twinkle: twinkleDraws, reactUnchanged: window.starfieldAudit.active.viewport === beforeSnapshot }
      const missed = [], durations = [], intervals = []
      let previousFrame = 0
      for (let i = 0; i < 96; i++) {
        const time = await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Isolated Electron animation frame stalled')), 2000)
          requestAnimationFrame(time => { clearTimeout(timeout); resolve(time) })
        })
        if (previousFrame) intervals.push(time - previousFrame)
        previousFrame = time
        const previousBase = baseDraws, previousTwinkle = twinkleDraws, started = performance.now()
        camera.setViewport(view => i < 48
          ? { ...view, offset: { x: view.offset.x + 3, y: view.offset.y - 1 } }
          : { zoom: view.zoom * 1.003, offset: { x: view.offset.x - 1, y: view.offset.y } })
        durations.push(performance.now() - started)
        if (baseDraws !== previousBase + 1 || twinkleDraws !== previousTwinkle + 1) missed.push(i)
      }
      const reference = document.createElement('canvas')
      reference.width = base.width; reference.height = base.height
      const ctx = reference.getContext('2d', { alpha: false })
      const dpr = Math.min(devicePixelRatio || 1, 1.5)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const render = window.referenceStarfield(mode === 'nebula'), current = camera.readViewport()
      render(ctx, base.clientWidth, base.clientHeight, current.zoom, current.offset)
      const baseMatches = base.toDataURL() === reference.toDataURL()
      const expectedPoints = []
      ctx.arc = (...args) => { expectedPoints.push(args.slice(0, 3)) }
      render.drawTwinkle(ctx, null)
      const twinkleMatches = JSON.stringify(points) === JSON.stringify(expectedPoints) && points.length > 0
      const settledDraws = baseDraws, beforeIdle = twinkleDraws
      await new Promise(resolve => setTimeout(resolve, 180))
      const noStaleRepaint = baseDraws === settledDraws
      const twinklesWhileHeld = twinkleDraws > beforeIdle
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 77 }))
      const otherUnchanged = other.toDataURL() === otherPixels
      baseCtx.fillRect = fill; twinkleCtx.clearRect = clear; twinkleCtx.arc = arc
      const p95 = values => [...values].sort((a, b) => a - b)[Math.floor(values.length * .95)]
      return { mode, burst, missed, baseMatches, twinkleMatches, noStaleRepaint, twinklesWhileHeld, otherUnchanged,
        measuredDrawP95Ms: p95(durations), measuredRafP95Ms: p95(intervals) }
    }, mode)
    results.push(report)
    console.log(JSON.stringify(report))
    assert.deepEqual(report.burst, { base: 12, twinkle: 12, reactUnchanged: true })
    assert.deepEqual(report.missed, [], 'Every live camera frame paints both layers while the pointer is held')
    for (const key of ['baseMatches', 'twinkleMatches', 'noStaleRepaint', 'twinklesWhileHeld', 'otherUnchanged']) assert.equal(report[key], true, key)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForTimeout(150)
  const staticFrames = await page.evaluate(async () => {
    const canvases = document.querySelectorAll('[data-audit="active"] canvas')
    const before = [...canvases].slice(0, 2).map(canvas => canvas.toDataURL())
    window.starfieldAudit.active.resetViewport({ zoom: 2, offset: { x: -600, y: 200 } })
    await new Promise(resolve => setTimeout(resolve, 100))
    return before.every((pixels, i) => pixels === canvases[i].toDataURL())
  })
  assert.equal(staticFrames, true, 'Reduced motion preserves a stationary starfield')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.getByRole('button', { name: 'Mount active', exact: true }).click()
  await page.locator('[data-audit="active"] canvas').first().waitFor({ state: 'detached' })
  await page.evaluate(() => window.starfieldAudit.active.resetViewport({ zoom: .8, offset: { x: 120, y: -30 } }))
  await page.getByRole('button', { name: 'Mount active', exact: true }).click()
  await page.waitForTimeout(100)
  assert.equal(await page.locator('[data-audit="active"] canvas').first().evaluate(canvas => canvas.width === Math.round(900 * Math.min(devicePixelRatio || 1, 1.5))), true)
  assert.deepEqual(errors, [])
  const artifact = path.resolve('.artifacts/canvas-starfield-camera')
  fs.mkdirSync(artifact, { recursive: true })
  fs.writeFileSync(path.join(artifact, 'result.json'), JSON.stringify({ results, reducedMotion: true, remount: true, errors }, null, 2))
} finally { if (app) await app.close(); server.close() }
