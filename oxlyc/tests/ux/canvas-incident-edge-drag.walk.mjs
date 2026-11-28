// 拖节点时只实时更新相关连线：真 Electron + 生产构建 + 隔离项目。
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-incident-edge-drag-'))
const settingsDir = path.join(tempRoot, 'settings')
const projectsDir = path.join(tempRoot, 'projects')
const projectId = 'incident-edge-drag-e2e'
const projectRoot = path.join(projectsDir, projectId)
fs.mkdirSync(settingsDir, { recursive: true })
fs.mkdirSync(path.join(projectRoot, '.oxlyc'), { recursive: true })

const launch = () => electron.launch({
  executablePath: require('electron'),
  args: ['.', `--user-data-dir=${settingsDir}`, '--no-proxy-server'],
  cwd: repoRoot,
  env: {
    ...process.env,
    OXLYC_E2E: '1',
    OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_RENDERER_URL: `file://${path.join(repoRoot, 'dist', 'index.html')}`,
    OXLYC_ELECTRON_USER_DATA_DIR: settingsDir,
    OXLYC_SETTINGS_DIR: settingsDir,
    OXLYC_PROJECTS_DIR: projectsDir,
  },
})

async function prepareWindow(app) {
  const win = await app.firstWindow()
  const browserWindow = await app.browserWindow(win)
  await browserWindow.evaluate((target) => target.setBounds({ x: 0, y: 0, width: 1500, height: 940 })).catch(() => {})
  await win.waitForLoadState('domcontentloaded')
  await win.waitForTimeout(1500)
  const skip = win.getByText('跳过', { exact: true }).first()
  if (await skip.isVisible().catch(() => false)) await skip.click()
  return win
}

async function draggablePoint(node) {
  return node.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    for (let y = rect.top + 6; y < rect.bottom - 6; y += 10) {
      for (let x = rect.left + 6; x < rect.right - 6; x += 10) {
        const target = document.elementFromPoint(x, y)
        if (target?.closest('.generation-canvas-v2-node') !== element) continue
        if (target.closest('button, input, textarea, select, [contenteditable="true"], .ProseMirror')) continue
        return { x, y }
      }
    }
    return null
  })
}

function check(condition, label, detail = '') {
  if (!condition) throw new Error(`INCIDENT EDGE DRAG FAIL: ${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`)
}

const projectFile = path.join(projectRoot, '.oxlyc', 'project.json')
const generationCanvas = {
  nodes: [
    { id: 'source-node', kind: 'image', title: '拖动源', categoryId: 'shots', position: { x: 220, y: 250 }, exactPosition: true, status: 'idle' },
    { id: 'middle-node', kind: 'image', title: '中间节点', categoryId: 'shots', position: { x: 610, y: 250 }, exactPosition: true, status: 'idle' },
    { id: 'other-node', kind: 'image', title: '无关节点', categoryId: 'shots', position: { x: 990, y: 250 }, exactPosition: true, status: 'idle' },
  ],
  edges: [
    { id: 'incident-edge', source: 'source-node', target: 'middle-node', mode: 'reference' },
    { id: 'unrelated-edge', source: 'middle-node', target: 'other-node', mode: 'reference' },
  ],
  groups: [],
  selectedNodeIds: [],
  canvasZoom: 1,
  canvasPan: { x: 0, y: 0 },
}
const payload = {
  workbenchDocument: null,
  timeline: null,
  generationCanvas,
  storyboardPlan: null,
  storyboardPlanCommitted: false,
}
const project = {
  id: projectId,
  name: '相关连线拖动回归',
  version: 2,
  createdAt: 1,
  updatedAt: 1,
  savedAt: 1,
  revision: 1,
  lastKnownRootPath: projectRoot,
  workbenchDocument: null,
  timeline: null,
  generationCanvas,
  payload,
}
fs.writeFileSync(projectFile, `${JSON.stringify(project, null, 2)}\n`)
fs.writeFileSync(path.join(projectRoot, 'project.json'), `${JSON.stringify(project, null, 2)}\n`)

