import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const output = path.resolve(process.env.OXLYC_BOT_TEST_OUTPUT || `.tmp/bot-crew/live-validation-${Date.now()}`)
const settingsRoot = path.join(output, 'electron-data')
process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
fs.mkdirSync(output, { recursive: true })
const hermesHome = path.join(output, 'hermes-home')
for (const profile of ['default', 'oxlyc', 'film-director', 'gaffer', 'cinematographer']) {
  const relative = profile === 'default' ? '' : `profiles/${profile}`
  const destination = path.join(hermesHome, relative)
  fs.mkdirSync(destination, { recursive: true })
  for (const name of ['config.yaml', '.env']) {
    const source = path.resolve('../.runtime/hermes-home', relative, name)
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(destination, name))
  }
}
const app = await _electron.launch({ executablePath: path.resolve('node_modules/electron/dist/electron.exe'), args: ['.'], cwd: process.cwd(), timeout: 90000, env: {
  ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_ELECTRON_USER_DATA_DIR: settingsRoot, OXLYC_SETTINGS_DIR: settingsRoot,
  OXLYC_PROJECTS_DIR: path.join(output, 'native-projects'), OXLYC_HERMES_PROFILE: 'oxlyc', HERMES_PROFILE: 'oxlyc',
  HERMES_HOME: hermesHome, HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks'), OXLYC_HERMES_PYTHON: path.resolve('../.runtime/hermes-venv/Scripts/python.exe'),
  OXLYC_HERMES_SOURCE_DIR: path.resolve('../Hermes'),
} })
app.process().stderr.on('data', chunk => {
  const text = String(chunk)
  if (/Traceback|Error|exception|websocket|ws /i.test(text)) console.error(text.slice(-2500))
})
let project
try {
  const page = await app.firstWindow()
  const pageErrors = []
  page.on('console', message => { if (message.type() === 'error' && /frame-src|Content Security Policy/.test(message.text())) pageErrors.push(message.text()) })
  await page.route('https://hermes-agent.nousresearch.com/**', route => route.fulfill({ status: 200, contentType: 'text/html',
    headers: { 'Content-Security-Policy': "script-src 'unsafe-inline'" },
    body: '<!doctype html><html><body><script>document.body.textContent="Official hub iframe scripts loaded"</script></body></html>' }))
  page.on('pageerror', error => console.error('RENDERER:', error.message))
  page.on('dialog', dialog => { void dialog.accept().catch(() => undefined) })
  await page.waitForLoadState('domcontentloaded')
  project = await app.evaluate(({ app }, { root, existingId, restoreDirectory, resetTaskId }) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const repository = require(require('node:path').join(app.getAppPath(), 'dist-electron/projects/repository.js'))
    if (existingId) {
      if (!repository.readProject(existingId) && restoreDirectory) {
        const path = require('node:path')
        const directory = path.resolve(restoreDirectory)
        if (!directory.startsWith(path.dirname(root) + path.sep)) throw new Error('Only isolated test folders can be rebound')
        const record = JSON.parse(require('node:fs').readFileSync(path.join(directory, '.oxlyc/project.json'), 'utf8'))
        if (record.id !== existingId) throw new Error('Test folder identity mismatch')
        const settings = require(path.join(app.getAppPath(), 'dist-electron/runtimePaths.js')).getWorkspaceRepositoryDeps().settingsRoot
        require(path.join(app.getAppPath(), 'dist-electron/workspace/workspaceRegistry.js')).rememberWorkspace(settings, record, { source: 'folder' })
      }
      const record = repository.readProject(existingId)
      const directory = repository.projectDirById(existingId)
      if (!record || !directory || !require('node:path').resolve(directory).startsWith(require('node:path').dirname(root) + require('node:path').sep)) throw new Error('Only isolated BOT test projects can be resumed')
      if (resetTaskId && record.payload) {
        // Exercise fresh automatic delivery without bypassing dirty-node protection.
        const resetSnapshot = snapshot => {
          if (!Array.isArray(snapshot?.nodes)) return snapshot
          const removed = new Set(snapshot.nodes.filter(node => node.kind === 'video'
            && node.meta?.directorPromptUnitKey?.startsWith(`${resetTaskId}:`)).map(node => node.id))
          return { ...snapshot, nodes: snapshot.nodes.filter(node => !removed.has(node.id)),
            edges: (snapshot.edges || []).filter(edge => !removed.has(edge.source) && !removed.has(edge.target)) }
        }
        record.payload.generationCanvas = resetSnapshot(record.payload.generationCanvas)
        if (Array.isArray(record.payload.generationCanvases)) {
          record.payload.generationCanvases = record.payload.generationCanvases.map(canvas => ({ ...canvas,
            snapshot: resetSnapshot(canvas.snapshot) }))
        }
        return repository.saveProject(existingId, record)
      }
      return record
    }
    return repository.createProject({ name: 'BOT 工作流验收', rootPath: root })
  }, { root: path.join(output, process.env.OXLYC_LIVE_MODEL_TEST === '1' ? `live-project-${Date.now()}` : 'live-project'), existingId: process.env.OXLYC_LIVE_TEST_PROJECT_ID, restoreDirectory: process.env.OXLYC_LIVE_TEST_RESTORE_DIR,
    resetTaskId: process.env.OXLYC_LIVE_TEST_RESUME_TASK })
  console.log('TEST_PROJECT', project.id)
  if (process.env.OXLYC_LIVE_TEST_RESUME_TASK) {
    // This isolated fixture explicitly refreshes its old delivery; user history does not.
    await page.evaluate(({ projectId, taskId }) => {
      localStorage.removeItem(`oxlyc.director-prompt-canvas-delivered:${projectId}:${taskId}:reply`)
      localStorage.removeItem(`oxlyc.director-prompt-markdown-delivered:v1:${projectId}:${taskId}:reply`)
    }, { projectId: project.id, taskId: process.env.OXLYC_LIVE_TEST_RESUME_TASK })
  }
  const roster = await app.evaluate(async ({ app }) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const manager = require(require('node:path').join(app.getAppPath(), 'dist-electron/ai/hermes/runtimeManager.js')).hermesRuntimeManager
    let diagnostic = ''
    manager.options.launchChild = (launch, env) => {
      const child = require('node:child_process').spawn(launch.command, launch.args, { cwd: launch.cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      child.stderr.on('data', chunk => { diagnostic = (diagnostic + String(chunk)).slice(-5000) })
      return child
    }
    let result
    try { result = await manager.requestProfileDesktopRpc('oxlyc', 'profiles.list', { include_sessions: false }) }
    catch (error) { throw new Error(`${error.message}\n${diagnostic}`) }
    return { names: result.profiles.map(profile => profile.name), protocol: result.bot_mode_protocol }
  })
  assert(roster.names.includes('film-director') && roster.names.includes('gaffer') && roster.names.includes('cinematographer'))
  console.log('LIVE_ROSTER', JSON.stringify(roster))
  const session = await app.evaluate(async ({ app }) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const manager = require(require('node:path').join(app.getAppPath(), 'dist-electron/ai/hermes/runtimeManager.js')).hermesRuntimeManager
    const created = await manager.requestProfileDesktopRpc('film-director', 'session.create', { profile: 'film-director' })
    const resumed = await manager.requestProfileDesktopRpc('film-director', 'session.resume', { session_id: created.stored_session_id, profile: 'film-director' })
    return { created: created.stored_session_id, resumed: resumed.session_id }
  })
  assert(session.created && session.resumed)
  console.log('LIVE_SESSION', JSON.stringify(session))
  const url = new URL(page.url())
  url.searchParams.set('step', 'create')
  url.hash = `/studio?projectId=${encodeURIComponent(project.id)}`
  await page.goto(url.toString())
  await page.evaluate(() => { window.__botApiCalls = []; window.addEventListener('message', event => {
    if (event.data?.channel === 'oxlyc-hermes-capabilities' && event.data.payload?.kind === 'api') window.__botApiCalls.push(event.data.payload.request.path)
  }) })
  console.log('UI', await page.locator('body').innerText())
  await page.getByRole('button', { name: 'BOT 模式', exact: true }).waitFor({ timeout: 30000 })
  if (!await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count()) await page.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  try {
    await frame.getByText('摄影指导', { exact: true }).first().waitFor({ timeout: 90000 })
    await frame.getByText('虚拟剧组', { exact: true }).first().click()
    await frame.getByText('虚拟剧组', { exact: true }).first().waitFor()
  } catch (error) {
    console.error('BOT_BODY', await frame.locator('body').innerText({ timeout: 1000 }).catch(() => page.locator('body').innerText()))
    await page.screenshot({ path: path.join(output, 'live-failure.png') })
    throw error
  }
  if (process.env.OXLYC_BOT_TEST_SCREENSHOTS === '1') await page.screenshot({ path: path.join(output, 'live-official-bots.png'), timeout: 10000 })
  console.log('PASS live embedded official BOT roster')
  if (process.env.OXLYC_LIVE_MODEL_TEST !== '1') {
    await frame.getByText('摄影指导', { exact: true }).first().click()
    const chat = frame.locator('[data-oxlyc-native-chat]')
    await chat.locator('[contenteditable="true"]').first().waitFor()
    const attachment = path.join(output, 'script-attachment.txt')
    fs.writeFileSync(attachment, '1-1 夜 内 值班室\n林夏：把门关上。', 'utf8')
    await chat.locator('input[type="file"]').first().setInputFiles(attachment)
    await chat.getByText('script-attachment.txt', { exact: true }).waitFor({ timeout: 30000 })
    assert(!(await chat.innerText()).includes('Unsupported BOT RPC'))
    console.log('PASS real native private composer and file attachment')
    await frame.getByText('导演', { exact: true }).first().click({ button: 'right' })
    await frame.getByRole('menuitem', { name: /编辑/ }).click()
    await frame.getByRole('button', { name: /高级/ }).click()
    await frame.locator('iframe[src*="hermes-agent.nousresearch.com/docs/skills"]').waitFor({ state: 'attached', timeout: 30000 })
    const hub = frame.frameLocator('iframe[src*="hermes-agent.nousresearch.com/docs/skills"]')
    await hub.getByText('Official hub iframe scripts loaded', { exact: true }).waitFor({ timeout: 30000 })
    await frame.getByRole('button', { name: '重试', exact: true }).click()
    await hub.getByText('Official hub iframe scripts loaded', { exact: true }).waitFor()
    assert.deepEqual(pageErrors, [])
    if (process.env.OXLYC_BOT_TEST_SCREENSHOTS === '1') await page.screenshot({ path: path.join(output, 'live-skills-hub.png'), timeout: 10000 })
    console.log('PASS nested skills hub frame, remote CSP preservation and retry')
    await page.keyboard.press('Escape')
  }
  if (process.env.OXLYC_LIVE_MODEL_TEST === '1') {
    const response = await page.evaluate(async projectId => window.oxlycDesktop.bots.startProduction(projectId,
      '1-1 夜 内 值班室\n林夏站在桌边，合上文件夹。她看向门口，停了一下。\n林夏（平静）：把门关上。\n门外的人轻轻关门。林夏握着文件夹，慢慢坐下。\n要求：一段 10 秒，一镜到底，使用整数秒。', 'live-model-test-20260930'), project.id)
    console.log('LIVE_PRODUCTION', JSON.stringify(response))
    const duplicate = await page.evaluate(async projectId => window.oxlycDesktop.bots.startProduction(projectId,
      '1-1 夜 内 值班室\n林夏站在桌边，合上文件夹。她看向门口，停了一下。\n林夏（平静）：把门关上。\n门外的人轻轻关门。林夏握着文件夹，慢慢坐下。\n要求：一段 10 秒，一镜到底，使用整数秒。', 'live-model-test-20260930'), project.id)
    assert.equal(duplicate.taskId, response.taskId)
    if (process.env.OXLYC_LIVE_TEST_RESUME_TASK) {
      const boardId = await app.evaluate(({ app }, id) => {
        const require = process.mainModule.require.bind(process.mainModule)
        return require(require('node:path').join(app.getAppPath(), 'dist-electron/kanban/projectBoard.js')).projectBoardId(id)
      }, project.id)
      await page.evaluate(async ({ taskId, boardId }) => window.oxlycDesktop.kanban.desktopApi({
        path: `/api/plugins/kanban/tasks/${encodeURIComponent(taskId)}?board=${encodeURIComponent(boardId)}`, method: 'PATCH', body: { status: 'ready' },
      }), { taskId: process.env.OXLYC_LIVE_TEST_RESUME_TASK, boardId })
    }
    const deadline = Date.now() + 900000
    let completed = false
    let finalTaskId
    while (Date.now() < deadline) {
      const status = await page.evaluate(projectId => window.oxlycDesktop.kanban.agentStatus(projectId), project.id)
      const tasks = status.agents.flatMap(agent => agent.tasks.map(task => ({ id: task.id, role: agent.assignee, status: task.status, title: task.title, body: task.body })))
      console.log('LIVE_TASKS', JSON.stringify(tasks.map(({ body, ...task }) => task)))
      const final = tasks.find(task => task.role === 'oxlyc-program-assembly' && task.status === 'done')
      if (final) { completed = true; finalTaskId = final.id; break }
      if (tasks.some(task => task.status === 'blocked' || task.status === 'triage')) throw new Error('Live production needs attention; inspect the project board')
      await new Promise(resolve => setTimeout(resolve, 15000))
    }
    assert(completed, 'Live model workflow did not complete within fifteen minutes')
    await page.waitForFunction(({ projectId, finalTaskId }) => {
      const record = window.oxlycDesktop.projects.read(projectId)
      return record?.payload?.generationCanvas?.nodes?.some(node => node.kind === 'video'
        && node.meta?.directorPromptUnitKey?.startsWith(`${finalTaskId}:`)
        && !/\b(?:must_show|withhold|optional)\b|\d+\s*[-–—]\s*\d+\s*秒/.test(node.prompt))
    }, { projectId: project.id, finalTaskId }, { timeout: 75000 })
    console.log('PASS live program reply created and persisted a canvas video prompt node')
    await page.screenshot({ path: path.join(output, 'live-production.png') })
    const delivery = await page.evaluate(({ projectId, finalTaskId }) => {
      const record = window.oxlycDesktop.projects.read(projectId)
      return record.payload.generationCanvas.nodes.filter(node => node.meta?.directorPromptUnitKey?.startsWith(`${finalTaskId}:`))
        .map(node => ({ id: node.id, kind: node.kind, duration: node.meta.duration, promptLength: node.prompt.length,
          preservesDialogue: node.prompt.includes('林夏：把门关上。') }))
    }, { projectId: project.id, finalTaskId })
    assert.equal(delivery.filter(node => node.kind === 'video').length, 1)
    assert.equal(delivery[0].duration, 10)
    assert(delivery[0].promptLength > 0)
    assert(delivery[0].preservesDialogue)
    console.log('LIVE_CANVAS', JSON.stringify(delivery))
    await page.getByRole('button', { name: '画布', exact: true }).first().click()
    await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor({ timeout: 30000 })
    await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 30000 })
    await page.locator(`[data-node-id="${delivery[0].id}"]`).waitFor({ state: 'attached', timeout: 30000 })
    await page.mouse.move(800, 400)
    const fitView = page.getByRole('button', { name: '适应视图', exact: true })
    await fitView.focus()
    await fitView.press('Enter')
    await page.locator(`[data-node-id="${delivery[0].id}"]`).waitFor({ timeout: 30000 })
    await page.waitForTimeout(750)
    await page.screenshot({ path: path.join(output, 'live-canvas.png') })
  }
  if (process.env.OXLYC_BOT_TEST_SCREENSHOTS === '1') await page.screenshot({ path: path.join(output, 'live-app.png'), timeout: 10000 })
  console.log('PASS live official profile roster and persistent session create/resume')
} catch (error) {
  const page = app.windows()[0]
  console.error('API_PATHS', await page.evaluate(() => window.__botApiCalls))
  console.error('TEST_BODY', (await page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]').locator('body').innerText({ timeout: 1500 }).catch(() => page.locator('body').innerText())).slice(0, 2000))
  if (process.env.OXLYC_BOT_TEST_SCREENSHOTS === '1') await page.screenshot({ path: path.join(output, 'live-failure.png'), timeout: 10000 }).catch(() => undefined)
  throw error
} finally {
  await app.close()
  if (process.env.OXLYC_LIVE_TEST_CLEANUP === '1') {
    // Unlink only isolated folder bindings after autosave has stopped; retain evidence.
    const require = createRequire(import.meta.url)
    const registry = require(path.resolve('dist-electron/workspace/workspaceRegistry.js'))
    const removed = []
    for (const entry of registry.listRecentWorkspaces(settingsRoot)) {
      if (!path.resolve(entry.rootPath).startsWith(output + path.sep)) continue
      if (entry.source !== 'folder') continue
      registry.removeWorkspaceReference(settingsRoot, entry.id)
      removed.push(entry.id)
    }
    console.log('UNLINKED_TEST_PROJECTS', JSON.stringify(removed))
  }
}
