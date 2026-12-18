// Real desktop smoke test, with disposable projects/settings and no model requests.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-performance-ui-'))
const id = 'performance-test'
const projects = path.join(root, 'projects')
const project = path.join(projects, `test-${id}`)
fs.mkdirSync(path.join(project, '.oxlyc'), { recursive: true })
fs.mkdirSync(path.join(project, 'assets'), { recursive: true })
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path
for (const [name, args] of [
  ['image.png', ['-f', 'lavfi', '-i', 'color=red:s=2048x1152', '-frames:v', '1']],
  ['video.mp4', ['-f', 'lavfi', '-i', 'color=blue:s=640x360:r=10', '-t', '2', '-c:v', 'libx264']],
]) execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args, '-threads', '1', path.join(project, 'assets', name)], { windowsHide: true })
const nodes = ['image', 'video'].map((type, index) => ({
  id: `${type}-node`, kind: 'asset', categoryId: 'shots', title: type,
  // Leave enough room for normalized media width, the drag and connection handles.
  position: { x: 100 + index * 724, y: 180 }, size: { width: 340, height: 240 }, status: 'success',
  result: { id: type, type, url: `oxlyc-local://asset/${id}/assets/${type === 'image' ? 'image.png' : 'video.mp4'}`, createdAt: 1 },
  meta: { imageWidth: 640, imageHeight: 360, videoDuration: type === 'video' ? 2 : undefined },
}))
const payload = { workbenchDocument: null, timeline: null, generationCanvas: { nodes, edges: [], selectedNodeIds: [], groups: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } } }
const record = { id, name: '性能模式验证', version: 2, createdAt: 1, updatedAt: 1, revision: 1, lastKnownRootPath: project, ...payload, payload }
for (const file of ['project.json', '.oxlyc/project.json']) fs.writeFileSync(path.join(project, file), JSON.stringify(record))
const app = await electron.launch({ executablePath: require('electron'), args: ['.', `--user-data-dir=${path.join(root, 'chromium')}`], cwd,
  env: { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_ELECTRON_USER_DATA_DIR: path.join(root, 'chromium'), OXLYC_SETTINGS_DIR: path.join(root, 'settings'), OXLYC_PROJECTS_DIR: projects } })