const app = await launch()
const win = await prepareWindow(app)
try {
  const projectCard = win.locator('[data-project-card]', { hasText: '相关连线拖动回归' }).first()
  if (await projectCard.isVisible().catch(() => false)) {
    await projectCard.hover()
    const continueButton = projectCard.getByText('继续创作', { exact: false }).first()
    if (await continueButton.isVisible().catch(() => false)) await continueButton.click()
    else await projectCard.dblclick()
  }
  await win.waitForTimeout(1800)
  const generationButton = win.getByRole('button', { name: '画布', exact: true }).first()
  if (await generationButton.isVisible().catch(() => false)) await generationButton.click()
  await win.waitForTimeout(900)

  const source = win.locator('[data-node-id="source-node"]')
  const incident = win.locator('[data-edge-id="incident-edge"]')
  const unrelated = win.locator('[data-edge-id="unrelated-edge"]')
  await source.waitFor({ state: 'visible', timeout: 5000 })
  await incident.waitFor({ state: 'attached', timeout: 5000 })
  const point = await draggablePoint(source)
  check(Boolean(point), '找到可拖动节点区域')
  const pathBefore = await incident.locator('.generation-canvas-v2__edge-path').getAttribute('d')

  await win.evaluate(() => {
    window.__incidentEdgeFrameGaps = []
    window.__incidentEdgeFrameActive = true
    let previous = performance.now()
    const tick = (time) => {
      if (!window.__incidentEdgeFrameActive) return
      window.__incidentEdgeFrameGaps.push(time - previous)
      previous = time
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await win.mouse.move(point.x, point.y)
  await win.mouse.down()
  await win.mouse.move(point.x + 150, point.y + 90, { steps: 24 })

  const during = await win.evaluate(() => {
    const stage = document.querySelector('.generation-canvas-v2__stage')
    const incidentEdge = document.querySelector('[data-edge-id="incident-edge"]')
    const unrelatedEdge = document.querySelector('[data-edge-id="unrelated-edge"]')
    return {
      dragging: stage?.getAttribute('data-dragging'),
      incidentPreview: incidentEdge?.getAttribute('data-drag-preview'),
      incidentVisibility: incidentEdge ? getComputedStyle(incidentEdge).visibility : '',
      unrelatedVisibility: unrelatedEdge ? getComputedStyle(unrelatedEdge).visibility : '',
      incidentPath: incidentEdge?.querySelector('.generation-canvas-v2__edge-path')?.getAttribute('d'),
    }
  })
  check(during.dragging === 'true', '拖动状态已生效')
  check(during.incidentPreview === 'true', '相关连线被标记为实时预览')
  check(during.incidentVisibility === 'visible', '相关连线拖动时保持可见')
  check(during.unrelatedVisibility === 'hidden', '无关连线拖动时暂停显示')
  check(during.incidentPath !== pathBefore, '相关连线路径随节点实时变化')

  await win.mouse.up()
  const metrics = await win.evaluate(() => {
    window.__incidentEdgeFrameActive = false
    const gaps = window.__incidentEdgeFrameGaps || []
    const sorted = [...gaps].sort((a, b) => a - b)
    return { p95: sorted[Math.floor(sorted.length * 0.95)] || 0, max: Math.max(0, ...gaps) }
  })
  const after = await win.evaluate(() => {
    const edge = document.querySelector('[data-edge-id="incident-edge"]')
    return {
      preview: edge?.getAttribute('data-drag-preview'),
      path: edge?.querySelector('.generation-canvas-v2__edge-path')?.getAttribute('d'),
      unrelatedVisibility: getComputedStyle(document.querySelector('[data-edge-id="unrelated-edge"]')).visibility,
    }
  })
  check(after.preview === null, '松手后清理临时连线标记')
  check(after.path !== pathBefore, '松手后保留最终连线位置')
  check(after.unrelatedVisibility === 'visible', '松手后无关连线恢复显示')
  check(metrics.p95 < 50 && metrics.max < 120, '实时相关连线未造成明显掉帧', JSON.stringify(metrics))
} finally {
  await app.close()
}
