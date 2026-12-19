// Real Electron walk: the left asset browser keeps its DOM/scroll/thumbnails alive and
// opens videos through the exact same enlarged player used by canvas nodes.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-asset-browser-keep-alive-'))
const settingsDir = path.join(root, 'settings')
const projectsDir = path.join(root, 'projects')
const projectId = 'asset-browser-keep-alive'
const projectRoot = path.join(projectsDir, projectId)
const importedDir = path.join(projectRoot, 'assets', 'imported')
fs.mkdirSync(path.join(projectRoot, '.oxlyc'), { recursive: true })
fs.mkdirSync(importedDir, { recursive: true })
fs.mkdirSync(settingsDir, { recursive: true })

const onePixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
for (let index = 1; index <= 48; index += 1) {
  fs.writeFileSync(path.join(importedDir, `素材-${String(index).padStart(2, '0')}.png`), onePixelPng)
}
const videoName = '素材库统一播放器.mp4'
const encode = spawnSync(require('@ffmpeg-installer/ffmpeg').path, [
  '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=24',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(importedDir, videoName),
], { timeout: 120_000 })
if (encode.status !== 0) throw new Error(`fixture encode failed: ${encode.stderr?.toString().slice(-300)}`)

const generationCanvas = { nodes: [], edges: [], selectedNodeIds: [], groups: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } }
const payload = { workbenchDocument: null, timeline: null, generationCanvas, storyboardPlan: null, storyboardPlanCommitted: false }
const project = {
  id: projectId, name: '素材库现场保留验收', version: 2,
  createdAt: 1, updatedAt: 1, savedAt: 1, revision: 1,
  lastKnownRootPath: projectRoot,
  payload,
}
fs.writeFileSync(path.join(projectRoot, '.oxlyc', 'project.json'), JSON.stringify(project, null, 2))

let passed = 0
function assert(condition, label) {
  if (!condition) throw new Error(`WALK FAIL: ${label}`)
  passed += 1
  console.log(`  ✓ ${label}`)
}

