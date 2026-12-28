// The real scoped MCP, RPC, renderer, project repository and job client. Providers are fixtures.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { _electron as electron } from 'playwright'
import { currentSceneName, episodeButton, openSceneMenu, switchCanvasScene } from './helpers/canvasScenes.mjs'
import { verifyCrossCanvasPrompts } from './assistant-cross-canvas-prompts.mjs'
import { verifyScriptScenes, verifyRestartedScriptScenes } from './assistant-scene-summary.mjs'
import { verifySavedModelQuestion } from './assistant-saved-model-question.mjs'
import { installBlockingProvider, verifyCrossCanvasBlocking, verifyExplicitRawRpcModel, verifyRestartedShotModelPicker } from './assistant-cross-canvas-blocking.mjs'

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
  ';(' + installBlockingProvider.toString() + ')(require(' + modulePath('catalog/sixhomeSession.js') + '), require("node:fs").readFileSync(' + JSON.stringify(path.join(root, 'tests/ux/fixtures/reference-a.png')) + '))',
  'const { beginCanvasAssistantTurn } = require(' + modulePath('capabilityCore/canvasAssistantScope.js') + ')',
  'const { createCanvasMcpClient } = require(' + modulePath('ai/nativeCanvas/mcpClient.js') + ')',
  'global.sceneFolderInfo = name => require(' + modulePath('workspace/sceneFolder.js') + ').resolveSceneFolder("scene-routing", name)',
  'const native = require(' + modulePath('ai/nativeCanvas/ipc.js') + ')',
  'const register = native.registerNativeCanvasIpc',
  'global.cancelledWorkBuddy = 0',
  'global.connectWorkBuddyTools = () => {',
  '  const turn = global.pendingWorkBuddy',
  '  const { projectId, canvasId, threadId, signal, message } = turn.input',
  '  const scope = { projectId, canvasId, threadId, agent: "workbuddy", message, scriptRouting: turn.input.scriptRouting }',
  '  turn.endTools = beginCanvasAssistantTurn(scope, activity => turn.input.onEvent({ type: "canvas-activity", activity }))',
  '  turn.tools = createCanvasMcpClient(scope, signal)',
  '  return { projectId, canvasId }',
  '}',
  'native.registerNativeCanvasIpc = () => register({ models: async () => ({ installed: true, loggedIn: true, models: [{ id: "qa", name: "QA", isDefault: true }] }), runWorkBuddy: ' + holdWorkBuddyTurn.toString() + ' })',
  'global.backgroundCanvasTools = async () => {',
  '  const { input } = global.pendingWorkBuddy',
  '  const scope = { projectId: input.projectId, canvasId: input.canvasId, threadId: input.threadId, agent: "workbuddy", message: input.message }',
  '  const end = beginCanvasAssistantTurn(scope)',
  '  try {',
  '    const client = createCanvasMcpClient(scope, input.signal)',
  '    const args = { projectId: scope.projectId, nodeId: "stay" }',
  '    const read = await client.callTool("oxlyc_read_canvas", args)',
  '    if (read.isError || !JSON.stringify(read.content).includes("stay")) throw Error("原场次的节点读取失败：" + JSON.stringify(read.content))',
  '    const plan = await client.callTool("oxlyc_resolve_canvas_request", { userQuote: input.message, effects: ["edit"], nodeIds: ["stay"], target: "原场次 stay 的提示词" })',
  '    if (plan.isError) throw Error(plan.content[0].text)',
  '    const saved = await client.callTool("oxlyc_set_node_prompt", { ...args, prompt: "原场次后台修订" })',
  '    if (saved.isError) throw Error(JSON.stringify(saved.content))',
  '  } finally { end() }',
  '}',
  'global.sceneRequest = async (args) => {',
  "  const message = args?.nodeIds?.length ? '把 move-me 移到 1-3 并建第二镜' : '为镜头创建视频提示词节点'",
  "  const scope = { projectId: 'scene-routing', canvasId: 'canvas-1-1', agent: 'codex', message }",
  '  const end = beginCanvasAssistantTurn(scope)',
  '  try {',
  '    const client = createCanvasMcpClient(scope, new AbortController().signal)',
  '    if (!args) return (await client.listTools()).map(tool => tool.name)',
  "    if (args.action === 'place' || args.tool === 'oxlyc_create_video_node') {",
  "      const plan = await client.callTool('oxlyc_resolve_canvas_request', { userQuote: message, target: args.nodeIds?.length ? 'move-me 和 1-3 的新镜头' : args.scene || '本场视频节点', effects: args.nodeIds?.length ? ['layout', 'create'] : ['create'] })",
  '      if (plan.isError) throw Error(plan.content[0].text)',
  '    }',
  "    const reply = await client.callTool(args.tool || 'oxlyc_scene_canvas', args.tool ? args.input : args)",
  "    if (reply.isError) throw new Error(reply.content?.[0]?.text)",
  '    return JSON.parse(reply.content[0].text)',
  '  } finally { end() }',
  '}',
  'global.startHermesSearchTest = () => {',
  "  const scope = { projectId: 'scene-routing', canvasId: 'canvas-1-1', attachmentReader: 'hermes' }",
  "  global.endHermesSearchTest = beginCanvasAssistantTurn({ ...scope, agent: 'hermes' })",
  '  const { canvasScopeToken, CANVAS_ASSISTANT_MCP_PATH } = require(' + modulePath('capabilityCore/canvasAssistantScope.js') + ')',
  '  const { canvasAssistantConfig } = require(' + modulePath('ai/hermes/canvasAssistantConfig.js') + ')',
  '  const { canvasMcpServerName } = require(' + modulePath('ai/hermes/canvasAssistantProfile.js') + ')',
  '  const { readMcpPort } = require(' + modulePath('capabilityCore/lockfile.js') + ')',
  "  return canvasAssistantConfig({}, canvasMcpServerName('canvas-0123456789abcdef0000'), 'http://127.0.0.1:' + readMcpPort() + CANVAS_ASSISTANT_MCP_PATH, canvasScopeToken(scope), true)",
  '}',
  'require(' + modulePath('main.js') + ')',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_DISABLE_CAPABILITY_CORE']) delete env[key]
