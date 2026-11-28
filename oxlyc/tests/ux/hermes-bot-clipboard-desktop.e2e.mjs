import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

// Actual production iframe, code-copy control and OS clipboard. Only the chat
// transport is a fixture; no generation or writes to the user's projects.
const require = createRequire(import.meta.url)
const broken = process.env.OXLYC_EXPECT_BROKEN_CLIPBOARD === '1'
const output = path.resolve(`.artifacts/bot-clipboard-${broken ? 'before' : 'after'}-${Date.now()}`)
const settings = path.join(output, 'settings')
fs.mkdirSync(output, { recursive: true })
const prompt = 'A cinematic medium close-up of an East Asian woman through rainy glass. ' + 'Amber light, emerald bokeh, film grain. '.repeat(80) + '\n中文尾部：完整提示词，不截断。\n--ar 3:4 --raw --s 120'
const markdown = '### Midjourney 提示词\n\n```text\n' + prompt + '\n```\n\n中文说明：代码之外的文字。'
const expectedCode = prompt + '\n'
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings,
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), HERMES_HOME: path.join(output, 'hermes-home'),
  HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks') }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], cwd: process.cwd(), env, timeout: 90000 })
let page
const evidence = { checks: [], modelCalls: 0, productionIframe: true, nativeClipboard: true }
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  await page.waitForLoadState('domcontentloaded')
  const errors = []
  const consoleErrors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  const project = await app.evaluate(({ app, ipcMain, clipboard, dialog }, { output, markdown }) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const repository = require(require('node:path').join(app.getAppPath(), 'dist-electron/projects/repository.js'))
    const project = repository.createProject({ name: 'BOT 剪贴板验收', rootPath: require('node:path').join(output, 'project') })
    global.__clipboardBackup = clipboard.availableFormats().map(format => [format, clipboard.readBuffer(format)])
    global.__clipboardSignature = () => {
      const hash = require('node:crypto').createHash('sha256')
      for (const format of clipboard.availableFormats().sort()) hash.update(format).update(clipboard.readBuffer(format))
      return hash.digest('hex')
    }
    clipboard.writeText('OXLYC clipboard audit sentinel')
    global.__clipboardLast = global.__clipboardSignature()
    const profile = 'production-designer'
    const snapshot = { session_id: 'clipboard-runtime', stored_session_id: 'clipboard-stored',
      messages: [{ role: 'user', row_id: 1, text: '写一段提示词' }, { role: 'assistant', row_id: 2, text: markdown }],
      inflight: null, info: { cwd: project.rootPath, model: 'fixture', provider: 'fixture' } }
    const storage = { 'selected-roster-bot-v1': `local::${profile}`, 'group-chats': {} }
    const original = ipcMain._invokeHandlers.get('oxlyc:bots:desktop')
    global.__clipboardRequests = []
    global.__botClipboardRpc = []
    global.__clipboardFailure = false
    global.__clipboardSnapshot = snapshot
    global.__folderPickCanceled = false
    global.__folderPickerOptions = []
    dialog.showOpenDialog = async (...args) => {
      global.__folderPickerOptions.push(args.at(-1))
      return { canceled: global.__folderPickCanceled, filePaths: [require('node:path').join(output, '参考 目录')] }
    }
    ipcMain.removeHandler('oxlyc:bots:desktop')
    ipcMain.handle('oxlyc:bots:desktop', async (event, request) => {
      if (request.kind === 'file') return original(event, request)
      if (request.kind === 'clipboard') {
        global.__clipboardRequests.push({ action: request.action, length: request.text?.length })
        if (global.__clipboardFailure) throw new Error('隔离测试：剪贴板暂时不可用')
        const result = await original(event, request)
        if (request.action === 'write-text') global.__clipboardLast = global.__clipboardSignature()
        return result
      }
      if (request.kind === 'prepare') return { profile, projectRoot: project.rootPath, projectId: project.id, storage, resetAt: 0 }
      if (request.kind === 'storage') { storage[request.key] = request.value; return { ok: true } }
      if (request.kind === 'catalog-models') return { providers: [] }
      if (request.kind === 'rpc') {
        global.__botClipboardRpc.push({ method: request.method, params: request.params })
        if (request.method === 'prompt.submit') throw new Error('Model calls forbidden')
        if (request.method === 'profiles.list') return { profiles: [{ name: profile, title: '美术', display_name: '美术', ui_meta: { 'hermes-bots': { title: '美术' } }, sessions: [] }], bot_mode_protocol: true }
        if (request.method === 'session.list') return { sessions: [{ id: snapshot.stored_session_id, title: 'Bot Chat', profile }] }
        if (['session.resume', 'session.create'].includes(request.method)) return snapshot
        if (request.method === 'profiles.sessions') return { sessions: [] }
        if (request.method === 'commands.catalog') return { commands: [] }
        if (request.method === 'session.control.read') return { control: { goal: null, loop: null, heartbeat: null, revision: 'clipboard-0', updated_at: 0 } }
        if (request.method === 'image.attach_bytes') return { attached: true, path: 'C:/isolated/clipboard.png', ref_text: '@image:C:/isolated/clipboard.png' }
      }
      return {}
    })
    return project
  }, { output, markdown })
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
  const copy = chat.getByRole('button', { name: '复制代码', exact: true })
  await copy.waitFor()
  await copy.click()
  await page.waitForTimeout(400)
  const value = await app.evaluate(({ clipboard }) => clipboard.readText())
  evidence.exactCodeCopied = value === expectedCode
  evidence.clipboardRequests = await app.evaluate(() => global.__clipboardRequests)
  if (broken) {
    assert.equal(value, 'OXLYC clipboard audit sentinel')
    evidence.checks.push('reproduced: real code-copy click leaves OS clipboard unchanged')
    evidence.consoleErrors = consoleErrors
  } else {
    assert.equal(value, expectedCode)
    evidence.checks.push('code-copy includes the entire horizontally overflowing prompt, Unicode, line breaks and final parameters')
    await chat.getByRole('button', { name: '复制代码', exact: true }).waitFor()
    await app.evaluate(() => { global.__clipboardFailure = true })
    await copy.click()
    await chat.getByRole('button', { name: /复制失败/ }).waitFor()
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), expectedCode)
    evidence.checks.push('IPC failure shows copy failure and keeps the previous clipboard contents')
    await app.evaluate(() => { global.__clipboardFailure = false })
    await chat.getByRole('button', { name: '复制代码', exact: true }).waitFor()
    await copy.click()
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), expectedCode)
    evidence.checks.push('retry succeeds after a clipboard failure')
    const editor = chat.locator('[contenteditable="true"]').first()
    await editor.fill('未发送的草稿')
    await page.getByRole('button', { name: /刷新 BOT 页面/ }).click()
    await copy.waitFor()
    assert.equal(await editor.innerText(), '未发送的草稿')
    await copy.click()
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), expectedCode)
    evidence.checks.push('BOT refresh preserves draft and the code-copy connection')
    await chat.getByRole('button', { name: '复制', exact: true }).click()
    await page.waitForTimeout(150)
    const full = await app.evaluate(({ clipboard }) => clipboard.readText())
    assert(full.includes(prompt) && full.includes('中文说明：代码之外的文字。'))
    evidence.checks.push('full-response copy uses the same native bridge and includes prose outside the code block')
    // The attachment menu's paste action is a separate API from text copying.
    const tools = chat.getByRole('button', { name: 'Add context', exact: true })
    await tools.click()
    await frame.getByRole('menuitem', { name: '粘贴图片', exact: true }).click()
    await frame.getByText(/剪贴板中没有图片/).waitFor()
    await app.evaluate(({ clipboard, nativeImage }) => {
      const image = nativeImage.createFromBuffer(Buffer.from([255, 0, 0, 255]), { width: 1, height: 1 })
      if (image.isEmpty()) throw new Error('Image fixture is empty')
      clipboard.writeImage(image)
      global.__clipboardLast = global.__clipboardSignature()
    })
    await tools.click()
    await frame.getByRole('menuitem', { name: '粘贴图片', exact: true }).click()
    await chat.getByText('clipboard.png', { exact: true }).waitFor()
    const imageCalls = await app.evaluate(() => global.__botClipboardRpc.filter(call => call.method === 'image.attach_bytes'))
    assert.equal(imageCalls.length, 1)
    assert.equal(imageCalls[0].params.session_id, 'clipboard-runtime')
    assert.equal(imageCalls[0].params.filename, 'clipboard.png')
    assert(imageCalls[0].params.content_base64.length > 10)
    evidence.checks.push('paste-image menu reports an empty clipboard and uploads a real native PNG to the owning session')
    await tools.click()
    await frame.getByRole('menuitem', { name: '文件夹…', exact: true }).click()
    await chat.getByText('参考 目录', { exact: true }).waitFor()
    assert.deepEqual(await app.evaluate(() => global.__folderPickerOptions.at(-1).properties), ['openDirectory', 'multiSelections'])
    await app.evaluate(() => { global.__folderPickCanceled = true })
    await tools.click()
    await frame.getByRole('menuitem', { name: '文件夹…', exact: true }).click()
    await page.waitForTimeout(150)
    assert.equal(await chat.getByText('参考 目录', { exact: true }).count(), 1)
    assert.equal(await editor.innerText(), '未发送的草稿')
    evidence.checks.push('folder menu uses the native directory picker, stages a folder reference and preserves the draft on cancel')
    assert.deepEqual(errors, [])
  }
  await page.screenshot({ path: path.join(output, 'clipboard.png') })
  evidence.pageErrors = errors
  evidence.clipboardRequests = await app.evaluate(() => global.__clipboardRequests)
  evidence.modelCalls = await app.evaluate(() => global.__botClipboardRpc.filter(call => call.method === 'prompt.submit').length)
  assert.equal(evidence.modelCalls, 0)
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify({ ...evidence, output }, null, 2))
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await app.evaluate(({ clipboard }) => {
    // Do not overwrite a clipboard change the user made while the test ran.
    if (!Array.isArray(global.__clipboardBackup) || typeof global.__clipboardSignature !== 'function') return
    if (global.__clipboardSignature?.() !== global.__clipboardLast) return
    clipboard.clear()
    for (const [format, buffer] of global.__clipboardBackup || []) clipboard.writeBuffer(format, buffer)
  }).catch(() => {})
  await app.close()
}
