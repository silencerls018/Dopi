// Run with OXLYC_E2E_BUILD_ROOT pointing at a build containing dist and dist-electron.
// Production main, preload and stdio. The only client is the bundled MCP SDK.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const require = createRequire(import.meta.url)
const binary = require('electron')
const root = fileURLToPath(new URL('../../', import.meta.url))
assert.ok(process.env.OXLYC_E2E_BUILD_ROOT, 'Set OXLYC_E2E_BUILD_ROOT to an isolated production build')
const build = fs.realpathSync(process.env.OXLYC_E2E_BUILD_ROOT)
assert.notEqual(build, fs.realpathSync(root))
const entry = path.join(build, 'dist-electron', 'entry.js')
const renderer = path.join(build, 'dist', 'index.html')
for (const file of [entry, renderer]) assert.ok(fs.statSync(file).isFile())
const base = path.join(root, '.tmp')
fs.mkdirSync(base, { recursive: true })
const temp = fs.realpathSync(fs.mkdtempSync(path.join(base, 'MCP 新用户 ')))
const home = path.join(temp, 'home')
const launcher = path.join(temp, 'launcher')
const files = { codex: path.join(home, '.codex', 'config.toml'), claude: path.join(home, '.claude.json'),
  cursor: path.join(home, '.cursor', 'mcp.json') }
const policy = { readOnly: true, canvasProfile: true }
const fullAccess = { readOnly: false, canvasProfile: false }
const seed = '# existing configuration\n[mcp_servers.fixture]\ncommand = "fixture-only"\n'
const name = '隔离画布连接检查'
const projectId = 'mcp-onboarding'

