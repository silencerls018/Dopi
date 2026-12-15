// Launch DOPI and the installed ZCode CLI. Only the model is simulated, on loopback.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { isolatedElectronLaunchOptions } from './helpers/electronFixture.mjs'

const root = process.cwd()
// Optional network smoke test uses the official download and Windows signature check.
// Simulate the last NSIS launch only, so an existing ZCode installation is never replaced.
const verifyInstaller = process.argv.includes('--verify-installer')
const require = createRequire(import.meta.url)
const { resolveZCodeInstallation } = require('../../dist-electron/ai/nativeCanvas/zcodeInstallation.js')
const installation = resolveZCodeInstallation()
assert.ok(installation, 'This local integration check needs ZCode Desktop')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-zcode-desktop-'))
const artifact = path.join(root, '.artifacts', 'canvas-zcode-desktop')
fs.mkdirSync(artifact, { recursive: true })
const question = '把片头节点的正文改为雨停之后'
const updated = '雨停之后'
const calls = []
const errors = []
const run = 'mcp__oxlyc_canvas__oxlyc_canvas_run'
const lookup = 'mcp__oxlyc_canvas__oxlyc_canvas_directory'
let stopped = false
let sawCancellation = false
let version

function answer(body) {
  const names = body.tools.map(tool => tool.function.name)
  assert.deepEqual(names.sort(), [lookup, run].sort(), 'only scoped DOPI tools reach the model')
  const messages = body.messages
  const user = messages.findLast(row => row.role === 'user')
  const text = JSON.stringify(user.content)
  const receipts = messages.slice(messages.lastIndexOf(user) + 1).filter(row => row.role === 'tool')
  calls.push(body.model)
  if (text.includes('先暂停在这')) return null
  if (text.includes('请继续上文')) {
    assert.ok(JSON.stringify(messages).includes('片头已经更新'), 'native session restored the previous answer')
    assert.equal(body.model, 'check-2')
    return { content: '续聊已确认' }
  }
  assert.ok(text.includes(question))
  assert.equal(body.model, 'check-1')
  const tool = (name, args) => ({ tool_calls: [{ index: 0, id: 'turn-' + calls.length, type: 'function',
    function: { name: run, arguments: JSON.stringify({ name, arguments: args }) } }] })
  const result = receipts.at(-1)?.content
  if (!receipts.length) return tool('oxlyc_read_canvas', { nodeId: 'opening' })
  if (receipts.length === 1) {
    assert.match(result, /初始内容/)
    version = JSON.parse(result).version
    return tool('oxlyc_resolve_canvas_request', { userQuote: question, effects: ['edit'], target: '片头', nodeIds: ['opening'] })
  }
  if (receipts.length === 2) return tool('oxlyc_set_node_prompt', { nodeId: 'opening', version, prompt: updated })
  assert.equal(receipts.length, 3)
  assert.match(result, /"changed":\s*true/)
  return { content: '片头已经更新' }
}

