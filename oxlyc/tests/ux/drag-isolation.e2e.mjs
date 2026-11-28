import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-drag-probe-'))
const project = path.join(root, 'projects', 'drag-probe')
fs.mkdirSync(path.join(project, '.oxlyc'), { recursive: true })
const payload = { workbenchDocument: null, timeline: null, generationCanvas: { nodes: [{ id: 'probe-node', kind: 'asset', title: '测试节点', categoryId: 'shots', position: { x: 450, y: 350 }, size: { width: 200, height: 160 } }], edges: [], groups: [], selectedNodeIds: [], canvasZoom: 1, canvasPan: { x: 0, y: 0 } } }
const record = { id: 'drag-probe', name: '拖动隔离测试', version: 2, createdAt: 1, updatedAt: 1, revision: 1, lastKnownRootPath: project, ...payload, payload }
for (const file of ['project.json', '.oxlyc/project.json']) fs.writeFileSync(path.join(project, file), JSON.stringify(record))
const app = await electron.launch({ executablePath: require('electron'), args: ['.'], cwd: process.cwd(), env: { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_ELECTRON_USER_DATA_DIR: path.join(root, 'chromium'), OXLYC_SETTINGS_DIR: path.join(root, 'settings'), OXLYC_PROJECTS_DIR: path.join(root, 'projects') } })
try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await win.evaluate(() => { for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen') })
  await win.reload()
  await win.locator('[data-project-card]', { hasText: '拖动隔离测试' }).first().dblclick({ timeout: 20000 })
  const generation = win.getByRole('button', { name: '画布', exact: true }).first()
  if (await generation.isVisible()) await generation.click()
  const measurements = []
  const cases = Array.from({ length: 4 }, () => [['[data-independent-drag-probe]', '独立方块：'], ['[data-diagnostic-empty-node]', '画布空节点：']]).flat()
  for (const [index, [selector, label]] of cases.entries()) {
    const locator = win.locator(selector).first()
    await locator.waitFor({ state: 'visible', timeout: 20000 })
    const box = await locator.boundingBox()
    assert.ok(box)
    await win.mouse.move(box.x + 40, box.y + 40)
    await win.mouse.down()
    // Deliberate fixture stall: verifies attribution, NOT reproduction of the user's bug.
    if (index === 0) await win.evaluate(() => new Promise((resolve) => setTimeout(() => { const until = performance.now() + 120; while (performance.now() < until) { /* test-only main-thread block */ } resolve(); }, 0)))
    const direction = Math.floor(index / 2) % 2 === 0 ? 1 : -1
    await win.mouse.move(box.x + 40 + direction * 100, box.y + 40 + direction * 60, { steps: 30 })
    await win.mouse.up()
    await win.getByText(new RegExp(label)).waitFor()
    await win.waitForFunction(() => document.body.innerText.includes('测试按下处理') && document.body.innerText.includes('长帧'))
    if (index === 0) {
      await win.waitForFunction(() => /长任务 [1-9]\d* 次/.test(document.body.innerText))
    }
    measurements.push(await win.getByText(new RegExp(label)).innerText())
  }
  assert.equal(await win.locator('[data-diagnostic-empty-node] video, [data-diagnostic-empty-node] img').count(), 0)
  await win.screenshot({ path: path.join(root, 'probe.png') })
  console.log(JSON.stringify({ smokePassed: true, measurements, screenshot: path.join(root, 'probe.png'), note: 'Synthetic small-scene smoke test, not user-lag reproduction' }))
} finally { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}) }