try {
  const win = await app.firstWindow()
  await win.waitForLoadState('load')
  await win.setViewportSize({ width: 1500, height: 940 })
  await win.emulateMedia({ reducedMotion: 'no-preference' })
  await win.evaluate(() => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc.canvas-appearance.v1', JSON.stringify({ style: 'dots', color: 'default', starfield: true }))
    localStorage.setItem('oxlyc.canvas-theme.v1', 'flow')
  })
  await win.reload()
  const card = win.locator('[data-project-card]', { hasText: '性能模式验证' }).first()
  await card.waitFor({ state: 'visible', timeout: 20000 })
  await card.dblclick()
  const generation = win.getByRole('button', { name: '画布', exact: true }).first()
  if (await generation.isVisible()) await generation.click()
  const video = win.locator('[data-node-id="video-node"]')
  const image = win.locator('[data-node-id="image-node"]')
  await video.waitFor({ state: 'visible', timeout: 20000 })
  // The diagnostic isolation must be off; drag a real media node and verify
  // the asynchronous autosave reaches the project file without losing assets.
  assert.equal(await win.locator('[data-drag-isolation-trial="true"]').count(), 0)
  const syncCallLog = path.join(root, 'sync-project-calls.log')
  await app.evaluate(({ ipcMain }, logPath) => {
    const files = process.getBuiltinModule('fs')
    files.writeFileSync(logPath, '')
    for (const channel of ['oxlyc:projects:list', 'oxlyc:projects:read', 'oxlyc:projects:save']) {
      ipcMain.on(channel, () => files.appendFileSync(logPath, `${channel}\n`))
    }
  }, syncCallLog)
  await win.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
  const moving = win.locator('.category-flow[data-moving=true]')
  await moving.waitFor()
  // Opening the project can leave the auto-expanding asset panel over the drag target.
  await win.mouse.move(785, 201)
  await win.locator('[data-asset-browser-scroll]').waitFor({ state: 'hidden' })
  await image.waitFor({ state: 'visible' })
  await image.evaluate(el => Promise.all(el.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))))
  const imageBounds = await image.boundingBox()
  assert.ok(imageBounds)
  await win.mouse.move(imageBounds.x + 30, imageBounds.y + 12)
  await win.mouse.down()
  await win.mouse.move(imageBounds.x + 90, imageBounds.y + 52, { steps: 12 })
  await win.mouse.up()
  let persistedDrag = false
  for (let attempt = 0; attempt < 50; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    const saved = JSON.parse(fs.readFileSync(path.join(project, '.oxlyc/project.json'), 'utf8'))
    const savedNodes = (saved.payload?.generationCanvas ?? saved.generationCanvas)?.nodes ?? []
    const moved = savedNodes.find((node) => node.id === 'image-node')
    if (moved && (moved.position.x !== 100 || moved.position.y !== 180)) {
      assert.equal(moved.result.url, nodes[0].result.url)
      assert.ok(savedNodes.some((node) => node.id === 'video-node'))
      persistedDrag = true
      break
    }
  }
  assert.ok(persistedDrag, 'real node drag must autosave while keeping media references')
  assert.equal(fs.readFileSync(syncCallLog, 'utf8'), '',
    'drag/autosave must not call synchronous project list/read/save IPC')
  const normal = win.getByRole('button', { name: '进入性能模式', exact: true })
  await normal.waitFor()
  const starfield = win.locator('.generation-canvas-v2__stage .creation-starfield__canvas')
  await starfield.waitFor()
  assert.equal(await normal.getAttribute('aria-pressed'), 'false')
  // Probe real compiled styles without relying on animation timing or model jobs.
  await win.evaluate(() => {
    const probe = document.createElement('div')
    probe.id = 'performance-style-probe'
    probe.style.cssText = 'position:fixed;left:-2000px;pointer-events:none'
    probe.innerHTML = `<div class="generation-canvas-v2__connection-highlight"></div>
      <div class="generation-canvas-v2-node" style="transform:translate(12px,34px)">
        <div data-canvas-node-title="true" style="backdrop-filter:blur(8px);background-color:rgb(123,45,67)"></div>
        <div class="generation-canvas-v2-node__media-loading"></div>
        <button class="generation-canvas-v2-node__magic-reference-button">test</button>
      </div><div id="outside-canvas-probe" style="backdrop-filter:blur(8px)"></div>
      <svg class="cthink-logo"><rect class="cthink-logo__spectrum" width="28" height="28" /></svg>`
    document.body.append(probe)
  })
  const effects = () => win.evaluate(() => {
    const root = document.querySelector('#performance-style-probe')
    const style = (selector, pseudo) => getComputedStyle(root.querySelector(selector), pseudo)
    return {
      highlight: style('.generation-canvas-v2__connection-highlight').animationName,
      loading: style('.generation-canvas-v2-node__media-loading', '::before').content,
      glow: style('button').animationName,
      blur: style('[data-canvas-node-title]').backdropFilter,
      color: style('[data-canvas-node-title]').backgroundColor,
      transform: style('.generation-canvas-v2-node').transform,
      outside: style('#outside-canvas-probe').backdropFilter,
      cthinkLogo: style('.cthink-logo__spectrum').animationName,
    }
  })
  const normalEffects = await effects()
  assert.notEqual(normalEffects.highlight, 'none')
  assert.equal(normalEffects.cthinkLogo, 'none')
  // The current magic-reference design is static even in normal mode. Below,
  // still verify the performance override and exact restoration of its baseline.
  const previewInfo = () => win.evaluate(projectId => window.oxlycDesktop.previewCache.info(projectId), id)
  const initialCache = await previewInfo()
  await normal.click()
  await starfield.waitFor({ state: 'detached' })
  await win.locator('.category-flow[data-moving=false]').waitFor()
  const reducedEffects = await effects()
  assert.equal(reducedEffects.highlight, 'none')
  assert.equal(reducedEffects.cthinkLogo, 'none')
  assert.equal(reducedEffects.glow, 'none')
  assert.equal(reducedEffects.loading, 'none')
  assert.equal(reducedEffects.blur, 'none')
  for (const key of ['color', 'transform', 'outside']) assert.equal(reducedEffects[key], normalEffects[key])
  // The bitmap renderer and its native image fallback must both display the test media.
  const preview = node => node.locator('img[src^="oxlyc-local://preview/"], canvas[data-node-preview-bitmap=true][data-preview-width]')
  await win.waitForFunction(() => document.querySelector('[aria-label="退出性能模式"]')?.title.includes('新生成 2'))
  for (const [node, channel] of [[image, 0], [video, 2]]) {
    await preview(node).waitFor({ state: 'visible', timeout: 20000 })
    const pixel = await preview(node).evaluate(el => {
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(el, 0, 0, 1, 1)
      return Array.from(ctx.getImageData(0, 0, 1, 1).data)
    })
    assert.ok(pixel[channel] > 215 && pixel[1] < 40, 'rendered thumbnail matches the original color')
  }
  assert.equal(await video.locator('video').count(), 0)
  assert.ok((await video.textContent()).includes('0:02'))
  assert.equal(await video.locator('.tabler-icon-player-play-filled').count(), 1)
  const before = await previewInfo()
  assert.equal(before.files - initialCache.files, 2, 'two canvas previews in addition to any library thumbnails')
  await win.screenshot({ path: path.join(root, 'performance.png') })
  await preview(video).dblclick()
  await win.locator('[role="dialog"] video').waitFor({ timeout: 10000 })
  const full = await win.locator('[role="dialog"] video').getAttribute('src')
  assert.ok(full.includes('/assets/video.mp4'))
  await win.keyboard.press('Escape')
  await win.getByRole('button', { name: '退出性能模式', exact: true }).click()
  await starfield.waitFor()
  await moving.waitFor()
  await video.locator('video').waitFor({ timeout: 10000 })
  assert.deepEqual(await effects(), normalEffects)
  assert.equal(await win.locator('html').getAttribute('data-canvas-performance'), null)
  const retained = await win.evaluate((projectId) => window.oxlycDesktop.previewCache.info(projectId), id)
  assert.equal(retained.bytes, before.bytes)
  const timestamps = Object.fromEntries(fs.readdirSync(before.path).map((name) => [name, fs.statSync(path.join(before.path, name)).mtimeMs]))
  const reentryStarted = Date.now()
  await win.getByRole('button', { name: '进入性能模式', exact: true }).click()
  await preview(image).waitFor({ state: 'visible', timeout: 10000 })
  await preview(video).waitFor({ state: 'visible', timeout: 10000 })
  const cacheReentryMs = Date.now() - reentryStarted
  const mode = win.getByRole('button', { name: '退出性能模式', exact: true })
  assert.ok((await mode.getAttribute('title')).includes('已复用 2，新生成 0'))
  for (const [name, timestamp] of Object.entries(timestamps)) assert.equal(fs.statSync(path.join(before.path, name)).mtimeMs, timestamp)
  await win.getByRole('button', { name: '素材库', exact: true }).first().click()
  const browser = win.locator('[data-asset-browser-scroll]')
  await browser.waitFor({ state: 'visible', timeout: 10000 })
  await browser.locator('[data-asset-browser-preview] img[src^="oxlyc-local://preview/"]').first().waitFor({ state: 'visible', timeout: 10000 })
  assert.equal(await browser.locator('video').count(), 0)
  assert.ok(await browser.locator('[data-asset-browser-preview] .tabler-icon-player-play-filled').count())
  const videoCard = browser.locator('button').filter({ has: win.locator('.tabler-icon-player-play-filled') }).first()
  await videoCard.click()
  await win.locator('[role="dialog"] video').waitFor({ timeout: 10000 })
  assert.ok((await win.locator('[role="dialog"] video').getAttribute('src')).includes('/assets/video.mp4'))
  await win.keyboard.press('Escape')
  await mode.click()
  await moving.waitFor()
  // Local assets use cached thumbnails in both modes. Reopen the panel if it auto-hid.
  if (!await browser.isVisible()) await win.getByRole('button', { name: '素材库', exact: true }).first().hover()
  await browser.waitFor({ state: 'visible' })
  assert.equal(await browser.locator('[data-asset-browser-preview]').count(), 2)
  await win.getByRole('button', { name: '设置', exact: true }).click()
  const settings = win.getByRole('dialog', { name: '设置', exact: true })
  await settings.locator('[data-settings-tab=general]').click()
  const cacheTitle = settings.getByRole('heading', { name: '画布性能与预览缓存' })
  await cacheTitle.scrollIntoViewIfNeeded()
  await settings.getByRole('button', { name: '退出性能模式并清理预览缓存' }).click()
  await win.waitForFunction((projectId) => window.oxlycDesktop.previewCache.info(projectId).then((value) => value.files === 0), id)
  const custom = path.join(root, 'custom-cache')
  fs.mkdirSync(custom)
  await app.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }) }, custom)
  await settings.getByRole('button', { name: '选择缓存文件夹' }).click()
  await win.waitForFunction((directory) => document.body.innerText.includes(directory), custom)
  await cacheTitle.scrollIntoViewIfNeeded()
  await win.screenshot({ path: path.join(root, 'settings.png') })
  const cleared = await win.evaluate((projectId) => window.oxlycDesktop.previewCache.info(projectId), id)
  assert.equal(cleared.files, 0)
  assert.equal(cleared.directory, custom)
  assert.ok(fs.existsSync(path.join(project, 'assets', 'video.mp4')))
  console.log(JSON.stringify({ normalDefault: true, cachedImage: true, videoPosterAndDuration: true, fullScreenOriginal: true, modeRestored: true, retentionAndClear: true, settingsCustomFolder: true, cacheReentryMs, cacheFilesUnchanged: true, screenshot: path.join(root, 'performance.png'), settingsScreenshot: path.join(root, 'settings.png') }))
} catch (error) {
  const win = app.windows()[0]
  if (win) { await win.screenshot({ path: path.join(root, 'failure.png') }).catch(() => {}); console.log((await win.locator('body').innerText()).slice(-5000)) }
  console.error('Artifacts:', root)
  throw error
} finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}) }