const mock = http.createServer(async (request, response) => {
  try {
    assert.equal(request.url, '/v1/chat/completions')
    let raw = ''
    request.setEncoding('utf8')
    for await (const part of request) raw += part
    const body = JSON.parse(raw)
    const delta = answer(body)
    if (!delta) {
      stopped = true
      response.once('close', () => { sawCancellation = true })
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const chunk = (part, reason) => response.write('data: ' + JSON.stringify({
      id: 'dopi-' + calls.length, object: 'chat.completion.chunk', model: body.model, created: Math.floor(Date.now() / 1000),
      choices: [{ index: 0, delta: part, finish_reason: reason }],
    }) + '\n\n')
    chunk({ role: 'assistant', ...delta }, null)
    chunk({}, delta.tool_calls ? 'tool_calls' : 'stop')
    response.end('data: [DONE]\n\n')
  } catch (error) {
    errors.push(error)
    console.error(error.message.slice(0, 480))
    response.writeHead(400).end('local test failed')
  }
})
await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve))
let app, page
try {
  const { env } = isolatedElectronLaunchOptions(root, temp)
  for (const key of Object.keys(env)) {
    if (/^(?:ZCODE_|ELECTRON_RUN_AS_NODE|VITE_DEV_SERVER_URL|OXLYC_DESKTOP_DEV|OXLYC_DISABLE_CAPABILITY_CORE)/i.test(key)) delete env[key]
  }
  Object.assign(env, {
    OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
    HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'),
    ZCODE_DATA_BASE_DIR: path.join(temp, 'zcode'), ZCODE_STORAGE_DIR: path.join(temp, 'storage'),
    ZCODE_SESSION_DB_PATH: path.join(temp, 'sessions.db'), ZCODE_LOG_DIR: path.join(temp, 'logs'),
    ZCODE_PERSONAL_PROVIDER_CONFIG_FILE: path.join(temp, 'local.json'),
    ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: path.join(temp, 'builtin.json'), ZCODE_NO_PROXY: 'localhost,127.0.0.1',
  })
  fs.copyFileSync(path.resolve(path.dirname(installation.args[0]), '../config/provider/zcode-builtin.json'), env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE)
  const localModels = JSON.stringify({ schemaVersion: 1, config: {
    providerConfigRules: { providerRules: [{ providerId: 'canvas-qa', providerName: 'Local QA', config: {
      group: 'standard-personal', access: { type: 'api-key', apiKey: 'loopback-only' },
      api: { type: 'openai-chat-completions', baseUrl: 'http://127.0.0.1:' + mock.address().port + '/v1' },
      personalModelIds: ['check-1', 'check-2'],
    } }] }, modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
    defaultModelSelection: { providerId: 'canvas-qa', modelId: 'check-1' },
  } })
  const entry = path.join(temp, 'main.cjs')
  fs.writeFileSync(entry, [
    "const {app,BrowserWindow}=require('electron')",
    'app.setAppPath(' + JSON.stringify(root) + ')',
    'BrowserWindow.prototype.show=function(){}',
    "app.commandLine.appendSwitch('disable-background-timer-throttling')",
    // Prepare the real workspace but never open or grant trust in the user's ZCode window.
    'const workspace = require(' + JSON.stringify(path.join(root, 'dist-electron/ai/nativeCanvas/zcodeWorkspace.js')) + ')',
    'workspace.openZCodeWorkspace = async () => { globalThis.canvasFolder = await workspace.prepareZCodeWorkspace(); return { ok: true } }',
    ...(verifyInstaller ? [
      'const install = require(' + JSON.stringify(path.join(root, 'dist-electron/ai/nativeCanvas/zcodeInstaller.js')) + ')',
      'const discovery = require(' + JSON.stringify(path.join(root, 'dist-electron/ai/nativeCanvas/zcodeInstallation.js')) + ')',
      'const { discoverZCodeInstallation, resolveZCodeRuntime } = discovery',
      'const { installZCodeDesktop } = install',
      'globalThis.setupProbe = { installed: false, phases: [], attempts: 0 }',
      'discovery.discoverZCodeInstallation = async () => setupProbe.installed ? discoverZCodeInstallation() : null',
      'discovery.resolveZCodeRuntime = async () => setupProbe.installed ? resolveZCodeRuntime() : null',
      'install.installZCodeDesktop = async report => {',
      '  setupProbe.attempts++',
      '  return installZCodeDesktop(p => { setupProbe.phases.push(p); report(p) }, {',
      '    present: async () => setupProbe.installed,',
      '    launch: async (file, args) => { setupProbe.args = args; setupProbe.file = file; setupProbe.installed = true }',
      '  })',
      '}',
    ] : []),
    'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ')',
  ].join('\n'))
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  page = await app.firstWindow()
  page.setDefaultTimeout(35000)
  page.on('pageerror', error => errors.push(error))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    const id = 'canvas-zcode', canvasId = 'canvas-1-1'
    const snapshot = { nodes: [{ id: 'opening', title: '片头', prompt: '初始内容', kind: 'text', categoryId: 'shots',
      position: { x: 80, y: 60 }, history: [], status: 'idle', references: [], meta: {} }], edges: [], groups: [], selectedNodeIds: [] }
    await window.oxlycDesktop.projects.create({ id, name: 'ZCode 画布验收', version: 2, payload: {
      generationCanvas: snapshot, activeGenerationCanvasId: canvasId,
      generationCanvases: [{ id: canvasId, name: '1-1', createdAt: 1, updatedAt: 1, snapshot }],
    } })
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify([id, canvasId]), JSON.stringify({ mode: 'native', agent: 'zcode' }))
    location.hash = '/studio?projectId=' + id
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await page.reload()
    await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
    await button('画布').click()
    await page.locator('[data-node-id="opening"]').first().waitFor()
    const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
    if (await launcher.isVisible()) await launcher.click()
    await page.locator('.canvas-assistant__current-agent').getByText('ZCode', { exact: true }).waitFor()
  }
  const send = async text => {
    await page.getByRole('textbox', { name: '画布助手输入' }).fill(text)
    await button('发送').click()
  }
  const models = page.getByRole('combobox', { name: '本机对话模型' })
  const messages = page.locator('.canvas-assistant__messages')
  await open()
  const panel = page.locator('.canvas-assistant')
  if (verifyInstaller) {
    await button('安装').waitFor()
    assert.equal(await panel.getByRole('link', { name: '官网下载' }).count(), 0)
    await panel.screenshot({ path: path.join(artifact, 'install.png') })
    await button('安装').click()
    await panel.getByRole('progressbar', { name: '下载中' }).waitFor({ timeout: 45000 })
    await panel.screenshot({ path: path.join(artifact, 'downloading.png') })
    await button('在 ZCode 中操作画布').waitFor({ timeout: 360000 })
    const result = await app.evaluate(() => globalThis.setupProbe)
    assert.equal(result.attempts, 1)
    assert.deepEqual(result.args, ['/S', '/currentuser'])
    assert.deepEqual([...new Set(result.phases.map(p => p.phase))], ['downloading', 'verifying', 'installing'])
    const complete = result.phases.findLast(p => p.phase === 'downloading')
    assert.ok(complete.total > 0 && complete.bytes === complete.total)
    assert.equal(fs.existsSync(result.file), false)
    console.log('PASS live ZCode download, size, SHA-512, Windows signature and rediscovery (NSIS launch simulated)', complete.bytes)
  }
  await panel.getByText(/模型设置 → 添加供应商/).first().waitFor()
  await panel.getByText(/Start Plan/).first().waitFor()
  const windows = process.platform === 'win32'
  await button(windows ? '在 ZCode 中操作画布' : '打开 ZCode').waitFor()
  assert.equal(await button('发送').isDisabled(), true)
  assert.equal(calls.length, 0)
  await panel.screenshot({ path: path.join(artifact, 'setup.png') })
  if (windows) {
    assert.equal(await app.evaluate(() => globalThis.canvasFolder), undefined)
    await button('在 ZCode 中操作画布').click()
    await panel.getByText(/信任工作区的 dopi/).waitFor()
    const folder = await app.evaluate(() => globalThis.canvasFolder)
    assert.ok(folder.startsWith(env.OXLYC_SETTINGS_DIR + path.sep))
    const server = JSON.parse(fs.readFileSync(path.join(folder, '.zcode/config.json'), 'utf8')).mcp.servers.dopi
    assert.deepEqual(server.env, { OXLYC_MCP_STDIO: '1' })
    const client = new Client({ name: 'dopi-workspace-smoke', version: '1.0' })
    try {
      await client.connect(new StdioClientTransport({ command: server.command, args: server.args,
        cwd: folder, env: { ...env, ...server.env, OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'mcp-user') }, stderr: 'ignore' }))
      const tools = await client.listTools()
      assert.ok(tools.tools.some(tool => tool.name === 'oxlyc_set_node_prompt'))
      const result = await client.callTool({ name: 'oxlyc_read_canvas', arguments: { projectId: 'canvas-zcode', nodeId: 'opening' } })
      assert.match(JSON.stringify(result.content), /初始内容/)
      assert.equal(calls.length, 0)
      console.log('PASS DOPI workspace MCP read a live test canvas without a model call')
    } finally { await client.close() }
  }
  fs.writeFileSync(env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE, localModels)
  await button('验证连接').click()
  await models.locator('option').filter({ hasText: 'check-1' }).waitFor({ state: 'attached' })
  assert.equal(await models.locator('option').filter({ hasText: 'Local QA' }).count(), 2)
  await send(question)
  await messages.getByText('片头已经更新', { exact: true }).waitFor({ timeout: 70000 })
  await button('发送').waitFor()
  await page.locator('[data-node-id="opening"]').getByText(updated, { exact: true }).first().waitFor()
  await page.locator('[data-project-save-state="saved"]').waitFor()
  await open()
  await messages.getByText('片头已经更新', { exact: true }).waitFor()
  const newName = '改名后继续 ZCode 对话'
  await button('重命名「ZCode 画布验收」').click()
  const nameInput = page.getByRole('textbox', { name: '重命名「ZCode 画布验收」' })
  await nameInput.fill(newName)
  await nameInput.press('Enter')
  await page.locator('button[aria-busy="false"]').filter({ hasText: newName }).waitFor()
  assert.ok(fs.existsSync(path.join(temp, 'projects', newName, '.oxlyc', 'project.json')), 'the real folder was renamed')
  await models.selectOption({ label: 'check-2 · Local QA' })
  await send('请继续上文')
  await messages.getByText('续聊已确认', { exact: true }).waitFor()
  await button('发送').waitFor()
  await panel.screenshot({ path: path.join(artifact, 'conversation.png') })
  await send('先暂停在这')
  await button('停止回复').waitFor()
  await new Promise((resolve, reject) => {
    const start = Date.now()
    const check = () => {
      if (stopped) return resolve()
      if (Date.now() - start > 30_000) return reject(Error('ZCode did not start the cancellable request'))
      setTimeout(check, 100)
    }
    check()
  })
  await button('停止回复').click()
  await button('发送').waitFor()
  await page.waitForFunction(async () => !(await window.oxlycDesktop.nativeCanvas.usage()).some(row => row.agent === 'zcode'))
  assert.equal(sawCancellation, true)
  assert.deepEqual(errors, [])
  console.log('PASS ZCode Desktop, isolated models, canvas read/intent/edit, reload, rename, resume, switch model, stop', calls)
} catch (error) {
  if (page) {
    await page.screenshot({ path: path.join(artifact, 'failure.png') }).catch(() => {})
    console.error((await page.locator('.canvas-assistant').innerText({ timeout: 1000 }).catch(() => '')).slice(-600))
  }
  console.error('Isolated check folder', temp, 'Requests', calls)
  throw error
} finally {
  if (app) await app.close().catch(() => {})
  mock.closeAllConnections()
  mock.close()
}
