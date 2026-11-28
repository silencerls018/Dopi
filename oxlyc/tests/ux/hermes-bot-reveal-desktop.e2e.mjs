import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// Production shell, BOT iframe, file-card and project file IPC. Only conversation
// history and the final OS call are fixtures; no user chats or models are used.
const require = createRequire(import.meta.url)
const output = path.resolve(`.artifacts/bot-reveal-${Date.now()}`)
const root = path.join(output, 'project with spaces')
const file = path.join(root, 'cinematography', '雪林弓箭-摄影设计v1.md')
const contents = '# 摄影设计验收\n\n中文文件名和空格路径。\n'
fs.mkdirSync(path.dirname(file), { recursive: true })
fs.writeFileSync(file, contents)
const settings = path.join(output, 'settings')
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings,
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), HERMES_HOME: path.join(output, 'hermes-home'),
  HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks') }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], cwd: process.cwd(), env, timeout: 90000 })
let page
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  await page.waitForLoadState('domcontentloaded')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const project = await app.evaluate(({ app, ipcMain, shell }, { root, link }) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const repository = require(require('node:path').join(app.getAppPath(), 'dist-electron/projects/repository.js'))
    const project = repository.createProject({ name: 'BOT 打开文件夹验收', rootPath: root })
    const profile = 'cinematographer'
    const snapshot = { session_id: 'reveal-runtime', stored_session_id: 'reveal-stored',
      messages: [{ role: 'assistant', text: `完整成果在这里：\n\n[摄影设计](${link})` }],
      inflight: null, info: { cwd: root, model: 'fixture', provider: 'fixture' } }
    const storage = { 'selected-roster-bot-v1': `local::${profile}`, 'group-chats': {} }
    const original = ipcMain._invokeHandlers.get('oxlyc:bots:desktop')
    global.__botRevealPaths = []
    global.__botFileRequests = []
    global.__botGenerationRequests = 0
    shell.showItemInFolder = file => { global.__botRevealPaths.push(file) }
    ipcMain.removeHandler('oxlyc:bots:desktop')
    ipcMain.handle('oxlyc:bots:desktop', async (event, request) => {
      if (request.kind === 'file') {
        global.__botFileRequests.push({ action: request.action, path: request.path })
        return original(event, request)
      }
      if (request.kind === 'prepare') return { profile, projectRoot: root, projectId: project.id, storage, resetAt: 0 }
      if (request.kind === 'storage') { storage[request.key] = request.value; return { ok: true } }
      if (request.kind === 'catalog-models') return { providers: [], currentEffort: '' }
      if (request.kind === 'rpc') {
        if (request.method === 'prompt.submit') { global.__botGenerationRequests++; throw new Error('Model calls are forbidden in this test') }
        if (request.method === 'profiles.list') return { profiles: [{ name: profile, title: '摄影指导', display_name: '摄影指导', ui_meta: { 'hermes-bots': { title: '摄影指导' } }, sessions: [] }], bot_mode_protocol: true }
        if (request.method === 'session.list') return { sessions: [{ id: snapshot.stored_session_id, title: 'Bot Chat', profile }] }
        if (request.method === 'session.resume' || request.method === 'session.create') return snapshot
        if (request.method === 'profiles.sessions') return { sessions: [] }
        if (request.method === 'commands.catalog') return { commands: [] }
        if (request.method === 'model.options') return { providers: [] }
        if (request.method === 'session.control.read') return { control: { goal: null, loop: null, heartbeat: null, revision: 'reveal-0', updated_at: 0 } }
      }
      return {}
    })
    return project
  }, { root, link: pathToFileURL(file).href })
  const url = new URL(page.url())
  url.searchParams.set('step', 'create')
  url.hash = `/studio?projectId=${encodeURIComponent(project.id)}`
  await page.goto(url.href)
  const bots = page.getByRole('button', { name: 'BOT 模式', exact: true })
  await bots.waitFor({ timeout: 30000 })
  if (!await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count()) await bots.click()
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  const chat = frame.locator('[data-oxlyc-native-chat]')
  await chat.waitFor({ timeout: 30000 })
  const reveal = chat.getByRole('button', { name: '打开所在文件夹', exact: true })
  await reveal.click()
  await app.evaluate(async () => {
    const deadline = Date.now() + 5000
    while (!global.__botRevealPaths.length) {
      if (Date.now() > deadline) throw new Error('Click did not reach native showItemInFolder')
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  })
  assert.deepEqual(await app.evaluate(() => global.__botRevealPaths), [file])
  assert.equal(fs.readFileSync(file, 'utf8'), contents)
  console.log('PASS actual BOT file-card click through production project IPC to exact native reveal path')
  await chat.getByRole('button', { name: '打开预览', exact: true }).click()
  const preview = frame.locator('[data-oxlyc-file-preview]')
  await preview.getByRole('heading', { name: '摄影设计验收' }).waitFor()
  await preview.getByRole('button', { name: '关闭预览面板', exact: true }).click()
  await preview.waitFor({ state: 'hidden' })
  await page.screenshot({ path: path.join(output, 'file-card.png') })
  fs.unlinkSync(file)
  await reveal.click()
  await frame.getByText(/雪林弓箭-摄影设计v1\.md.* — /).waitFor()
  assert.deepEqual(await app.evaluate(() => global.__botRevealPaths), [file])
  assert.equal(await reveal.isEnabled(), true)
  assert.equal(await app.evaluate(() => global.__botGenerationRequests), 0)
  assert.deepEqual(errors, [])
  await page.screenshot({ path: path.join(output, 'missing-file-error.png') })
  console.log('PASS existing preview and visible missing-file notification; no user-data changes or model calls')
  console.log('EVIDENCE', output)
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 10000 }).catch(() => {})
  throw error
} finally { await app.close() }
