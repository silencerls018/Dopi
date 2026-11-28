import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hover-preview-test-'))
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path
for (const [extension, args] of [
  ['png', ['-f', 'lavfi', '-i', 'testsrc=size=320x200', '-frames:v', '1']],
  ['mp4', ['-f', 'lavfi', '-i', 'testsrc=size=320x200:rate=15', '-t', '20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']],
]) execFileSync(ffmpeg, ['-v', 'error', '-y', ...args, '-threads', '1', path.join(temp, `media.${extension}`)], { windowsHide: true })
const server = http.createServer((request, response) => {
  const video = request.url?.endsWith('.mp4')
  const file = path.join(temp, `media.${video ? 'mp4' : 'png'}`)
  response.writeHead(200, { 'Access-Control-Allow-Origin': request.headers.origin || 'http://127.0.0.1:5341', 'Access-Control-Allow-Credentials': 'true', 'Content-Type': video ? 'video/mp4' : 'image/png', 'Content-Length': fs.statSync(file).size })
  fs.createReadStream(file).pipe(response)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const renderer = process.env.OXLYC_TEST_RENDERER_URL || 'http://127.0.0.1:5341'
const url = `${renderer}/tests/ux/hover-media-preview.fixture.html?media=${encodeURIComponent(`http://127.0.0.1:${server.address().port}`)}`
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');
app.setPath('userData',${JSON.stringify(path.join(temp, 'user-data'))});
app.whenReady().then(()=>{const win=new BrowserWindow({show:false,width:1500,height:950,webPreferences:{backgroundThrottling:false}});win.webContents.setAudioMuted(true);win.loadURL(${JSON.stringify(url)});});`)
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: process.cwd() })
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
  const node = type => page.locator(`article[data-node-id="${type}"]`)
  const tile = name => page.locator(`[data-preview-asset-id][title="${name}"]`)
  const dialog = page.getByRole('dialog')
  const selected = () => page.evaluate(() => window.hoverTest.store.getState().selectedNodeIds)
  await node('image').waitFor({ timeout: 60000 }).catch(async error => {
    console.error(await page.locator('body').innerText())
    throw error
  })
  await tile('Hover image').waitFor()
  for (const type of ['image', 'video']) {
    await node(type).hover()
    assert.deepEqual(await selected(), [])
    await page.keyboard.down('Space')
    await dialog.waitFor()
    await page.keyboard.down('Space')
    await page.keyboard.up('Space')
    assert.equal(await dialog.count(), 1)
    assert.equal(await page.locator('.generation-canvas-v2__stage').getAttribute('data-space-pan'), null)
    assert.deepEqual(await selected(), [])
    if (type === 'video') {
      await dialog.locator('video').waitFor()
      await page.waitForFunction(() => document.querySelector('[role="dialog"] video')?.readyState >= 2)
    }
    await page.keyboard.press('Space')
    await dialog.waitFor({ state: 'detached' })
    await tile(`Hover ${type}`).hover()
    await page.keyboard.press('Space')
    await dialog.waitFor()
    assert.deepEqual(await selected(), [])
    await page.keyboard.press('Space')
    await dialog.waitFor({ state: 'detached' })
  }
  // A search field keeps ordinary spaces even when the pointer is over media.
  const search = page.locator('aside input').first()
  await search.focus()
  await node('image').hover()
  await page.keyboard.press('Space')
  assert.equal(await search.inputValue(), ' ')
  assert.equal(await dialog.count(), 0)
  await search.fill('')
  await search.evaluate(input => input.blur())
  // Pointer movement alone keeps the menu open. Hiding the kept-alive sidebar
  // dismisses it, and showing the sidebar again cannot resurrect it.
  const menu = page.getByRole('menu')
  await tile('Other image').click({ button: 'right' })
  await menu.getByRole('menuitem', { name: '定位到 1-2', exact: true }).hover()
  await menu.getByRole('menuitem', { name: '删除', exact: true }).hover()
  assert.equal(await menu.isVisible(), true)
  await node('image').hover()
  assert.equal(await menu.isVisible(), true)
  assert.deepEqual(await selected(), [])
  await search.hover()
  assert.equal(await menu.isVisible(), true)
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('hover-test-sidebar-active', { detail: false })))
  await menu.waitFor({ state: 'detached' })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('hover-test-sidebar-active', { detail: true })))
  await tile('Other image').waitFor()
  assert.equal(await menu.count(), 0)
  await page.evaluate(() => window.hoverTest.store.getState().updateNode('image', { prompt: 'Preserve this live edit' }))
  await tile('Other image').click({ button: 'right' })
  const otherLocation = page.getByRole('menuitem', { name: '定位到 1-2', exact: true })
  assert.equal(await otherLocation.isEnabled(), true)
  assert.ok(await otherLocation.locator('svg circle').count() > 10)
  await otherLocation.click()
  await page.waitForFunction(() => window.hoverTest.canvases.getState().activeCanvasId === 'other'
    && window.hoverTest.store.getState().selectedNodeIds[0] === 'image')
  await page.waitForFunction(() => document.querySelector('[data-node-id="image"]')?.getAttribute('data-focus-flash') === 'true')
  assert.equal(await page.evaluate(() => window.hoverTest.store.getState().nodes[0].title), 'Other image')
  assert.equal(await page.evaluate(() => window.hoverTest.store.getState().nodes.length), 1)
  await tile('Hover image').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '定位到 1-1', exact: true }).click()
  await page.waitForFunction(() => window.hoverTest.canvases.getState().activeCanvasId === 'current'
    && window.hoverTest.store.getState().selectedNodeIds[0] === 'image')
  assert.equal(await page.evaluate(() => window.hoverTest.store.getState().nodes.find(node => node.id === 'image').prompt), 'Preserve this live edit')
  assert.equal(await page.evaluate(() => window.hoverTest.store.getState().nodes.length), 2)
  await page.waitForFunction(() => document.querySelector('[data-node-id="image"]')?.getAttribute('data-focus-flash') === 'true')
  // Double-click still uses the same node preview and the existing sidebar add action.
  await node('image').locator('.generation-canvas-v2-node__preview').dblclick()
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  const count = await page.evaluate(() => window.hoverTest.store.getState().nodes.length)
  await tile('Other image').dblclick()
  await page.waitForFunction(count => window.hoverTest.store.getState().nodes.length === count + 1, count)
  assert.equal(await dialog.count(), 0)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ spaceToggleImageAndVideo: true, heldSpaceDoesNotClose: true, noSelectionRequired: true, typingPreserved: true, menuStaysOnLeaveAndDismissesOnSidebarHide: true, crossCanvasLocateWithName: true, liveEditsPreserved: true, doubleClickPreserved: true }))
} finally {
  await app.close()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
}
