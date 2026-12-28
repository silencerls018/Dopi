// Real Electron renderer; isolated fixtures, no user projects or media.
// Builds its own isolated fixture unless OXLYC_TEST_RENDERER_URL is provided.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { build } from 'vite'

const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-optimization-test-'))
let server
let base = process.env.OXLYC_TEST_RENDERER_URL
if (!base) {
  const output = path.join(temp, 'renderer')
  await build({ logLevel: 'error', publicDir: false, build: { outDir: output, emptyOutDir: true,
    rollupOptions: { input: 'tests/ux/canvas-performance-optimizations.fixture.html' } } })
  server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const file = path.resolve(output, '.' + pathname)
    const css = pathname === '/tailwind.generated.css'
    if (!file.startsWith(output + path.sep)) { res.writeHead(403).end(); return }
    const target = css ? path.resolve('public/tailwind.generated.css') : file
    const type = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css' }[path.extname(target)] || 'application/octet-stream'
    fs.readFile(target, (error, data) => { res.writeHead(error ? 404 : 200, { 'content-type': type }); res.end(error ? '' : data) })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
}
const url = base + '/tests/ux/canvas-performance-optimizations.fixture.html'
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');
app.setPath('userData', ${JSON.stringify(path.join(temp, 'user-data'))});
app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{backgroundThrottling:false}});win.loadURL(${JSON.stringify(url)});});`)
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: process.cwd() })
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
  await page.locator('#asset-count').filter({ hasText: '1000' }).waitFor({ timeout: 30000 })
  const map = page.locator('.generation-canvas-v2__minimap')
  const root = map.locator('[data-minimap-node-count]')
  await page.locator('[data-minimap-raster]').waitFor()
  assert.equal(await root.locator(':scope > div').count(), 1)
  const clickMap = async () => {
    await map.click({ position: { x: 90, y: 60 } })
    return JSON.parse(await page.locator('#jump').textContent())
  }
  const normalJump = await clickMap()
  await page.getByRole('button', { name: 'Toggle mode', exact: true }).click()
  await page.locator('#mode').filter({ hasText: 'true' }).waitFor()
  await page.locator('[data-minimap-raster]').waitFor()
  assert.equal(await root.locator(':scope > div').count(), 1)
  assert.deepEqual(await clickMap(), normalJump)

  const bitmap = () => page.locator('[data-minimap-raster]').evaluate((canvas) => canvas.toDataURL())
  const beforePan = await bitmap()
  await page.getByRole('button', { name: 'Pan inside', exact: true }).click()
  assert.equal(await bitmap(), beforePan)
  await page.evaluate(() => {
    window.previousVisible = window.auditVisibleNodes
    window.previousAssets = window.auditAssetRefs
    window.auditDrawCount = 0
    window.originalFillRect = CanvasRenderingContext2D.prototype.fillRect
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      window.auditDrawCount++
      return window.originalFillRect.apply(this, args)
    }
  })
  await page.getByRole('button', { name: 'Pan one pixel', exact: true }).click()
  await page.waitForTimeout(180)
  assert.equal(await page.evaluate(() => window.auditVisibleNodes === window.previousVisible), true)
  assert.equal(await page.evaluate(() => window.auditAssetRefs === window.previousAssets), true)
  assert.equal(await page.evaluate(() => window.auditDrawCount), 0)

  const markers = root.locator('[data-minimap-new-count]')
  await page.getByRole('button', { name: 'Mark new' }).click()
  assert.equal(await markers.getAttribute('data-minimap-new-count'), '2', 'skip IDs outside this category')
  assert.equal(await markers.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  assert.equal(await markers.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  assert.equal(await bitmap(), beforePan)
  assert.equal(await page.evaluate(() => window.auditDrawCount), 0, 'new marks do not repaint the graph')
  await page.getByRole('button', { name: 'Seen', exact: true }).click()
  assert.equal(await markers.count(), 0)
  await page.getByRole('button', { name: 'Mark new' }).click()
  await page.getByRole('button', { name: 'Select first', exact: true }).click()
  const selectedBitmap = await bitmap()
  assert.notEqual(selectedBitmap, beforePan)
  await page.getByRole('button', { name: 'Change theme', exact: true }).click()
  const themedBitmap = await bitmap()
  assert.notEqual(themedBitmap, selectedBitmap)
  const drawsBeforeRename = await page.evaluate(() => window.auditDrawCount)
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  assert.equal(await page.locator('#first-asset').textContent(), 'Renamed')
  assert.equal(await bitmap(), themedBitmap)
  assert.equal(await page.evaluate(() => window.auditDrawCount), drawsBeforeRename, 'rename reuses geometry')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  assert.equal(await page.locator('#asset-count').textContent(), '999')
  assert.equal(await markers.getAttribute('data-minimap-new-count'), '1')
  await page.getByRole('button', { name: 'Pan outside', exact: true }).click()
  const outsideJump = await clickMap()
  await page.getByRole('button', { name: 'Toggle mode', exact: true }).click()
  await page.locator('[data-minimap-raster]').waitFor()
  assert.deepEqual(await clickMap(), outsideJump)
  // Drag-to-navigate remains functional in normal mode.
  const box = await map.boundingBox()
  await page.mouse.move(box.x + 30, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + 110, box.y + 70, { steps: 5 })
  await page.mouse.up()
  assert.notDeepEqual(JSON.parse(await page.locator('#jump').textContent()), outsideJump)

  await page.getByRole('button', { name: 'Toggle mode', exact: true }).click()
  await page.getByRole('button', { name: 'Ten thousand', exact: true }).click()
  await page.locator('#asset-count').filter({ hasText: '10000' }).waitFor()
  assert.equal(await root.getAttribute('data-minimap-node-count'), '10000')
  await page.getByRole('button', { name: 'Mark all' }).click()
  assert.equal(await markers.getAttribute('data-minimap-new-count'), '10000')
  assert.ok(await root.locator('*').count() < 10)
  const outlines = await markers.evaluate(el => el.querySelector('path').getAttribute('d').split('M').length - 1)
  assert.ok(outlines > 1 && outlines <= 18 * 12, 'dense markers share a footprint on the 180x120 map')
  const largeMapJump = await clickMap()
  await page.getByRole('button', { name: 'Mark new' }).click()
  // Simulate an unavailable 2D context: mode must still offer working navigation.
  await page.getByRole('button', { name: 'Toggle mode', exact: true }).click()
  await page.evaluate(() => { HTMLCanvasElement.prototype.getContext = () => null })
  // Geometry invalidation probes support again and retains DOM navigation.
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.locator('[data-minimap-raster]').waitFor({ state: 'detached' })
  assert.equal(await root.locator(':scope > div').count(), 10000)
  assert.equal(await markers.getAttribute('data-minimap-new-count'), '1', 'DOM fallback retains new-node markers')
  assert.deepEqual(await clickMap(), largeMapJump)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ minimapNavigation: true, newNodeMarkers: true, themeAndSelection: true, stablePan: true,
    assetRenameAndDelete: true, tenThousandNodesBoundedDom: true, canvasUnavailableFallback: true }))
} finally { await app.close(); server?.close() }