function inside(file) {
  const relative = path.relative(temp, file)
  assert.ok(relative && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..')
  // Reject junctions and symlinks even on the parent of a not-yet-created file.
  let parent = temp
  for (const segment of relative.split(path.sep)) {
    parent = path.join(parent, segment)
    if (fs.existsSync(parent)) assert.equal(fs.realpathSync(parent), parent)
  }
  return file
}

function directory(suffix) {
  const dir = inside(path.join(temp, suffix))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function checkConfig(info) {
  for (const [key, file] of Object.entries(files)) {
    assert.equal(inside(info.clients[key].configPath), file)
    if (key !== 'codex') assert.equal(fs.existsSync(file), false, 'Unexpected client configuration')
  }
  assert.equal(fs.realpathSync(info.server.command), fs.realpathSync(binary))
  assert.deepEqual(info.server.args, [launcher])
  assert.deepEqual(info.server.env, { OXLYC_MCP_STDIO: '1' })
}

function envForFixture() {
  // Do not forward developer credentials, profile overrides or NODE_OPTIONS.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PROGRAMFILES(?:\(X86\))?|PROCESSOR_ARCHITECTURE|USERNAME|USER|LOGNAME|LANG|LC_ALL|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|SHELL)$/i.test(key)))
  const drive = path.parse(home).root
  return {
    ...env, HOME: directory('home'), USERPROFILE: home, HOMEDRIVE: drive.slice(0, -1), HOMEPATH: home.slice(drive.length - 1),
    TEMP: temp, TMP: temp, TMPDIR: temp, APPDATA: directory('roaming'), LOCALAPPDATA: directory('local'),
    XDG_CONFIG_HOME: directory('config'), XDG_CACHE_HOME: directory('cache'), XDG_DATA_HOME: directory('data'),
    CODEX_HOME: directory('home/.codex'), CLAUDE_CONFIG_DIR: home,
    OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
    OXLYC_ELECTRON_USER_DATA_DIR: directory('profile'), OXLYC_SETTINGS_DIR: directory('settings'),
    OXLYC_PROJECTS_DIR: directory('projects'), OXLYC_CAPABILITY_DIR: directory('capability'),
    HERMES_HOME: directory('hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'),
  }
}

// Dev builds advertise app.getAppPath() in the stdio entry. Supply a disposable
// Electron package that points both desktop and stdio at this exact build.
function prepareLauncher(env) {
  for (const file of Object.values(files)) inside(file)
  const probe = execFileSync(process.execPath, ['-e', "process.stdout.write(require('node:os').homedir())"],
    { env, cwd: temp, encoding: 'utf8', windowsHide: true })
  assert.equal(probe, home)
  directory('launcher')
  fs.writeFileSync(inside(path.join(launcher, 'package.json')), JSON.stringify({ name: 'canvas-mcp-check', main: 'main.cjs' }))
  fs.writeFileSync(inside(path.join(launcher, 'main.cjs')), `
    const { app, BrowserWindow } = require('electron')
    const assert = require('node:assert/strict')
    const home = ${JSON.stringify(home)}
    assert.equal(require('node:os').homedir(), home)
    assert.equal(process.env.OXLYC_CAPABILITY_DIR, ${JSON.stringify(env.OXLYC_CAPABILITY_DIR)})
    assert.equal(process.env.OXLYC_PROJECTS_DIR, ${JSON.stringify(env.OXLYC_PROJECTS_DIR)})
    assert.equal(app.getAppPath(), ${JSON.stringify(launcher)})
    app.setPath('home', home)
    app.setPath('appData', process.env.APPDATA)
    app.setPath('documents', home)
    BrowserWindow.prototype.show = function () {}
    app.commandLine.appendSwitch('disable-background-timer-throttling')
    app.commandLine.appendSwitch('disable-renderer-backgrounding')
    require(${JSON.stringify(entry)})
  `)
}

async function openSample(page) {
  await page.evaluate(async ({ name, projectId }) => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const canvasId = 'canvas-1-1'
    const snapshot = {
      nodes: ['first', 'second'].map((id, i) => ({
        id, kind: 'text', title: id, prompt: '测试文本 ' + id, position: { x: i * 440, y: 0 },
      })), edges: [], groups: [],
    }
    await window.oxlycDesktop.projects.create({ id: projectId, name, version: 2, payload: {
      generationCanvas: snapshot, activeGenerationCanvasId: canvasId,
      generationCanvases: [{ id: canvasId, name: '1-1', createdAt: 1, updatedAt: 1, snapshot }],
    } })
  }, { name, projectId })
  const { rootPath } = await page.evaluate(id => window.oxlycDesktop.projects.diagnose(id), projectId)
  inside(fs.realpathSync(rootPath))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('[data-project-card]').filter({ hasText: name }).click()
  await page.waitForFunction(id => location.hash.includes('projectId=' + id), projectId)
  await page.locator('[data-node-id="first"]').first().waitFor()
}

async function checkExternalClient(page, env, info, readOnly) {
  checkConfig(info)
  const variant = readOnly ? 'readOnlyCanvas' : 'standard'
  const server = JSON.parse(info.clients.claude.snippets[variant]).mcpServers.oxlyc
  assert.deepEqual(server, readOnly ? { ...info.server, env: {
    OXLYC_MCP_STDIO: '1', DOPI_MCP_READ_ONLY: '1', DOPI_MCP_PROFILE: 'canvas',
  } } : info.server)
  const transport = new StdioClientTransport({ ...server, env: { ...env, ...server.env }, cwd: temp, stderr: 'ignore' })
  const client = new Client({ name: 'dopi-onboarding-test', version: '1.0.0' })
  try {
    await client.connect(transport, { timeout: 20000 })
    const { tools } = await client.listTools()
    assert.ok(tools.length > 0)
    async function call(name, args) {
      const result = await client.callTool({ name, arguments: args })
      assert.ok(!result.isError, 'MCP failed on ' + name)
      return JSON.parse(result.content[0].text)
    }
    const listing = await call('oxlyc_list_projects', { query: name })
    assert.equal(listing.exactMatches, 1)
    assert.equal(listing.projects[0].id, projectId)
    const { rootPath } = await page.evaluate(id => window.oxlycDesktop.projects.diagnose(id), projectId)
    inside(fs.realpathSync(rootPath))
    const node = { kind: 'text', title: '外部助手接入测试', prompt: '仅创建文本节点，核对读写。' }
    const args = { projectId, nodes: [node] }
    if (!readOnly) {
      const add = tools.find(tool => tool.name === 'oxlyc_add_nodes')
      assert.ok(add && add.annotations?.readOnlyHint !== true)
      assert.ok(tools.some(tool => tool.name === 'oxlyc_crew_work'))
      const { ids } = await call('oxlyc_add_nodes', args)
      assert.equal(ids.length, 1)
      assert.ok(ids[0] && !['first', 'second'].includes(ids[0]))
      const saved = await call('oxlyc_read_canvas', { projectId, nodeId: ids[0] })
      assert.equal(saved.title, node.title)
      assert.equal(saved.prompt, node.prompt)
      await page.locator('[data-node-id="' + ids[0] + '"]').first().waitFor({ state: 'attached' })
      console.log('PASS · Full SDK catalog, text node creation, readback and live canvas update')
      return tools.length
    }
    assert.ok(tools.every(tool => tool.annotations?.readOnlyHint === true))
    assert.ok(!tools.some(tool => ['oxlyc_add_nodes', 'oxlyc_edit_canvas', 'oxlyc_generate', 'oxlyc_crew_work'].includes(tool.name)))
    const denied = await client.callTool({ name: 'oxlyc_add_nodes', arguments: args })
      .catch(error => ({ isError: error.code === -32602 }))
    assert.equal(denied.isError, true)
    assert.equal((await call('oxlyc_read_canvas', { projectId, context: {} })).totalNodes, 2)
    for (const id of ['first', 'second']) {
      await page.locator('[data-node-id="' + id + '"]').first().click({ position: { x: 12, y: 12 } })
      const selection = await call('oxlyc_read_canvas', { projectId, context: { selectedOnly: true } })
      assert.equal(selection.selectionSource, 'live')
      assert.equal(selection.selectedCount, 1)
      assert.deepEqual(selection.nodes.map(node => node.id), [id])
    }
    console.log('PASS · SDK stdio read-only discovery, write rejection, project lookup and two live canvas selections')
    return tools.length
  } finally {
    await client.close()
    await transport.close()
  }
}

let app
try {
  const env = envForFixture()
  prepareLauncher(env)
  app = await electron.launch({ executablePath: binary, args: [launcher, '--user-data-dir=' + env.OXLYC_ELECTRON_USER_DATA_DIR], env, cwd: temp })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), env.OXLYC_ELECTRON_USER_DATA_DIR)
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.waitForURL('**/index.html**', { waitUntil: 'domcontentloaded' })
  assert.equal(path.resolve(fileURLToPath(page.url())), renderer)
  await page.locator('.oxlyc-library-heading__title').waitFor()
  const read = async () => {
    const info = await page.evaluate(() => window.oxlycDesktop.capability.mcpInfoAsync())
    checkConfig(info)
    return info
  }
  const initial = await read()
  assert.ok(Object.values(initial.clients).every(client => !client.installed))
  await openSample(page)
  await page.waitForFunction(async () => (await window.oxlycDesktop.capability.mcpInfoAsync()).rpcRunning)
  const restrictedCount = await checkExternalClient(page, env, initial, true)
  const fullCount = await checkExternalClient(page, env, initial, false)
  assert.ok(fullCount > restrictedCount)
  const template = await page.evaluate(p => window.oxlycDesktop.capability.verifyMcpTemplate(p), policy)
  assert.equal(template.ok, true, template.reason)
  assert.equal(template.toolCount, restrictedCount)
  const standard = await page.evaluate(p => window.oxlycDesktop.capability.verifyMcpTemplate(p), fullAccess)
  assert.equal(standard.ok, true, standard.reason)
  assert.equal(standard.toolCount, fullCount)
  assert.ok(Object.values(files).every(file => !fs.existsSync(file)))
  console.log('PASS · Fresh Dopi template handshake without touching any client config',
    { fullTools: standard.toolCount, fullMs: standard.latencyMs, restrictedTools: template.toolCount, restrictedMs: template.latencyMs })

  checkConfig(await read())
  fs.writeFileSync(inside(files.codex), seed, { flag: 'wx' })
  checkConfig(await read())
  const installed = await page.evaluate(p => window.oxlycDesktop.capability.installMcp('codex', p), policy)
  assert.equal(installed.ok, true)
  assert.equal(inside(installed.configPath), files.codex)
  assert.equal(fs.readFileSync(inside(installed.backupPath), 'utf8'), seed)
  const configured = await read()
  assert.ok(configured.clients.codex.installed)
  assert.deepEqual(configured.clients.codex.policy, policy)
  const config = fs.readFileSync(files.codex, 'utf8')
  assert.ok(config.includes(seed.trim()) && config.includes(configured.clients.codex.snippets.readOnlyCanvas.trim()))
  const reconnect = await page.evaluate(() => window.oxlycDesktop.capability.installMcp('codex'))
  assert.ok(reconnect.ok)
  assert.deepEqual((await read()).clients.codex.policy, policy)
  const verified = await page.evaluate(() => window.oxlycDesktop.capability.verifyMcp('codex'))
  assert.equal(verified.ok, true, verified.reason)
  assert.equal(verified.toolCount, template.toolCount)
  console.log('PASS · Codex TOML merge, backup, restricted policy and verified launcher')

  const remove = async () => {
    checkConfig(await read())
    const removed = await page.evaluate(() => window.oxlycDesktop.capability.uninstallMcp('codex'))
    assert.equal(removed.ok, true)
    assert.equal((await read()).clients.codex.installed, false)
    assert.equal(fs.readFileSync(inside(files.codex), 'utf8').trim(), seed.trim())
    assert.equal((await page.evaluate(() => window.oxlycDesktop.capability.verifyMcp('codex'))).reason, 'not-installed')
  }
  await remove()
  await page.evaluate(() => { location.hash = '/studio' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.oxlyc-library-heading__title').waitFor()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '画布 MCP', exact: true }).click()
  const panel = page.locator('[data-settings-panel="mcp"]')
  const install = panel.getByRole('button', { name: '一键接入 Codex', exact: true })
  await install.waitFor()
  assert.equal(await panel.getByRole('checkbox').count(), 0)
  assert.equal((await read()).clients.codex.installed, false)
  assert.equal(fs.readFileSync(inside(files.codex), 'utf8').trim(), seed.trim())
  await install.click()
  await panel.getByRole('button', { name: '验证配置', exact: true }).waitFor()
  const full = await read()
  assert.equal(full.clients.codex.installed, true)
  assert.deepEqual(full.clients.codex.policy, fullAccess)
  assert.ok(fs.readFileSync(inside(files.codex), 'utf8').includes(full.clients.codex.snippets.standard.trim()))
  await panel.getByText('本机检查通过，' + standard.toolCount + ' 个工具可用。').waitFor()
  console.log('PASS · Settings one-click Codex defaults to full access, reconnect preserves existing restrictions')
  await remove()
  console.log('PASS · Removing the entry preserves the other MCP server')
} finally {
  await app?.close()
  assert.equal(path.dirname(temp), fs.realpathSync(base))
  assert.ok(path.basename(temp).startsWith('MCP 新用户 '))
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
