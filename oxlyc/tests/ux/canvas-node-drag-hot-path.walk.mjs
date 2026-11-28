// 连续节点拖拽热路径走查：真 Electron + 生产构建 + 隔离项目，零生成额度。
// 验证快速切换拖拽不丢节点/选区，右键单选与多选菜单语义不受性能修复影响。
import { _electron as electron } from 'playwright'
import { mkdirSync, mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const shotsDir = path.join(repoRoot, 'tests/ux/shots/canvas-node-drag-hot-path')
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-node-drag-'))
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
mkdirSync(projectsDir, { recursive: true })
mkdirSync(shotsDir, { recursive: true })

const app = await electron.launch({
  executablePath: require('electron'),
  args: ['.', `--user-data-dir=${userDataDir}`, '--no-proxy-server'],
  cwd: repoRoot,
  env: {
    ...process.env,
    OXLYC_E2E: '1',
    OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: userDataDir,
    OXLYC_SETTINGS_DIR: userDataDir,
    OXLYC_PROJECTS_DIR: projectsDir,
  },
})

let win = await app.firstWindow()
const liveWindow = () => {
  const windows = app.windows().filter((candidate) => !candidate.isClosed())
  win = windows.find((candidate) => /projectId=/.test(candidate.url())) || windows.at(-1) || win
  return win
}

function assert(condition, label, detail = '') {
  if (!condition) throw new Error(`NODE DRAG WALK FAIL: ${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`)
}

async function dismissFirstRun() {
  for (let index = 0; index < 8; index += 1) {
    const action = liveWindow().locator('button, [role="button"], a', { hasText: /跳过|完成|知道了|开始创作|稍后|不再提示/ }).first()
    if (await action.isVisible().catch(() => false)) await action.click({ timeout: 900 }).catch(() => {})
    await liveWindow().keyboard.press('Escape').catch(() => {})
    await liveWindow().waitForTimeout(120)
  }
}

async function draggablePoint(node, label) {
  const point = await node.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    for (let y = rect.top + 4; y < rect.bottom - 4; y += 10) {
      for (let x = rect.left + 4; x < rect.right - 4; x += 10) {
        const target = document.elementFromPoint(x, y)
        if (target?.closest('.generation-canvas-v2-node') !== element) continue
        if (target.closest('button, input, textarea, select, [contenteditable="true"], .ProseMirror')) continue
        return { x, y }
      }
    }
    return null
  })
  if (!point) throw new Error(`${label} has no draggable visible point`)
  return point
}

async function nodeHeaderPoint(index) {
  return draggablePoint(liveWindow().locator('.generation-canvas-v2-node').nth(index), `node ${index}`)
}

async function exposedPoint(locator, label) {
  const point = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    for (let y = rect.top + 3; y < rect.bottom - 3; y += 8) {
      for (let x = rect.left + 3; x < rect.right - 3; x += 8) {
        const target = document.elementFromPoint(x, y)
        if (target === element || target?.closest('.generation-canvas-v2__selection-bounds') === element) return { x, y }
        if (target === element || target?.closest('.generation-canvas-v2__group-box') === element) return { x, y }
      }
    }
    return null
  })
  if (!point) throw new Error(`${label} has no exposed drag point`)
  return point
}

async function observeMinimapDuringPreview(action) {
  await liveWindow().evaluate(() => {
    const minimap = document.querySelector('.generation-canvas-v2__minimap')
    window.__nodeDragMinimapMutations = 0
    window.__nodeDragMinimapObserver = minimap
      ? new MutationObserver((records) => { window.__nodeDragMinimapMutations += records.length })
      : null
    window.__nodeDragMinimapObserver?.observe(minimap, {
      attributes: true,
      attributeFilter: ['style', 'class'],
      childList: true,
      subtree: true,
    })
  })
  await action()
  return liveWindow().evaluate(() => {
    window.__nodeDragMinimapObserver?.disconnect()
    return window.__nodeDragMinimapMutations
  })
}

async function totalNodeCount() {
  return liveWindow().evaluate(() => {
    const minimapInner = document.querySelector('.generation-canvas-v2__minimap > div')
    // 小地图逐个渲染全部文档节点，最后一个直接子元素是视口框；它不受主画布视口裁剪影响。
    if (minimapInner && minimapInner.children.length > 0) return minimapInner.children.length - 1
    return document.querySelectorAll('.generation-canvas-v2-node').length
  })
}

