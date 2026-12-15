// Real Electron, isolated projects and runtime. No model calls or user files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright'

const root = process.cwd(), require = createRequire(import.meta.url)
const output = path.resolve(root, process.argv[2] || 'dist-electron')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-layout-'))
const entry = path.join(temp, 'start.cjs')
fs.writeFileSync(entry, [
  "const { app, BrowserWindow } = require('electron')",
  'app.setAppPath(' + JSON.stringify(root) + ')',
  'BrowserWindow.prototype.show = function(){}',
  "app.on('browser-window-created', (_, win) => win.hide())",
  'globalThis.layoutRequire = require',
  'require(' + JSON.stringify(path.join(output, 'main.js')) + ')',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'missing.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
const projectId = 'flow-layout-test'
const run = action => app.evaluate(async (_electron, { projectId, output, action }) => {
  const load = file => globalThis.layoutRequire(output + '/' + file + '.js')
  const { createRendererGateway } = load('capabilityCore/gateway')
  const gateway = createRendererGateway(projectId)
  const current = await gateway.readDoc()
  if (action === 'read') return current
  const { dispatch } = load('capabilityCore/dispatcher')
  const { organizeCanvasTool } = load('shared/organizeCanvasTool')
  const args = organizeCanvasTool.build({ projectId })
  return dispatch(organizeCanvasTool.method, { ...args, expectedCanvasId: current.capabilityCanvasId }, {
    makeGateway: createRendererGateway, runTask: () => { throw Error('Unexpected generation') },
  })
}, { projectId, output, action })

const page = await app.firstWindow()
page.setDefaultTimeout(18000)
try {
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async projectId => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const node = (id, title, x, y, extra) => ({ id, title, kind: 'image', categoryId: 'shots', status: 'idle',
      size: { width: 300, height: 200 }, position: { x, y }, prompt: '', ...extra })
    const nodes = [node('end', '镜头', 50, 60, { kind: 'video' }), node('start', '参考图', 850, 300, { prompt: '保留原文' }),
      node('middle', '首帧', 440, 260), node('redo', '首帧第二版', 720, 340, { regeneratedFrom: 'middle' }),
      node('fixed', '已锁定', 1550, 200, { groupId: 'protected', locked: true }),
      node('waiting', '待回填', 1990, 200, { groupId: 'protected' })]
    const edges = [{ id: 'reference', source: 'start', target: 'middle', mode: 'reference', order: 0 },
      { id: 'frame', source: 'middle', target: 'end', mode: 'first_frame', order: 0 }]
    const groups = [{ id: 'protected', name: '保留原组', categoryId: 'shots', nodeIds: ['fixed', 'waiting'], createdAt: 1, updatedAt: 1 }]
    await window.oxlycDesktop.projects.create({ id: projectId, name: '排版验收', payload: {
      generationCanvas: { nodes, edges, groups, selectedNodeIds: [] } } })
    location.hash = '/studio'
  }, projectId)
  await page.reload()
  await page.locator('[data-project-card] .library-project-cover').first().click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const stage = page.locator('.generation-canvas-v2__stage')
  await stage.hover()
  const before = await run('read')
  const coords = graph => Object.fromEntries(graph.nodes.map(n => [n.id, n.position]))
  assert.equal(before.nodes.length, 6)
  const report = await run('assistant')
  assert.equal(report.results[0].protectedCount, 2)
  assert.equal(report.results[0].overlapCount, 0)
  const after = await run('read')
  const { start, middle, end, redo, fixed, waiting } = coords(after)
  assert.ok(start.x < middle.x && middle.x < end.x && start.y === middle.y && middle.y === end.y)
  assert.ok(redo.y > middle.y && redo.x === middle.x)
  assert.deepEqual(fixed, coords(before).fixed)
  assert.deepEqual(waiting, coords(before).waiting)
  assert.deepEqual(after.groups, before.groups)
  assert.deepEqual(after.edges, before.edges)
  assert.deepEqual(after.nodes.map(n => ({ ...n, position: coords(before)[n.id] })), before.nodes)
  assert.equal((await run('assistant')).results[0].movedCount, 0)
  const undo = async () => {
    await stage.hover()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await page.waitForTimeout(350)
    assert.deepEqual(coords(await run('read')), coords(before))
  }
  await undo()
  await page.getByRole('button', { name: '整理画布', exact: true }).click()
  await page.getByRole('menuitem', { name: /按制作流程整理/ }).click()
  await page.waitForTimeout(750)
  assert.deepEqual(coords(await run('read')), coords(after))
  await undo()
  await run('assistant')
  await page.waitForFunction(async ({ projectId, positions }) => {
    const { payload } = await window.oxlycDesktop.projects.read(projectId)
    const graph = payload.generationCanvases?.find(c => c.id === payload.activeGenerationCanvasId)?.snapshot ?? payload.generationCanvas
    return graph?.nodes?.length === 6 && graph.nodes.every(n =>
      positions[n.id]?.x === n.position.x && positions[n.id]?.y === n.position.y) && !('capabilityLayout' in graph)
  }, { projectId, positions: coords(after) }, { polling: 300 })
  await page.reload()
  const card = page.locator('[data-project-card] .library-project-cover').first()
  await card.or(page.locator('.workbench-shell__body[aria-busy="false"]')).first().waitFor()
  if (await card.isVisible()) await card.click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await stage.hover()
  assert.deepEqual(coords(await run('read')), coords(after))
  console.log('Verified shared layout, protected groups, unchanged content, idempotence, one-step undo from both entry points, save and reload.')
} catch (error) {
  console.log(temp, (await page.locator('body').innerText()).slice(-500))
  throw error
} finally {
  await app.close()
}
