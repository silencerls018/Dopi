// The real scoped MCP, RPC, renderer, and project repository. No model or media-generation calls.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-scene-routing-'))
const entry = path.join(temp, 'main.cjs')
const modulePath = file => JSON.stringify(path.join(root, 'dist-electron', file))
// Model replies are held open. Navigation, cancellation, the project turn lease,
// MCP tools, conversation storage, and both canvas snapshots use production code.
function holdWorkBuddyTurn(input) {
  let abort
  return new Promise((resolve, reject) => {
    global.pendingWorkBuddy = { input, finish: text => resolve({ text }) }
    abort = () => {
      global.cancelledWorkBuddy++
      reject(new Error('手动停止'))
    }
    input.signal.addEventListener('abort', abort, { once: true })
    input.onEvent({ type: 'runtime-status', label: 'WorkBuddy 等待测试回包' })
  }).finally(() => {
    input.signal.removeEventListener('abort', abort)
    global.pendingWorkBuddy = undefined
  })
}
fs.writeFileSync(entry, [
  "const { app, BrowserWindow } = require('electron')",
  'app.setAppPath(' + JSON.stringify(root) + ')',
  'BrowserWindow.prototype.show = function () {}',
  'const { beginCanvasAssistantTurn } = require(' + modulePath('capabilityCore/canvasAssistantScope.js') + ')',
  'const { createCanvasMcpClient } = require(' + modulePath('ai/nativeCanvas/mcpClient.js') + ')',
  'const native = require(' + modulePath('ai/nativeCanvas/ipc.js') + ')',
  'const register = native.registerNativeCanvasIpc',
  'global.cancelledWorkBuddy = 0',
  'native.registerNativeCanvasIpc = () => register({ models: async () => ({ installed: true, loggedIn: true, models: [{ id: "qa", name: "QA", isDefault: true }] }), runWorkBuddy: ' + holdWorkBuddyTurn.toString() + ' })',
  'global.backgroundCanvasTools = async () => {',
  '  const { input } = global.pendingWorkBuddy',
  '  const scope = { projectId: input.projectId, canvasId: input.canvasId, threadId: input.threadId, agent: "workbuddy" }',
  '  const end = beginCanvasAssistantTurn(scope)',
  '  try {',
  '    const client = createCanvasMcpClient(scope, input.signal)',
  '    const args = { projectId: scope.projectId, nodeId: "stay" }',
  '    const read = await client.callTool("oxlyc_read_canvas", args)',
  '    if (read.isError || !JSON.stringify(read.content).includes("stay")) throw Error("原场次的节点读取失败：" + JSON.stringify(read.content))',
  '    const saved = await client.callTool("oxlyc_set_node_prompt", { ...args, prompt: "原场次后台修订" })',
  '    if (saved.isError) throw Error(JSON.stringify(saved.content))',
  '  } finally { end() }',
  '}',
  'global.sceneRequest = async (args) => {',
  "  const scope = { projectId: 'scene-routing', canvasId: 'canvas-1-1', agent: 'codex' }",
  '  const end = beginCanvasAssistantTurn(scope)',
  '  try {',
  '    const client = createCanvasMcpClient(scope, new AbortController().signal)',
  '    if (!args) return (await client.listTools()).map(tool => tool.name)',
  "    const reply = await client.callTool(args.tool || 'oxlyc_scene_canvas', args.tool ? args.input : args)",
  "    if (reply.isError) throw new Error(reply.content?.[0]?.text)",
  '    return JSON.parse(reply.content[0].text)',
  '  } finally { end() }',
  '}',
  'require(' + modulePath('main.js') + ')',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_DISABLE_CAPABILITY_CORE']) delete env[key]
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
try {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify(['scene-routing', 'canvas-1-1']),
      JSON.stringify({ mode: 'native', agent: 'workbuddy', modelsByAgent: { workbuddy: 'qa' } }))
    const nodes = ['move-me', 'stay'].map((id, i) => ({ id, kind: 'video', title: id, prompt: id, categoryId: 'shots', position: { x: 100 + i * 420, y: 100 } }))
    const firstScene = { nodes, edges: [], groups: [] }
    const uniform = { id: 'uniform-node', kind: 'character', title: '林岚·执勤制服', position: { x: 100, y: 100 }, meta: { dramaAssetId: 'look-1' } }
    await window.oxlycDesktop.projects.create({ id: 'scene-routing', name: '场次分发验收', version: 2,
      payload: { generationCanvas: firstScene, activeGenerationCanvasId: 'canvas-1-1', generationCanvases: [
        { id: 'canvas-1-1', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: firstScene },
        { id: 'asset-canvas', name: '人物资产', createdAt: 1, updatedAt: 1, snapshot: { nodes: [uniform], edges: [], groups: [] } },
      ] } })
    location.hash = '/studio?projectId=scene-routing'
  })
  await page.reload()
  await page.locator('[data-node-id="move-me"]').first().waitFor({ timeout: 45000 })
  const call = args => app.evaluate((_, input) => global.sceneRequest(input), args)
  assert.ok((await call(null)).includes('oxlyc_scene_canvas'))
  const args = { action: 'place', scene: '1-3', nodeIds: ['move-me'],
    drafts: [{ key: 'shot-2', title: 'SCENE 03 镜头二', prompt: '第二镜提示词' }] }
  const first = await call(args)
  assert.equal(first.created, true)
  assert.equal(first.nodeCount, 2)
  assert.deepEqual((await call(args)).placed, first.placed)
  await page.locator('[data-node-id="move-me"]').first().waitFor({ state: 'detached' })
  await page.reload()
  await page.locator('[data-node-id="stay"]').first().waitFor({ timeout: 45000 })
  const verify = await call({ action: 'list', scene: '1-3' })
  assert.deepEqual(verify.entries.map(n => n.id), first.placed)
  assert.equal(verify.activeCanvasId, 'canvas-1-1')
  const saved = await page.evaluate(() => window.oxlycDesktop.projects.read('scene-routing'))
  assert.deepEqual(saved.payload.generationCanvas.nodes.map(n => n.id), ['stay'])
  assert.deepEqual(saved.payload.generationCanvases.find(c => c.name === '1-3').snapshot.nodes.map(n => n.title), ['move-me', 'SCENE 03 镜头二'])
  console.log('PASS · 场次创建、节点迁移、草稿创建、重复执行及项目重开')
  const trigger = page.locator('.canvas-scene-switcher__trigger')
  const sceneMenu = page.locator('.canvas-scene-menu')
  const activeName = trigger.locator('.canvas-scene-switcher__name')
  assert.equal(await activeName.textContent(), '1-1')
  assert.ok(await activeName.evaluate(el => el.scrollWidth <= el.clientWidth), '场次编号完整显示')
  await trigger.hover()
  await sceneMenu.getByRole('menuitem', { name: '1-3', exact: true }).hover()
  assert.equal(await activeName.textContent(), '1-1', '悬停只浏览场次')
  await page.keyboard.press('Escape')
  await sceneMenu.waitFor({ state: 'hidden' })
  await trigger.hover()
  await sceneMenu.getByRole('menuitem', { name: '1-3', exact: true }).click()
  await page.locator('[data-node-id="move-me"]').first().waitFor()
  assert.equal(await activeName.textContent(), '1-3')
  await page.waitForFunction(() => document.querySelector('.canvas-scene-switcher__trigger')?.closest('[inert]') === null)
  await trigger.focus()
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-current') === 'true')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.locator('[data-node-id="stay"]').first().waitFor()
  assert.equal(await activeName.textContent(), '1-1')
  console.log('PASS · 场次悬停、取消、点击切换及键盘切回原画布')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const stop = page.getByRole('button', { name: '停止回复' })
  const openAssistant = async () => {
    const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
    if (await launcher.isVisible()) await launcher.click()
    await input.waitFor()
  }
  const openScene = async name => {
    await page.getByRole('button', { name: '项目库', exact: true }).click()
    const sceneButton = page.getByRole('button', { name, exact: true })
    if (!await sceneButton.count()) await page.getByRole('button', { name: '场次分发验收', exact: true }).first().click()
    await sceneButton.click()
    await page.locator('.canvas-scene-switcher__name').filter({ hasText: name }).waitFor()
  }
  const start = async message => {
    await openAssistant()
    await input.fill(message)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await stop.waitFor()
    await page.locator('.canvas-chat__waiting').getByText('WorkBuddy 等待测试回包', { exact: true }).waitFor()
  }
  await start('去别的场次时继续执行')
  await openScene('1-3')
  assert.equal(await page.getByText('去别的场次时继续执行', { exact: true }).count(), 0)
  assert.equal(await app.evaluate(() => global.cancelledWorkBuddy), 0)
  await app.evaluate(() => global.backgroundCanvasTools())
  await app.evaluate(() => global.pendingWorkBuddy.finish('第一场的后台工作已完成'))
  assert.equal(await page.getByText('第一场的后台工作已完成', { exact: true }).count(), 0)
  assert.equal(await page.locator('[data-node-id="stay"]').count(), 0)
  const modified = await page.evaluate(() => window.oxlycDesktop.projects.read('scene-routing'))
  assert.equal(modified.payload.generationCanvases.find(c => c.id === 'canvas-1-1').snapshot.nodes.find(n => n.id === 'stay').prompt, '原场次后台修订')
  assert.deepEqual(modified.payload.generationCanvases.find(c => c.name === '1-3').snapshot.nodes.map(n => n.prompt),
    saved.payload.generationCanvases.find(c => c.name === '1-3').snapshot.nodes.map(n => n.prompt))
  await openScene('1-1')
  await openAssistant()
  await page.getByText('第一场的后台工作已完成', { exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.cancelledWorkBuddy), 0)
  await start('请等我手动停止')
  await stop.click()
  await page.locator('.canvas-chat__stopped').last().waitFor()
  assert.equal(await app.evaluate(() => global.cancelledWorkBuddy), 1)
  console.log('PASS · WorkBuddy 切场继续、工具按原画布读写、切回可见及手动停止')
  await page.evaluate(async () => {
    const assets = ['1-2', '1-3'].map((scene, i) => ({ id: 'look-' + i, name: '林岚' + scene, subject: '林岚',
      category: 'character', canonicalName: ['林岚（便装）', '林岚（制服）'][i], sourceName: '林岚' + scene,
      usages: [{ sceneId: ['02', 'SC03'][i] }], archived: false }))
    const result = await window.oxlycDesktop.dramaAssets.write('scene-routing', 0, { version: 1, generation: {}, layout: {},
      library: { version: 1, assets, scenes: [], identityRules: [] } })
    if (!result.ok) throw new Error('资产名录保存失败')
  })
  const catalog = await call({ tool: 'oxlyc_video_asset_catalog', input: { scene: '1-3' } })
  assert.ok(catalog.assets.some(a => a.id === 'look-1' && a.name === '林岚·执勤制服' && a.nodeId === 'uniform-node'))
  const template = '[素材引用]\n@林岚 林岚；\n@分镜 分镜参考；\n@站位 站位参考。\n[剧本原文]\n林岚说：「@林岚」'
  const written = await call({ action: 'place', scene: '1-3', drafts: [{ key: 'v3-asset-check', title: '素材核对', prompt: template }] })
  const persisted = await page.evaluate(() => window.oxlycDesktop.projects.read('scene-routing'))
  const shot = persisted.payload.generationCanvases.find(c => c.name === '1-3').snapshot.nodes.find(n => n.id === written.placed[0])
  assert.equal(shot.prompt, template.replace('@林岚 林岚；', '@林岚·执勤制服 林岚·执勤制服；'))
  assert.deepEqual(shot.meta.videoAssetBindings[0], { id: 'look-1', tag: '林岚', name: '林岚·执勤制服', nodeId: 'uniform-node', canvasId: 'asset-canvas' })
  const standalone = template.replace('@林岚 林岚；', '@林岚（制服） 林岚（制服）；')
  const newVideo = await call({ tool: 'oxlyc_create_video_node', input: { prompt: standalone, title: 'SCENE 03' } })
  const read = await call({ tool: 'oxlyc_read_canvas', input: { nodeId: newVideo.ids[0] } })
  assert.ok(JSON.stringify(read).includes('@林岚·执勤制服 林岚·执勤制服；'))
  console.log('PASS · 全剧资产名录 → 视频模板 → 对应场次的持久化节点')
} finally {
  await app.close()
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
}
