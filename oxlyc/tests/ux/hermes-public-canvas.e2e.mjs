// Exercise the same authenticated HTTP endpoint as Hermes against a real, isolated Dopi window.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron } from 'playwright'
import { isolatedElectronLaunchOptions } from './helpers/electronFixture.mjs'

const require = createRequire(import.meta.url)
const root = process.cwd()
const botScope = process.argv.includes('--project-bot')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-hermes-canvas-'))
const capability = path.join(temp, 'capability')
const { env } = isolatedElectronLaunchOptions(root, temp)
Object.assign(env, { OXLYC_CAPABILITY_DIR: capability, HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' })
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_DISABLE_CAPABILITY_CORE']) delete env[key]
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const { app, BrowserWindow } = require('electron')",
  'app.setAppPath(' + JSON.stringify(root) + ')',
  'BrowserWindow.prototype.show = function () {}',
  'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ')',
].join('\n'))
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
try {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => document.querySelector('#root')?.childElementCount > 0)
  const projectId = 'hermes-canvas-smoke'
  await page.evaluate(async id => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    await window.oxlycDesktop.projects.create({ id, name: 'Hermes MCP 画布', version: 2,
      payload: { generationCanvas: { nodes: [], edges: [], groups: [] } } })
    location.hash = '/studio?projectId=' + id
  }, projectId)
  await page.reload({ waitUntil: 'domcontentloaded' })
  const layer = page.locator('.generation-canvas-v2__canvas').first()
  await layer.waitFor({ timeout: 60000 })
  const botMode = page.getByRole('button', { name: 'BOT 模式', exact: true })
  await botMode.click()
  await layer.waitFor({ state: 'hidden' })
  const deadline = Date.now() + 60000
  while (!fs.existsSync(path.join(capability, 'mcp-port')) && Date.now() < deadline) await delay(200)
  const port = fs.readFileSync(path.join(capability, 'mcp-port'), 'utf8').trim()
  const token = botScope ? await app.evaluate(({ app }, project) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const folder = require('node:path').join(app.getAppPath(), 'dist-electron', 'capabilityCore')
    return require(folder + '/dramaProjectBridge.js').botCanvasToken(project, require(folder + '/security.js').readToken())
  }, projectId) : JSON.parse(fs.readFileSync(path.join(capability, 'instance.json'), 'utf8')).token
  const endpoint = 'http://127.0.0.1:' + port + (botScope ? '/mcp/project-canvas' : '/mcp')
  let sequence = 0
  async function rpc(method, params) {
    const response = await fetch(endpoint, { method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++sequence, method, params }) })
    assert.equal(response.status, 200)
    const frame = await response.json()
    if (frame.error) throw new Error(frame.error.message)
    return frame.result
  }
  const tool = async (name, args = {}) => {
    const result = await rpc('tools/call', { name, arguments: args })
    if (result.isError) throw new Error(result.content[0].text)
    return JSON.parse(result.content[0].text)
  }
  const control = (action, args = {}) => tool('oxlyc_canvas_control', { projectId, action, ...args })
  const scene = (action, args = {}) => tool('oxlyc_manage_canvas_scenes', { projectId, action, ...args })
  await rpc('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'canvas-smoke', version: '1' }, capabilities: {} })
  const { tools } = await rpc('tools/list', {})
  assert.ok(tools.some(tool => tool.name === 'oxlyc_manage_canvas_scenes'))
  assert.equal((await tool('oxlyc_list_projects')).activeProjectId, projectId)
  if (botScope) {
    assert.ok((await tool('oxlyc_read_canvas')).targetCanvasId)
    await assert.rejects(tool('oxlyc_read_canvas', { projectId: 'other-project' }))
  }
  const original = (await scene('list')).activeCanvasId
  const { canvasId } = await scene('create', { name: 'scene-two' })
  assert.notEqual(original, canvasId)
  assert.equal((await scene('rename', { canvasId, name: 'second' })).name, 'second')
  const categories = await control('list_categories')
  assert.ok(categories.categories.some(category => category.id === 'cast'))
  await control('switch_category', { categoryId: 'cast' })
  const { ids: castIds } = await tool('oxlyc_create_image_node', { projectId, title: 'Cast', prompt: 'Portrait' })
  await page.locator('[data-node-id="' + castIds[0] + '"]').first().waitFor({ state: 'attached' })
  assert.equal((await tool('oxlyc_read_canvas', { projectId, nodeId: castIds[0] })).categoryId, 'cast')
  await control('switch_category', { categoryId: 'shots' })
  await assert.rejects(tool('oxlyc_add_nodes', { projectId, nodes: [{ kind: 'unknown-test-kind' }] }), /未知画布节点/)
  const { ids } = await tool('oxlyc_add_nodes', { projectId, nodes: [{ kind: 'text', title: 'Source', prompt: 'Draft' }, { kind: 'video', title: 'Target' }] })
  const node = page.locator('[data-node-id="' + ids[0] + '"]').first()
  await node.waitFor({ state: 'attached' })
  const connected = await tool('oxlyc_connect_nodes', { projectId, connections: [{ source: ids[0], target: ids[1] }] })
  assert.equal(connected.edgeIds.length, 1)
  await tool('oxlyc_edit_canvas', { projectId, operations: [
    { type: 'update', nodeId: ids[0], title: 'Revised', position: { x: 25, y: 64 } },
    { type: 'group', nodeIds: ids, name: 'Pair' },
  ] })
  const read = () => tool('oxlyc_read_canvas', { projectId })
  assert.equal((await read()).groups[0].name, 'Pair')
  assert.deepEqual((await control('select', { nodeIds: ids })).selectedNodeIds.sort(), [...ids].sort())
  await control('undo')
  assert.equal((await read()).groups.length, 0)
  await control('redo')
  assert.equal((await read()).nodes.find(n => n.id === ids[0]).title, 'Revised')
  const backgroundView = (await control('get_view')).view
  assert.ok(backgroundView.width > 0 && backgroundView.height > 0)
  const moved = await control('set_view', { zoom: 0.6, offset: { x: 60, y: -30 } })
  assert.equal(moved.view.zoom, 0.6)
  await botMode.click()
  await layer.waitFor()
  assert.equal(await layer.evaluate(el => el.style.transform), 'translate(60px, -30px) scale(0.6)')
  await control('fit_view')
  assert.notEqual((await control('get_view')).view.offset.x, 60)
  await tool('oxlyc_delete_nodes', { projectId, targetCanvasId: canvasId, nodeIds: [ids[0]] })
  await node.waitFor({ state: 'detached' })
  await control('undo')
  await node.waitFor()
  await scene('switch', { canvasId: original })
  assert.equal((await read()).nodes.length, 0)
  await scene('switch', { canvasId })
  await page.reload()
  await node.waitFor({ timeout: 45000 })
  const saved = await read()
  assert.equal(saved.targetCanvasId, canvasId)
  assert.deepEqual(saved.nodes.find(n => n.id === ids[0]).position, { x: 25, y: 64 })
  assert.equal(saved.edges.length, 1)
  assert.equal(saved.groups.length, 1)
  const disposable = await scene('create', { name: 'delete-check' })
  const remove = () => scene('delete', { canvasId: disposable.canvasId })
  const dialog = page.getByRole('dialog').filter({ hasText: '删除 1 个子项目' })
  const cancelled = remove()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await cancelled).cancelled, true)
  const confirmed = remove()
  await dialog.getByRole('button', { name: '删除 1 个子项目', exact: true }).click()
  assert.equal((await confirmed).deleted[0].id, disposable.canvasId)
  assert.equal((await scene('list')).scenes.length, 2)
  console.log('PASS · ' + (botScope ? 'BOT project MCP' : 'Public MCP') + ' → background Dopi canvas → persisted scene')
} finally {
  await app.close()
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
