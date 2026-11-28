import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-scale-'))
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path
for (const [extension, args] of [
  ['png', ['-f', 'lavfi', '-i', 'testsrc=size=1024x576', '-frames:v', '1']],
  ['mp4', ['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=15', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']],
  ['wav', ['-f', 'lavfi', '-i', 'sine=frequency=300:duration=30']],
]) execFileSync(ffmpeg, ['-v', 'error', '-y', ...args, '-threads', '1', path.join(temp, `media.${extension}`)], { windowsHide: true })
const server = http.createServer((request, response) => {
  const extension = request.url?.endsWith('.wav') ? 'wav' : request.url?.endsWith('.mp4') ? 'mp4' : 'png'
  const file = path.join(temp, `media.${extension}`)
  response.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': extension === 'wav' ? 'audio/wav' : extension === 'mp4' ? 'video/mp4' : 'image/png', 'Content-Length': fs.statSync(file).size })
  fs.createReadStream(file).pipe(response)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const media = `http://127.0.0.1:${server.address().port}`
const renderer = process.env.OXLYC_TEST_RENDERER_URL || 'http://127.0.0.1:5338'
const url = `${renderer}/tests/ux/canvas-scale.fixture.html?media=${encodeURIComponent(media)}`
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,protocol,net}=require('electron');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
protocol.registerSchemesAsPrivileged([{scheme:'oxlyc-local',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true}}]);
app.setPath('userData',${JSON.stringify(path.join(temp, 'user-data'))});
app.whenReady().then(()=>{protocol.handle('oxlyc-local',req=>net.fetch(${JSON.stringify(media)}+'/'+new URL(req.url).pathname.split('/').pop()));
const win=new BrowserWindow({show:true,width:1600,height:1000,webPreferences:{backgroundThrottling:false}});win.webContents.setAudioMuted(true);win.loadURL(${JSON.stringify(url)});});`)
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: process.cwd() })
const report = { mode: process.env.OXLYC_TEST_BUILD || 'development', cpu: os.cpus()[0]?.model,
  fixture: 'Actual GenerationCanvas + asset browser; 1/3 image, video, audio; N-1 edges. Unique media URLs serve repeated generated content, preview cache hits are mocked. No real project persistence or AI generation.', rows: [] }
try {
  const page = await app.firstWindow()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  report.cpuThrottlingRate = Number(process.env.OXLYC_SCALE_CPU_RATE || 1)
  assert.ok(Number.isFinite(report.cpuThrottlingRate) && report.cpuThrottlingRate >= 1)
  if (report.cpuThrottlingRate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: report.cpuThrottlingRate })
  const errors = []
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
  await page.locator('.generation-canvas-v2__stage').waitFor({ timeout: 40000 })
  await page.waitForTimeout(2000)
  const scroll = page.locator('[data-asset-browser-scroll]')
  assert.ok(await scroll.locator('button[draggable]').count() < 50)
  await scroll.evaluate((element) => { element.scrollTop = 9000 })
  await page.waitForTimeout(300)
  const beforeHide = await scroll.evaluate((element) => element.scrollTop)
  await page.getByRole('button', { name: 'Toggle assets', exact: true }).click()
  await page.getByRole('button', { name: 'Toggle assets', exact: true }).click()
  await page.waitForTimeout(300)
  const afterShow = await scroll.evaluate((element) => element.scrollTop)
  assert.ok(Math.abs(afterShow - beforeHide) < 3, `restores virtual grid scroll: ${beforeHide} -> ${afterShow}`)
  console.log('Virtual grid restoration passed')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: 'scale-2' } })))
  const audioPlayer = page.locator('[data-node-id="scale-2"] .audio-waveform-player')
  await audioPlayer.locator('.audio-waveform-toggle').click()
  const audioElement = await audioPlayer.locator('audio').elementHandle()
  await page.waitForFunction(() => !document.querySelector('[data-node-id="scale-2"] audio').paused)
  console.log('Current waveform player started')
  await page.evaluate(() => window.scaleTest.canvas.getState().updateNode('scale-2', { position: { x: 90000, y: 90000 } }))
  await page.locator('.generation-canvas-v2-node[data-node-id="scale-2"]').waitFor({ state: 'detached' })
  assert.equal(await audioElement.evaluate(audio => audio.paused && !audio.hasAttribute('src')), true, 'unmounted current players release their media')
  for (const count of process.env.OXLYC_SCALE_VIEWS_ONLY ? [] : [1000, 5000, 10000]) {
    await page.evaluate(async (count) => { window.scaleTest.load(count); await window.scaleTest.reset() }, count)
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: 'scale-505' } })))
    await page.waitForTimeout(1500)
    const stage = page.locator('.generation-canvas-v2__stage')
    const box = await stage.boundingBox()
    const beforeMetrics = (await cdp.send('Performance.getMetrics')).metrics
    await page.evaluate(() => {
      window.frameSamples = []
      window.frameRunning = true
      let last = performance.now()
      function tick(now) { if (!window.frameRunning) return; window.frameSamples.push(now - last); last = now; requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    })
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8)
    await page.mouse.down({ button: 'middle' })
    for (let index = 0; index < 100; index++) {
      await page.mouse.move(box.x + box.width * 0.8 - index * 4, box.y + box.height * 0.8 - index * 2)
      await page.waitForTimeout(16)
    }
    await page.mouse.up({ button: 'middle' })
    const metrics = await page.evaluate(() => {
      window.frameRunning = false
      const samples = window.frameSamples.slice(2).sort((a, b) => a - b)
      return { frameP50: samples[Math.floor(samples.length * 0.5)], frameP95: samples[Math.floor(samples.length * 0.95)],
        frameP99: samples[Math.floor(samples.length * 0.99)], over50ms: samples.filter((n) => n > 50).length,
        frames: samples.length, renderedNodes: document.querySelectorAll('.generation-canvas-v2-node').length,
        transform: document.querySelector('.generation-canvas-v2__canvas').style.transform,
        assetTiles: document.querySelectorAll('[data-asset-browser-scroll] button[draggable]').length,
        audioElements: document.querySelectorAll('audio').length,
        playingAudioElements: [...document.querySelectorAll('audio')].filter((audio) => !audio.paused && !audio.ended).length,
        heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null }
    })
    const afterMetrics = (await cdp.send('Performance.getMetrics')).metrics
    metrics.mainThreadSeconds = Object.fromEntries(['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration'].map((name) => [name,
      afterMetrics.find((item) => item.name === name).value - beforeMetrics.find((item) => item.name === name).value]))
    report.rows.push({ count, ...metrics })
    assert.ok(metrics.assetTiles < 50)
    assert.ok(metrics.renderedNodes > 0, 'benchmark must remain in the populated canvas')
    // The current waveform player owns one media element per mounted audio card.
    // Bound residency to mounted cards and playback to one; detach cleanup is tested above.
    assert.ok(metrics.audioElements <= metrics.renderedNodes)
    assert.ok(metrics.playingAudioElements <= 1)
    await page.evaluate(() => {
      window.frameSamples = []; window.frameRunning = true
      let last = performance.now()
      function tick(now) { if (!window.frameRunning) return; window.frameSamples.push(now - last); last = now; requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    })
    await page.keyboard.down('Control')
    for (let i = 0; i < 24; i++) { await page.mouse.wheel(0, i < 12 ? -30 : 30); await page.waitForTimeout(32) }
    await page.keyboard.up('Control')
    report.rows.at(-1).zoom = await page.evaluate(() => {
      window.frameRunning = false
      const times = window.frameSamples.slice(2).sort((a,b) => a-b)
      return { frameP95: times[Math.floor(times.length * .95)], frameP99: times[Math.floor(times.length * .99)], frames: times.length }
    })
    // Double-clicking a virtualized asset still creates and reveals a usable card.
    await scroll.locator('button[draggable]').first().dblclick()
    await page.waitForTimeout(400)
    const inserted = await page.evaluate(() => {
      const state = window.scaleTest.canvas.getState()
      return { count: state.nodes.length, selected: state.selectedNodeIds[0] }
    })
    assert.equal(inserted.count, count + 1)
    const insertedBox = await page.locator(`.generation-canvas-v2-node[data-node-id="${inserted.selected}"]`).boundingBox()
    assert.ok(insertedBox && insertedBox.x + insertedBox.width > box.x && insertedBox.x < box.x + box.width
      && insertedBox.y + insertedBox.height > box.y && insertedBox.y < box.y + box.height)
    report.rows.at(-1).doubleClickInsertionVisible = true
    console.log(JSON.stringify(report.rows.at(-1)))
  }
  // Exercise distant coordinates and the widest supported view as well.
  if (process.env.OXLYC_SCALE_VIEWS_ONLY) await page.evaluate(async () => { window.scaleTest.load(10000); await window.scaleTest.reset() })
  report.extraViews = []
  for (const view of ['distant', 'overview']) {
    if (view === 'distant') {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: 'scale-9595' } })))
    } else {
      // Center a dense interior before changing zoom; focus uses the category's saved zoom.
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: 'scale-5050' } })))
      await page.waitForTimeout(400)
      await page.keyboard.down('Control')
      for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(40) }
      await page.keyboard.up('Control')
    }
    await page.waitForTimeout(1800)
    const box = await page.locator('.generation-canvas-v2__stage').boundingBox()
    const beforeMetrics = (await cdp.send('Performance.getMetrics')).metrics
    await page.evaluate(() => {
      window.frameSamples = []; window.frameRunning = true
      window.movingAttributeWrites = 0
      window.movingObserver = new MutationObserver((records) => { window.movingAttributeWrites += records.length })
      window.movingObserver.observe(document.querySelector('.generation-canvas-v2__stage'), { attributes: true, attributeFilter: ['data-viewport-moving'] })
      let last = performance.now()
      function tick(now) { if (!window.frameRunning) return; window.frameSamples.push(now - last); last = now; requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    })
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down({ button: 'middle' })
    for (let i = 0; i < 100; i++) {
      await page.mouse.move(box.x + box.width / 2 - i * 2, box.y + box.height / 2 - i)
      await page.waitForTimeout(16)
    }
    await page.mouse.up({ button: 'middle' })
    const result = await page.evaluate(() => {
      window.frameRunning = false
      window.movingObserver.disconnect()
      const times = window.frameSamples.slice(2).sort((a,b) => a-b)
      return { frameP95: times[Math.floor(times.length * .95)], frameP99: times[Math.floor(times.length * .99)],
        movingAttributeWrites: window.movingAttributeWrites,
        frames: times.length, renderedNodes: document.querySelectorAll('.generation-canvas-v2-node').length,
        transform: document.querySelector('.generation-canvas-v2__canvas').style.transform }
    })
    const afterMetrics = (await cdp.send('Performance.getMetrics')).metrics
    result.mainThreadSeconds = Object.fromEntries(['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration'].map((name) => [name,
      afterMetrics.find((item) => item.name === name).value - beforeMetrics.find((item) => item.name === name).value]))
    report.extraViews.push({ view, ...result })
    if (view === 'overview') assert.match(result.transform, /scale\(0\.2\)/)
    console.log(JSON.stringify(report.extraViews.at(-1)))
    assert.ok(result.movingAttributeWrites <= 4, `pan must not rewrite unchanged stage flags every frame: ${result.movingAttributeWrites}`)
  }
  // Performance-mode overview keeps media recognizable while dropping full card subscriptions.
  assert.ok(await page.locator('[data-lightweight-media="image"]').count() > 0)
  assert.ok(await page.locator('[data-lightweight-media="video"]').count() > 0)
  assert.equal(await page.locator('[data-render-mode="lightweight"] video').count(), 0)
  const dragTarget = await page.locator('[data-lightweight-media="image"]').evaluateAll((elements) => {
    const stage = document.querySelector('.generation-canvas-v2__stage').getBoundingClientRect()
    return elements.map((element) => {
      const box = element.getBoundingClientRect()
      return { id: element.closest('[data-node-id]').dataset.nodeId, x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }).filter((item) => item.x > stage.left + 120 && item.x < stage.right - 120 && item.y > stage.top + 120 && item.y < stage.bottom - 120)
      .sort((a, b) => Math.hypot(a.x - (stage.left + stage.width / 2), a.y - (stage.top + stage.height / 2))
        - Math.hypot(b.x - (stage.left + stage.width / 2), b.y - (stage.top + stage.height / 2)))[0]
  })
  assert.ok(dragTarget, 'overview needs a fully visible image card for the first-drag regression')
  const originalPosition = await page.evaluate(id => window.scaleTest.canvas.getState().nodes.find(node => node.id === id).position, dragTarget.id)
  const dragCard = page.locator(`.generation-canvas-v2-node[data-node-id="${dragTarget.id}"]`)
  await page.mouse.move(dragTarget.x, dragTarget.y)
  await page.mouse.down()
  assert.equal(await dragCard.getAttribute('data-render-mode'), 'lightweight')
  await page.mouse.move(dragTarget.x + 45, dragTarget.y + 30, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(id => !document.querySelector(`.generation-canvas-v2-node[data-node-id="${id}"]`)?.hasAttribute('data-render-mode'), dragTarget.id)
  const movedPosition = await page.evaluate(id => window.scaleTest.canvas.getState().nodes.find(node => node.id === id).position, dragTarget.id)
  assert.notDeepEqual(movedPosition, originalPosition, 'the first pointer gesture must move an overview card')
  await page.evaluate(() => window.scaleTest.canvas.getState().undo())
  assert.deepEqual(await page.evaluate(id => window.scaleTest.canvas.getState().nodes.find(node => node.id === id).position, dragTarget.id), originalPosition)
  await page.evaluate(() => window.scaleTest.setPerformanceMode(false))
  await page.waitForFunction(() => document.querySelectorAll('[data-render-mode="lightweight"]').length === 0)
  await page.evaluate(() => window.scaleTest.setPerformanceMode(true))
  await page.waitForFunction(() => document.querySelectorAll('[data-lightweight-media]').length > 0)
  report.performanceModeChecks = { overviewImages: true, overviewVideoCovers: true, firstDrag: true, undoDrag: true, normalModeRestored: true }
  report.processMemory = await app.evaluate(({ app }) => app.getAppMetrics().map(({ type, memory }) => ({ type, ...memory })))
  if (process.env.OXLYC_SCALE_SCREENSHOT) await page.screenshot({ path: process.env.OXLYC_SCALE_SCREENSHOT })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: 'scale-2' } })))
  await audioPlayer.locator('.audio-waveform-toggle').click()
  const deletedAudio = await audioPlayer.locator('audio').elementHandle()
  await page.evaluate(() => window.scaleTest.canvas.getState().deleteNode('scale-2'))
  await audioPlayer.waitFor({ state: 'detached' })
  assert.equal(await deletedAudio.evaluate(audio => audio.paused && !audio.hasAttribute('src')), true)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.resolve(process.env.OXLYC_SCALE_OUTPUT || 'docs/archive/audit/2026-09-05-canvas-scale-results.json'), JSON.stringify(report, null, 2))
} finally { await app.close(); server.closeAllConnections(); server.close() }