async function addImageNodeFromCanvasContextMenu(stageOffset) {
  await liveWindow().keyboard.press('Escape')
  const stageBox = await liveWindow().locator('.generation-canvas-v2__stage').boundingBox()
  if (!stageBox) throw new Error('canvas stage has no visible box')
  const point = { x: stageBox.x + stageOffset.x, y: stageBox.y + stageOffset.y }
  await liveWindow().mouse.move(point.x, point.y)
  await liveWindow().mouse.down({ button: 'right' })
  await liveWindow().waitForTimeout(80)
  await liveWindow().mouse.up({ button: 'right' })
  const menu = liveWindow().locator('.generation-canvas-v2__context-node-menu')
  await menu.waitFor({ timeout: 3000 })
  const addImage = menu.getByRole('menuitem', { name: /图片/ }).first()
  await addImage.waitFor({ timeout: 3000 })
  await addImage.click()
}

try {
  await liveWindow().waitForLoadState('domcontentloaded')
  await liveWindow().evaluate(() => {
    localStorage.setItem('__oxlycE2E', '1')
    localStorage.setItem('oxlyc:splash:v1', 'seen')
    localStorage.setItem('oxlyc:journey-tour:v1', 'seen')
  })
  await liveWindow().reload()
  await liveWindow().waitForTimeout(1600)
  await dismissFirstRun()
  const browserWindow = await app.browserWindow(liveWindow())
  await browserWindow.evaluate((target) => target.setBounds({ x: 0, y: 0, width: 1600, height: 1000 }))

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const current = liveWindow()
    if (await current.locator('.generation-canvas-v2__stage').isVisible().catch(() => false)) break
    const generationTab = current.getByRole('button', { name: '画布', exact: true }).first()
    if (await generationTab.isVisible().catch(() => false)) {
      await generationTab.click()
      await current.waitForTimeout(350)
      if (await current.locator('.generation-canvas-v2__stage').isVisible().catch(() => false)) break
    }
    const blankProject = current.locator('button, [role="button"]', { hasText: '新建空白项目' }).first()
    if (await blankProject.isVisible().catch(() => false)) {
      await blankProject.click()
      await current.waitForTimeout(1800)
      await dismissFirstRun()
      break
    }
    await current.waitForTimeout(300)
  }
  const stageReady = await liveWindow().locator('.generation-canvas-v2__stage').isVisible().catch(() => false)
  if (!stageReady) await liveWindow().screenshot({ path: path.join(shotsDir, '99-startup-failure.png') })
  assert(stageReady, '已进入隔离测试画布')
  const generation = liveWindow().getByRole('button', { name: '画布', exact: true }).first()
  if (await generation.isVisible().catch(() => false)) await generation.click()
  for (const stageOffset of [
    { x: 250, y: 170 }, { x: 900, y: 170 },
    { x: 250, y: 570 }, { x: 900, y: 570 },
  ]) {
    await addImageNodeFromCanvasContextMenu(stageOffset)
    await liveWindow().waitForTimeout(120)
  }
  for (let copyIndex = 0; copyIndex < 2; copyIndex += 1) {
    const firstNode = liveWindow().locator('.generation-canvas-v2-node').first()
    const point = await draggablePoint(firstNode, 'node to duplicate for minimap threshold')
    await liveWindow().mouse.click(point.x, point.y, { button: 'right' })
    const duplicateNode = liveWindow().getByRole('menuitem', { name: '复制节点', exact: true })
    await duplicateNode.waitFor({ timeout: 3000 })
    await duplicateNode.click()
    await liveWindow().waitForTimeout(120)
  }
  const nodeLocator = liveWindow().locator('.generation-canvas-v2-node')
  const initialCount = await nodeLocator.count()
  assert(initialCount >= 4, '画布挂载至少四个可连续拖动节点', String(initialCount))

  const pageErrors = []
  liveWindow().on('pageerror', (error) => pageErrors.push(String(error)))
  await liveWindow().evaluate(() => {
    window.__nodeDragFrameGaps = []
    window.__nodeDragFrameActive = true
    let previous = performance.now()
    const tick = (time) => {
      if (!window.__nodeDragFrameActive) return
      window.__nodeDragFrameGaps.push(time - previous)
      previous = time
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

  const movedIds = []
  for (let index = 0; index < Math.min(4, initialCount); index += 1) {
    const node = nodeLocator.nth(index)
    const id = await node.getAttribute('data-node-id')
    const before = await node.getAttribute('style')
    const point = await nodeHeaderPoint(index)
    await liveWindow().mouse.move(point.x, point.y)
    await liveWindow().mouse.down()
    if (index === 0) {
      await liveWindow().evaluate(() => {
        const minimap = document.querySelector('.generation-canvas-v2__minimap')
        window.__nodeDragMinimapMutations = 0
        window.__nodeDragMinimapObserver = minimap
          ? new MutationObserver((records) => {
              window.__nodeDragMinimapMutations += records.length
            })
          : null
        window.__nodeDragMinimapObserver?.observe(minimap, {
          attributes: true,
          attributeFilter: ['style', 'class'],
          childList: true,
          subtree: true,
        })
      })
    }
    await liveWindow().mouse.move(point.x + 36, point.y + 24, { steps: 5 })
    if (index === 0) {
      const minimapMutations = await liveWindow().evaluate(() => {
        window.__nodeDragMinimapObserver?.disconnect()
        return window.__nodeDragMinimapMutations
      })
      assert(minimapMutations === 0, '拖动预览期间小地图不再逐帧刷新', String(minimapMutations))
    }
    await liveWindow().mouse.up()
    const after = await node.getAttribute('style')
    assert(before !== after, `节点 ${index + 1} 的位置真实改变`)
    movedIds.push(id)
  }

  const metrics = await liveWindow().evaluate(() => {
    window.__nodeDragFrameActive = false
    const gaps = window.__nodeDragFrameGaps || []
    const sorted = [...gaps].sort((a, b) => a - b)
    return {
      samples: gaps.length,
      p95: sorted[Math.floor(sorted.length * 0.95)] || 0,
      maxGap: Math.max(0, ...gaps),
    }
  })
  assert(metrics.samples > 0, '连续拖拽期间采集到真实动画帧', JSON.stringify(metrics))
  assert(metrics.p95 < 50, '连续拖拽 P95 帧耗时低于 50ms', JSON.stringify(metrics))
  assert(metrics.maxGap < 120, '连续拖拽没有 120ms 级主线程冻结', JSON.stringify(metrics))
  assert(await nodeLocator.count() === initialCount, '连续切换拖拽没有丢失或重复节点')
  assert(pageErrors.length === 0, '连续拖拽没有页面异常', JSON.stringify(pageErrors))

  // 节点缩放同样是高频指针路径：一批同步 move 不能逐个写 React/store，只按动画帧合并。
  const resizeNode = nodeLocator.first()
  const resizeSelectPoint = await draggablePoint(resizeNode, 'node to select before resize')
  await liveWindow().mouse.click(resizeSelectPoint.x, resizeSelectPoint.y)
  const resizeHandle = resizeNode.locator('.generation-canvas-v2-node__resize-zone--se')
  await resizeHandle.waitFor({ state: 'visible', timeout: 3000 })
  const resizeHandleBox = await resizeHandle.boundingBox()
  if (!resizeHandleBox) throw new Error('resize handle has no visible box')
  const resizeBefore = await resizeNode.getAttribute('style')
  await resizeNode.evaluate((element) => {
    window.__nodeResizeStyleMutations = 0
    window.__nodeResizeObserver = new MutationObserver((records) => {
      window.__nodeResizeStyleMutations += records.filter((record) => record.attributeName === 'style').length
    })
    window.__nodeResizeObserver.observe(element, { attributes: true, attributeFilter: ['style'] })
  })
  const resizePoint = { x: resizeHandleBox.x + resizeHandleBox.width / 2, y: resizeHandleBox.y + resizeHandleBox.height / 2 }
  await liveWindow().mouse.move(resizePoint.x, resizePoint.y)
  await liveWindow().mouse.down()
  const resizeMoveCount = 48
  await resizeNode.evaluate((element, input) => {
    for (let index = 1; index <= input.count; index += 1) {
      element.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true,
        cancelable: true,
        buttons: 1,
        clientX: input.x + (120 * index) / input.count,
        clientY: input.y + (80 * index) / input.count,
      }))
    }
  }, { count: resizeMoveCount, x: resizePoint.x, y: resizePoint.y })
  await liveWindow().waitForTimeout(40)
  await liveWindow().mouse.up()
  const resizeMutations = await liveWindow().evaluate(() => {
    window.__nodeResizeObserver?.disconnect()
    return window.__nodeResizeStyleMutations || 0
  })
  const resizeAfter = await resizeNode.getAttribute('style')
  assert(resizeBefore !== resizeAfter, '节点缩放仍真实生效')
  assert(resizeMutations < resizeMoveCount, '节点缩放按动画帧合并高频更新', `${resizeMutations}/${resizeMoveCount} 次样式提交`)

  const first = await nodeHeaderPoint(0)
  const second = await nodeHeaderPoint(1)
  await liveWindow().mouse.click(first.x, first.y)
  const secondNode = liveWindow().locator('.generation-canvas-v2-node').nth(1)
  const secondBox = await secondNode.boundingBox()
  if (!secondBox) throw new Error('second node has no visible box for multi-select')
  await secondNode.click({
    position: { x: second.x - secondBox.x, y: second.y - secondBox.y },
    modifiers: ['Shift'],
  })
  const selectedCount = await liveWindow().locator('.generation-canvas-v2-node[data-selected="true"]').count()
  assert(selectedCount === 2, '快速拖拽后多选仍正常', String(selectedCount))

  const selectedNodes = liveWindow().locator('.generation-canvas-v2-node[data-selected="true"]')
  const selectedBefore = await selectedNodes.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('style')))
  const selectionBounds = liveWindow().locator('.generation-canvas-v2__selection-bounds')
  const selectionPoint = await exposedPoint(selectionBounds, 'selection bounds')
  await liveWindow().mouse.move(selectionPoint.x, selectionPoint.y)
  await liveWindow().mouse.down()
  const selectionPreviewMutations = await observeMinimapDuringPreview(async () => {
    await liveWindow().mouse.move(selectionPoint.x + 42, selectionPoint.y + 28, { steps: 8 })
  })
  assert(selectionPreviewMutations === 0, '多选框拖动预览不逐帧写全局节点状态', String(selectionPreviewMutations))
  await liveWindow().mouse.up()
  const selectedAfter = await selectedNodes.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('style')))
  assert(JSON.stringify(selectedBefore) !== JSON.stringify(selectedAfter), '多选框松手后一次提交全部节点位置')

  const groupSelected = liveWindow()
    .locator('.generation-canvas-v2__selection-toolbar')
    .getByRole('button', { name: /创建分组|Group selected/ })
  await groupSelected.click()
  const groupFrame = liveWindow().locator('.generation-canvas-v2__group-box').first()
  await groupFrame.waitFor({ timeout: 3000 })
  const groupPoint = await exposedPoint(groupFrame, 'group frame')
  const groupBefore = await groupFrame.getAttribute('style')
  await liveWindow().mouse.move(groupPoint.x, groupPoint.y)
  await liveWindow().mouse.down()
  const groupPreviewMutations = await observeMinimapDuringPreview(async () => {
    await liveWindow().mouse.move(groupPoint.x + 35, groupPoint.y + 22, { steps: 8 })
  })
  assert(groupPreviewMutations === 0, '分组框拖动预览不逐帧写全局节点状态', String(groupPreviewMutations))
  await liveWindow().mouse.up()
  assert(groupBefore !== await groupFrame.getAttribute('style'), '分组框松手后一次提交组内节点位置')

  const firstAfterGroupDrag = await nodeHeaderPoint(0)
  await liveWindow().mouse.click(firstAfterGroupDrag.x, firstAfterGroupDrag.y, { button: 'right' })
  const duplicateSelected = liveWindow().getByRole('menuitem', { name: '复制选中节点', exact: true })
  await duplicateSelected.waitFor({ timeout: 3000 })
  await duplicateSelected.click()
  await liveWindow().waitForTimeout(500)
  const duplicatedCount = await totalNodeCount()
  assert(duplicatedCount === initialCount + 2, '多选右键复制仍复制两个节点', `${initialCount} → ${duplicatedCount}`)

  await liveWindow().screenshot({ path: path.join(shotsDir, '01-after-consecutive-drags.png') })
  console.log(`\nCANVAS NODE DRAG HOT PATH WALK PASS — ${JSON.stringify({ movedIds, metrics })}`)
} finally {
  await app.close().catch(() => {})
}
