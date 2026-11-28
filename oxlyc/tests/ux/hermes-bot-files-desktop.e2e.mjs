import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const output = path.resolve(`.tmp/bot-files-desktop-${Date.now()}`)
const settings = path.join(output, 'electron-data')
const hermesHome = path.join(output, 'hermes-home')
fs.mkdirSync(output, { recursive: true })
for (const profile of ['default', 'oxlyc', 'film-director', 'gaffer', 'cinematographer']) {
  const relative = profile === 'default' ? '' : `profiles/${profile}`
  const target = path.join(hermesHome, relative)
  fs.mkdirSync(target, { recursive: true })
  for (const name of ['config.yaml', '.env']) {
    const source = path.resolve('../.runtime/hermes-home', relative, name)
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, name))
  }
}
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const app = await _electron.launch({ executablePath: path.resolve('node_modules/electron/dist/electron.exe'),
  args: ['.'], cwd: process.cwd(), timeout: 90000, env: { ...process.env,
    OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings,
    OXLYC_PROJECTS_DIR: path.join(output, 'native-projects'),
    OXLYC_HERMES_PROFILE: 'oxlyc', HERMES_PROFILE: 'oxlyc', HERMES_HOME: hermesHome,
    HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks'),
    OXLYC_HERMES_PYTHON: path.resolve('../.runtime/hermes-venv/Scripts/python.exe'),
    OXLYC_HERMES_SOURCE_DIR: path.resolve('../Hermes'),
  } })
let page
try {
  page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  const project = await app.evaluate(({ app }, root) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const repository = require(require('node:path').join(app.getAppPath(), 'dist-electron/projects/repository.js'))
    return repository.createProject({ name: 'BOT 文件按钮验收', rootPath: root })
  }, path.join(output, 'project'))
  const file = path.join(output, 'project', 'delivery', '深眸-四单元提示词.md')
  const saved = path.join(output, '下载副本.md')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '# 深眸文件预览验收\n\n不要出现音乐，不要配乐。\n\n| 镜头 | 描述 |\n| --- | --- |\n| 1 | 固定手持呼吸晃动 |\n', 'utf8')
  const before = hash(file)
  const members = ['film-director', 'gaffer', 'cinematographer'].map((name, i) => ({ name, title: ['导演', '表演指导', '摄影指导'][i] }))
  const store = { 'group-chats': { '虚拟剧组': {
    log: [{ id: 'file-test', thread: 'file-test', from: { kind: 'member', name: 'film-director' }, at: Date.now(), text: `成品在这里：\n\n[成品文件](${pathToFileURL(file).href})` }],
    watermarks: {}, sessions: {}, sessionOwners: {}, stranded: {}, holds: {}, members,
    roomId: crypto.randomUUID(), epoch: 0, running: false, syncRevision: 0,
  } } }
  fs.writeFileSync(path.join(output, 'project', '.oxlyc', 'hermes-bots.json'), JSON.stringify(store), 'utf8')
  await app.evaluate(({ dialog }, destination) => {
    global.__botFileSaveDialogs = []
    dialog.showSaveDialog = async (...args) => {
      global.__botFileSaveDialogs.push(args.at(-1))
      return { canceled: false, filePath: destination }
    }
  }, saved)
  const url = new URL(page.url())
  url.searchParams.set('step', 'create')
  url.hash = `/studio?projectId=${encodeURIComponent(project.id)}`
  await page.goto(url.href)
  await page.getByRole('button', { name: 'BOT 模式', exact: true }).waitFor({ timeout: 30000 })
  if (!await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count()) await page.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  await frame.getByText('虚拟剧组', { exact: true }).first().waitFor({ timeout: 120000 })
  await frame.getByText('虚拟剧组', { exact: true }).first().click()
  await frame.getByRole('button', { name: '打开预览', exact: true }).waitFor({ timeout: 30000 })
  await frame.getByRole('button', { name: '下载', exact: true }).first().click()
  await frame.getByRole('button', { name: '下载', exact: true }).first().waitFor({ state: 'visible' })
  await page.waitForFunction(() => true)
  await app.evaluate(async (_electron, file) => {
    const fs = process.mainModule.require('node:fs')
    const start = Date.now()
    while (!fs.existsSync(file)) {
      if (Date.now() - start > 10000) throw new Error('Native BOT download did not create its destination')
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }, saved)
  assert.equal(hash(saved), before)
  assert.equal(hash(file), before)
  assert.equal((await app.evaluate(() => global.__botFileSaveDialogs)).length, 1)
  console.log('PASS real file-card click, native save-dialog request and full-byte disk copy')
  await frame.getByRole('button', { name: '打开预览', exact: true }).click()
  const preview = frame.locator('[data-oxlyc-file-preview]')
  await preview.getByRole('heading', { name: '深眸文件预览验收' }).waitFor({ timeout: 10000 })
  await preview.getByText('不要出现音乐，不要配乐。', { exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'desktop-file-preview.png') })
  await preview.getByRole('button', { name: '源码', exact: true }).click()
  await preview.getByText('# 深眸文件预览验收', { exact: true }).waitFor()
  await preview.getByRole('button', { name: '关闭预览面板', exact: true }).click()
  await preview.waitFor({ state: 'hidden' })
  fs.appendFileSync(file, '\n重新打开后的新内容。\n')
  await frame.getByRole('button', { name: '打开预览', exact: true }).click()
  await preview.getByText('重新打开后的新内容。', { exact: true }).waitFor()
  console.log('PASS visible Markdown preview, source switch, close and fresh reopen')
  await page.setViewportSize({ width: 650, height: 900 })
  assert(await preview.isVisible())
  assert(await frame.locator('body').evaluate(body => body.scrollWidth <= window.innerWidth))
  await preview.getByRole('button', { name: '关闭预览面板', exact: true }).click()
  fs.unlinkSync(file)
  await frame.getByRole('button', { name: '打开预览', exact: true }).click()
  await preview.getByRole('alert').waitFor()
  assert((await preview.innerText()).includes('ENOENT'))
  assert.deepEqual(errors, [])
  console.log('PASS narrow layout and visible missing-file error; no model generation')
  console.log('EVIDENCE', output)
} catch (error) {
  if (page) {
    console.error((await page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]').locator('body').innerText({ timeout: 1500 }).catch(() => page.locator('body').innerText())).slice(-5000))
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  }
  throw error
} finally { await app.close() }
