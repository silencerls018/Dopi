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
  workbenchDocument: null, timeline: null, generationCanvas, payload,
}
fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project, null, 2))
fs.writeFileSync(path.join(projectRoot, '.oxlyc', 'project.json'), JSON.stringify(project, null, 2))

let passed = 0
function assert(condition, label) {
  if (!condition) throw new Error(`WALK FAIL: ${label}`)
  passed += 1
  console.log(`  ✓ ${label}`)
}

const app = await electron.launch({
  executablePath: require('electron'),
  args: ['.', `--user-data-dir=${settingsDir}`],
  cwd: repoRoot,
  env: {
    ...process.env,
    OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: settingsDir,
    OXLYC_SETTINGS_DIR: settingsDir,
    OXLYC_PROJECTS_DIR: projectsDir,
  },
})

try {
  let win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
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

  const before = await scroll.evaluate((element) => {
    window.__oxlycAssetScrollElement = element
    element.scrollTop = Math.max(1, element.scrollHeight - element.clientHeight - 80)
    return { top: element.scrollTop, height: element.scrollHeight, client: element.clientHeight, children: element.querySelectorAll('button[title]').length }
  })
  assert(before.top > 0 && before.height > before.client, '素材足够多，滚动位置已离开顶部')
  assert(before.children >= 49, '素材缩略图已完整建立')

  await assetRail.click()
  await win.mouse.move(1000, 500)
  await scroll.waitFor({ state: 'hidden', timeout: 5000 })
  assert(await scroll.count() === 1, '关闭素材库后滚动容器仍留在 DOM，没有卸载')
  await assetRail.click()
  await scroll.waitFor({ state: 'visible', timeout: 5000 })
  const after = await scroll.evaluate((element) => ({
    sameElement: window.__oxlycAssetScrollElement === element,
    top: element.scrollTop,
    children: element.querySelectorAll('button[title]').length,
  }))
  assert(after.sameElement, '重新打开复用同一个素材库 DOM，而不是重建缩略图')
  assert(Math.abs(after.top - before.top) <= 1, `滚动位置保持不变（${before.top} → ${after.top}）`)
  assert(after.children === before.children, '重新打开后缩略图节点数量保持不变')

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
