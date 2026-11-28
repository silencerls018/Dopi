// Isolated real Electron renderer: no user projects, generation requests or user-data.
// Build: pnpm exec vite build --mode production --config tests/ux/canvas-minimap-navigation.vite.config.ts
// Run: node tests/ux/canvas-minimap-navigation.e2e.mjs
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-minimap-test-'))
const fixtureRoot = path.resolve('.artifacts/minimap-production')
const fixturePath = path.join(fixtureRoot, 'tests/ux/canvas-minimap-navigation.fixture.html')
assert.ok(fs.existsSync(fixturePath), 'Build the minimap fixture first (see commands above)')
fs.copyFileSync('public/tailwind.generated.css', path.join(fixtureRoot, 'tailwind.generated.css'))
const url = pathToFileURL(fixturePath).href
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');
app.setPath('userData', ${JSON.stringify(path.join(temp, 'user-data'))});
app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{backgroundThrottling:false}});win.loadURL(${JSON.stringify(url)});});`)
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: process.cwd() })
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error.stack) })
  const map = page.locator('.generation-canvas-v2__minimap')
  await map.waitFor({ timeout: 30000 })
  await page.waitForTimeout(500) // initial fit + canvas transform synchronization
  const transform = () => page.locator('.generation-canvas-v2__canvas').evaluate(el => el.style.transform)
  for (const performanceMode of [false, true]) {
    await page.evaluate(value => window.minimapTest.setCanvasPerformanceMode(value), performanceMode)
    const box = await map.boundingBox()
    // Captured pointer moves well outside the map, with a render between moves.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width + 200, box.y - 250)
    await page.waitForTimeout(30)
    const atEdge = await transform()
    for (let i = 0; i < 12; i++) {
      await page.mouse.move(box.x + box.width + 200 + i, box.y - 250 - i)
      await page.waitForTimeout(17)
    }
    const afterMoves = await transform()
    assert.equal(afterMoves, atEdge, 'out-of-map movement must stay at the same bounded canvas point')
    await page.mouse.up()
    await page.mouse.move(box.x + 40, box.y + 40)
    assert.equal(await transform(), afterMoves, 'released drag must not navigate')

    // A fresh gesture uses the updated map, then cancellation/blur stops it.
    await page.mouse.down()
    await page.mouse.move(box.x + 110, box.y + 80)
    await page.waitForTimeout(30)
    assert.notEqual(await transform(), afterMoves, 'next gesture must still navigate')
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    const afterBlur = await transform()
    await page.mouse.move(box.x + 150, box.y + 100)
    assert.equal(await transform(), afterBlur, 'window blur must end navigation')
    await page.mouse.up()
    console.log(`Minimap drag passed (performanceMode=${performanceMode})`)
  }

  // Reproduce the reported next step: create a video in this viewport and drag it.
  const id = await page.evaluate(() => {
    const store = window.minimapTest.canvas.getState()
    return store.addNode({ kind: 'video', categoryId: 'shots' }).id
  })
  await page.waitForTimeout(200)
  const node = page.locator(`.generation-canvas-v2-node[data-node-id="${id}"]`)
  await node.waitFor()
  await page.waitForFunction(id => document.querySelector(`.generation-canvas-v2-node[data-node-id="${id}"]`)?.getAttribute('data-appear') !== 'true', id)
  const before = await page.evaluate(id => window.minimapTest.canvas.getState().nodes.find(n => n.id === id).position, id)
  assert.ok(Math.abs(before.x) < 100000 && Math.abs(before.y) < 100000, 'new node position must remain usable')
  const nodeBox = await node.boundingBox()
  const zoom = await page.evaluate(() => window.minimapTest.canvas.getState().canvasZoom)
  await page.mouse.move(nodeBox.x + 100, nodeBox.y + 120)
  await page.mouse.down()
  await page.mouse.move(nodeBox.x + 180, nodeBox.y + 170, { steps: 8 })
  await page.mouse.up()
  const after = await page.evaluate(id => window.minimapTest.canvas.getState().nodes.find(n => n.id === id).position, id)
  assert.ok(Math.abs(after.x - before.x - 80 / zoom) < 2, `new node must drag horizontally: ${JSON.stringify({ before, after, zoom })}`)
  assert.ok(Math.abs(after.y - before.y - 50 / zoom) < 2, 'new node must drag vertically')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ boundedMinimapDrag: true, domAndRaster: true, releaseAndBlur: true, newVideoNodeDraggable: true }))
} finally { await app.close() }