const launchFixture = () => electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let app = await launchFixture()
async function verifySceneRouting() {
  const page = await app.firstWindow()
  await page.waitForURL(/index\.html/)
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
  const trigger = episodeButton(page, 1)
  const activeName = currentSceneName(page)
  assert.equal(await activeName.textContent(), '1-1')
  assert.ok(await activeName.evaluate(el => {
    const label = el.getBoundingClientRect(), title = el.parentElement.getBoundingClientRect()
    return label.width > 0 && label.left >= title.left && label.right <= title.right + 1
  }), '场次编号完整显示')
  const sceneMenu = await openSceneMenu(page, 1)
  await sceneMenu.getByRole('menuitem', { name: '1-3', exact: true }).hover()
  assert.equal(await activeName.textContent(), '1-1', '悬停只浏览场次')
  await page.keyboard.press('Escape')
  await sceneMenu.waitFor({ state: 'hidden' })
  await switchCanvasScene(page, 1, '1-3')
  await page.locator('[data-node-id="move-me"]').first().waitFor()
  assert.equal(await activeName.textContent(), '1-3')
  await trigger.click({ trial: true })
  await trigger.focus()
  await page.keyboard.press('ArrowDown')
  await sceneMenu.locator('[role=menuitem][aria-current=true]:focus').waitFor()
  await page.keyboard.press('ArrowUp')
  await sceneMenu.locator('[role=menuitem][aria-label="1-1"]:focus').waitFor()
  await page.keyboard.press('Enter')
  await page.locator('[data-node-id="stay"]').first().waitFor()
  assert.equal(await activeName.textContent(), '1-1')
  console.log('PASS · 按集展开、悬停浏览、取消、点击切换及键盘切回原画布')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const stop = page.getByRole('button', { name: '停止回复' })
  const openAssistant = async () => {
    const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
    if (await launcher.isVisible()) await launcher.click()
    await input.waitFor()
  }
  const openScene = async name => {
    await page.getByRole('button', { name: '项目库', exact: true }).click()
    const project = page.getByRole('button', { name: '场次分发验收', exact: true }).first()
    const sceneLabel = page.locator('span[title="' + name + '"]').first()
    await project.or(sceneLabel).first().waitFor()
    if (!await sceneLabel.isVisible()) await project.click()
    await sceneLabel.click({ timeout: 6000 })
    await currentSceneName(page).filter({ hasText: name }).waitFor()
  }
  const start = async message => {
    await openAssistant()
    await input.fill(message)
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await stop.waitFor()
    await page.locator('.canvas-chat__waiting').getByText('WorkBuddy 等待测试回包', { exact: true }).waitFor()
  }
  const background = '把 stay 的提示词改为原场次后台修订，去别的场次时继续执行'
  await start(background)
  await openScene('1-3')
  assert.equal(await page.getByText(background, { exact: true }).count(), 0)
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
  const standalone = template.replace('@林岚 林岚；', '@林岚（制服） 林岚（制服）；')
  const written = await call({ action: 'place', scene: '1-3', drafts: [
    { key: 'v3-asset-check', title: '未定稿角色', prompt: template },
    { key: 'v3-asset-uniform', title: '已指定制服', prompt: standalone },
  ] })
  const persisted = await page.evaluate(() => window.oxlycDesktop.projects.read('scene-routing'))
  const sceneNodes = persisted.payload.generationCanvases.find(c => c.name === '1-3').snapshot.nodes
  const unbound = sceneNodes.find(n => n.id === written.placed[0])
  assert.equal(unbound.prompt, template)
  assert.deepEqual(unbound.meta.videoAssetBindings ?? [], [])
  const shot = sceneNodes.find(n => n.id === written.placed[1])
  const pendingLook = '@[asset:' + encodeURIComponent('oxlyc-card://asset/scene-routing/look-1?name=' + encodeURIComponent('林岚·执勤制服')) + '] 林岚·执勤制服；'
  assert.equal(shot.prompt, template.replace('@林岚 林岚；', pendingLook))
  assert.equal(shot.meta.verifyVideoCardMentions, true)
  assert.deepEqual(shot.meta.videoAssetBindings[0], { id: 'look-1', tag: '林岚（制服）', name: '林岚·执勤制服', nodeId: 'uniform-node', canvasId: 'asset-canvas' })
  const newVideo = await call({ tool: 'oxlyc_create_video_node', input: { prompt: standalone, title: 'SCENE 03' } })
  const read = await call({ tool: 'oxlyc_read_canvas', input: { nodeId: newVideo.ids[0] } })
  assert.ok(JSON.stringify(read).includes(pendingLook))
  console.log('PASS · 全剧资产名录 → 视频模板 → 对应场次的持久化节点')
  if (process.env.CANVAS_TEST_PYTHON && process.env.CANVAS_TEST_HERMES_SOURCE) {
    const config = await app.evaluate(() => global.startHermesSearchTest())
    try {
      const fixture = path.join(root, 'tests/hermes/canvas_multiplex_loopback.py')
      const child = spawn(process.env.CANVAS_TEST_PYTHON, ['-B', fixture], { cwd: temp, windowsHide: true,
        env: { ...process.env, HERMES_HOME: path.join(temp, 'probe-home'), HERMES_PROFILE: 'default',
          PYTHONPATH: process.env.CANVAS_TEST_HERMES_SOURCE, PYTHONUTF8: '1', NO_PROXY: '127.0.0.1,localhost' },
        timeout: 120000 })
      let log = ''
      child.stdout.on('data', chunk => { log += chunk })
      child.stderr.on('data', chunk => { log += chunk })
      child.stdin.end(JSON.stringify(config))
      const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
      assert.equal(code, 0, log.slice(-3500))
    } finally { await app.evaluate(() => global.endHermesSearchTest()) }
    const after = await page.evaluate(() => window.oxlycDesktop.projects.read('scene-routing'))
    const scenes = after.payload.generationCanvases
    const episodeNodes = name => scenes.find(item => item.name === name)?.snapshot.nodes.map(n => [n.kind, n.title, n.prompt]) || []
    assert.deepEqual(episodeNodes('第01集'), [['video', '入场', '球员穿过入口。'], ['video', '赛前九十分钟', '队长推开更衣室门。']])
    assert.deepEqual(episodeNodes('第02集'), [['video', '入场', '客队沿冰面右侧入场，镜头低位跟拍。']])
    assert(!scenes.filter(item => !['第01集', '第02集'].includes(item.name)).some(item => item.snapshot.nodes.some(node => node.title === '入场')))
    assert.equal(after.payload.activeGenerationCanvasId, 'canvas-1-1')
    for (const episode of ['第01集', '第02集']) {
      const folder = await app.evaluate((_, name) => global.sceneFolderInfo(name), episode)
      const savedMarker = JSON.parse(fs.readFileSync(path.join(folder.absolutePath, '.oxlyc-scene.json'), 'utf8'))
      assert.equal(savedMarker.name, episode)
    }
    const again = await call({ action: 'place', scene: '第 1 集', drafts: [
      { key: 'group-2', title: '赛前九十分钟', kind: 'video', prompt: '队长推开更衣室门。' },
    ] })
    assert.equal(again.created, false)
    assert.equal(again.canvasId, scenes.find(item => item.name === '第01集').id)
    assert.equal(again.nodeCount, 2)
    await openScene('第02集')
    assert.equal(await activeName.textContent(), '第02集')
    console.log('PASS · Hermes 真实网关旧会话建子项目，随后在原场按目标 ID 读取、改写并复核第02集已有节点，第01集同名镜头保留原稿')
  }
}
try {
  if (process.argv.includes('--scene-summary')) {
    const saved = await verifyScriptScenes(app)
    await app.close()
    app = await launchFixture()
    await verifyRestartedScriptScenes(app, saved)
  } else if (process.argv.includes('--saved-model-question')) {
    await verifySavedModelQuestion(app)
  } else if (process.argv.includes('--sixhome-raw-rpc')) {
    process.env.OXLYC_CAPABILITY_DIR = env.OXLYC_CAPABILITY_DIR
    await verifyExplicitRawRpcModel(app)
  } else {
    if (!process.argv.includes('--cross-canvas-prompts') && !process.argv.includes('--cross-canvas-blocking')) await verifySceneRouting()
    // The editor can be usable before the background canvas tools finish starting.
    const portFile = path.join(env.OXLYC_CAPABILITY_DIR, 'mcp-port')
    const deadline = Date.now() + 30000
    while (!fs.existsSync(portFile) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100))
    assert.ok(fs.existsSync(portFile), 'Isolated canvas tool service did not start')
    await verifyCrossCanvasPrompts(app)
    if (!process.argv.includes('--cross-canvas-prompts')) {
      await verifyCrossCanvasBlocking(app)
      await app.close()
      app=await launchFixture()
      await verifyRestartedShotModelPicker(app)
    }
  }
} finally {
  await app.close()
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
}