const entry = path.join(root, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow}=require('electron');",
  'app.setAppPath(' + JSON.stringify(repoRoot) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};app.on('browser-window-created',(_e,win)=>win.hide());",
  'require('+JSON.stringify(path.join(repoRoot,'dist-electron/main.js'))+');'
].join('\n'))
const app = await electron.launch({
  executablePath: require('electron'),
  args: [entry, `--user-data-dir=${settingsDir}`],
  cwd: repoRoot,
  env: {
    ...process.env,
    OXLYC_DISABLE_CAPABILITY_CORE: '1', HERMES_HOME: path.join(root,'hermes'),
    OXLYC_HERMES_PYTHON:path.join(root,'absent.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
    OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: settingsDir,
    OXLYC_SETTINGS_DIR: settingsDir,
    OXLYC_PROJECTS_DIR: projectsDir,
  },
})

try {
  let win = await app.firstWindow()
  await win.waitForURL(/index\.html/, { waitUntil: 'domcontentloaded' })
  await win.evaluate(() => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:locale:v1','zh-CN')
    localStorage.setItem('oxlyc.assetBrowser.tileSize','224')
  })
  await win.reload()
  await win.waitForTimeout(1800)
  const projectCard = win.locator('[data-project-card]', { hasText: project.name }).first()
  await projectCard.waitFor({ state: 'visible', timeout: 15_000 })
  await projectCard.dblclick()
  await win.waitForTimeout(2200)
  const continueButton = win.getByRole('button', { name: /继续创作/ }).first()
  if (await continueButton.isVisible().catch(() => false)) {
    await continueButton.click()
    await win.waitForTimeout(1400)
  }
  win = app.windows().find((page) => /projectId=/.test(page.url())) || win
  const generationButton = win.getByRole('button', { name: '画布', exact: true }).first()
  if (await generationButton.isVisible().catch(() => false)) await generationButton.click()

  const assetRail = win.getByRole('button', { name: '素材库', exact: true }).first()
  const scroll = win.locator('[data-asset-browser-scroll="true"]')
  if (!(await scroll.isVisible().catch(() => false))) await assetRail.click()
  await scroll.waitFor({ state: 'visible', timeout: 15_000 })
  await win.locator(`button[title="${videoName}"]`).waitFor({ state: 'visible', timeout: 15_000 })

  const slider = win.getByRole('slider', { name: '素材大小', exact: true })
  assert(await slider.inputValue() === '224', '滑块读取已有素材大小偏好')
  await slider.press('ArrowRight')
  assert(await slider.inputValue() === '232', '键盘调整缩略图时使用原有步长')
  assert(await win.evaluate(() => localStorage.getItem('oxlyc.assetBrowser.tileSize')) === '232', '素材大小已持久化')

  // Virtualization keeps only nearby rows mounted. Visit each viewport and verify every file.
  const before = await scroll.evaluate(async element => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    const names = new Set()
    const titles = () => [...element.querySelectorAll('button[data-preview-asset-id]')].map(button => button.title)
    window.__oxlycAssetScrollElement = element
    await frame()
    const bottom = element.scrollHeight - element.clientHeight
    for (let top = 0; top < bottom + element.clientHeight; top += Math.max(1, element.clientHeight)) {
      element.scrollTop = Math.min(top, bottom)
      await frame()
      await frame()
      titles().forEach(name => names.add(name))
      if (top >= bottom) break
    }
    return { top: element.scrollTop, height: element.scrollHeight, client: element.clientHeight, names: [...names], titles: titles() }
  })
  assert(before.top > 0 && before.height > before.client, '素材足够多，滚动位置已离开顶部')
  const expected = [videoName, ...fs.readdirSync(importedDir).filter(file => file.endsWith('.png'))]
  assert(expected.length === 49 && expected.every(file => before.names.includes(file)), '滚动后可访问全部 49 个素材')
  assert(before.titles.length > 0 && before.titles.length < expected.length, '屏幕只挂载邻近的素材行')

  await assetRail.click()
  await win.mouse.move(1000, 500)
  await scroll.waitFor({ state: 'hidden', timeout: 5000 })
  assert(await scroll.count() === 1, '关闭素材库后滚动容器仍留在 DOM，没有卸载')
  await assetRail.click()
  await scroll.waitFor({ state: 'visible', timeout: 5000 })
  const after = await scroll.evaluate((element) => ({
    sameElement: window.__oxlycAssetScrollElement === element,
    top: element.scrollTop,
    titles: [...element.querySelectorAll('button[data-preview-asset-id]')].map(button => button.title),
  }))
  assert(after.sameElement, '重新打开复用同一个素材库 DOM，而不是重建缩略图')
  assert(Math.abs(after.top - before.top) <= 1, `滚动位置保持不变（${before.top} → ${after.top}）`)
  assert(JSON.stringify(after.titles) === JSON.stringify(before.titles), '重新打开后同一组素材仍然可见')
  assert(await slider.inputValue() === '232', '关闭和重开后保留素材大小')
  await scroll.evaluate(element => { element.scrollTop = 0 })

  await win.locator(`button[title="${videoName}"]`).click()
  const dialog = win.getByRole('dialog', { name: new RegExp(videoName.replace('.', '\\.')) }).first()
  await dialog.waitFor({ state: 'visible', timeout: 10_000 })
  assert(await dialog.locator('[data-oxlyc-video-player="true"]').count() === 1, '素材库视频使用统一自定义播放器')
  const captureButton = dialog.getByRole('button', { name: /截取当前帧/ })
  assert(await captureButton.count() === 1, '素材库视频具备画布同款“截取当前帧”功能')
  assert(await dialog.locator('[data-video-preview-close="true"]').count() === 1, '素材库视频使用画布同款底栏关闭按钮')
  const nodesBeforeCapture = await win.locator('.generation-canvas-v2-node').count()
  await captureButton.click()
  await win.waitForFunction((count) => document.querySelectorAll('.generation-canvas-v2-node').length > count, nodesBeforeCapture, { timeout: 15_000 })
  assert(await win.locator('.generation-canvas-v2-node').count() > nodesBeforeCapture, '从素材库截取当前帧会真实创建画布图片节点')
  await win.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden', timeout: 5000 })
  assert(true, '素材库视频同样支持 Escape 关闭')

  console.log(`\n✅ 素材库现场保留走查通过（${passed} 项断言）`)
} finally {
  await app.close().catch(() => {})
}
