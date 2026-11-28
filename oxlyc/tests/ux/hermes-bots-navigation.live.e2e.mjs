import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// Use real profile backends with an isolated project/home. No model prompts.
const output = path.resolve(`.tmp/bot-navigation-${Date.now()}`)
const settings = path.join(output, 'settings')
const home = path.join(output, 'hermes-home')
for (const profile of ['default', 'oxlyc', 'film-director', 'gaffer', 'cinematographer']) {
  const relative = profile === 'default' ? '' : `profiles/${profile}`
  fs.mkdirSync(path.join(home, relative), { recursive: true })
  for (const name of ['config.yaml', '.env']) {
    const source = path.resolve('../.runtime/hermes-home', relative, name)
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(home, relative, name))
  }
}
const app = await _electron.launch({
  executablePath: path.resolve('node_modules/electron/dist/electron.exe'), args: ['.'], cwd: process.cwd(), timeout: 90000,
  env: { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings,
    OXLYC_PROJECTS_DIR: path.join(output, 'projects'), OXLYC_HERMES_PROFILE: 'oxlyc', HERMES_PROFILE: 'oxlyc',
    HERMES_HOME: home, HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks'),
    OXLYC_HERMES_PYTHON: path.resolve('../.runtime/hermes-venv/Scripts/python.exe'), OXLYC_HERMES_SOURCE_DIR: path.resolve('../Hermes') }
})
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') console.error('RENDERER', message.text().slice(0, 500)) })
  await page.waitForLoadState('domcontentloaded')
  const project = await app.evaluate(({ app }, rootPath) => {
    const require = process.mainModule.require.bind(process.mainModule)
    return require(require('node:path').join(app.getAppPath(), 'dist-electron/projects/repository.js'))
      .createProject({ name: 'BOT 导航验收', rootPath })
  }, path.join(output, 'project'))
  const url = new URL(page.url())
  url.searchParams.set('step', 'create')
  url.hash = `/studio?projectId=${encodeURIComponent(project.id)}`
  await page.goto(url.toString())
  const button = page.getByRole('button', { name: 'BOT 模式', exact: true })
  await button.waitFor()
  const layout = await button.evaluate(button => {
    const box = button.getBoundingClientRect()
    const text = button.querySelector('span').getBoundingClientRect()
    return { text: button.querySelector('span').textContent, contained: text.left >= box.left && text.right <= box.right && text.top >= box.top && text.bottom <= box.bottom,
      dots: button.querySelectorAll('svg circle').length }
  })
  assert(layout.contained, 'BOT label stays inside its button')
  assert(layout.text.includes('\n'), 'BOT label uses two lines')
  assert(layout.dots > 20, 'robot uses the denser dot pattern')
  const started = Date.now()
  await button.click()
  console.log('BOT_OPEN', output)
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  const chat = frame.locator('[data-oxlyc-native-chat]')
  await chat.getByText('导演', { exact: true }).waitFor({ timeout: 90000 })
  await frame.locator('[data-oxlyc-chat-loading]').waitFor({ state: 'hidden', timeout: 90000 })
  const initialMs = Date.now() - started
  console.log('INITIAL_CHAT_MS', initialMs)
  const timings = []
  for (const title of ['摄影指导', '表演指导', '导演', '摄影指导', '表演指导', '导演']) {
    const started = Date.now()
    await frame.getByText(title, { exact: true }).first().click()
    await chat.getByText(title, { exact: true }).waitFor({ timeout: 90000 })
    const visibleMs = Date.now() - started
    await frame.locator('[data-oxlyc-chat-loading]').waitFor({ state: 'hidden', timeout: 90000 })
    timings.push({ title, visibleMs, settledMs: Date.now() - started })
  }
  // An iframe remount restores the project's last bot and opens without clicks.
  await frame.getByText('摄影指导', { exact: true }).first().click()
  await chat.getByText('摄影指导', { exact: true }).waitFor()
  await frame.locator('[data-oxlyc-chat-loading]').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '重新连接', exact: true }).click()
  await chat.getByText('摄影指导', { exact: true }).waitFor({ timeout: 90000 })
  await frame.locator('[data-oxlyc-chat-loading]').waitFor({ state: 'hidden', timeout: 90000 })
  await page.screenshot({ path: path.join(output, 'bot-navigation.png'), timeout: 15000 })
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ initialMs, timings, layout, errors }, null, 2))
  console.log(JSON.stringify({ initialMs, timings, layout, output }))
  console.log('PASS real Electron launch, BOT label containment, automatic chat, cold/warm switching and reconnect restoration')
} catch (error) {
  const page = app.windows()[0]
  console.error('BOT_BODY', await page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]').locator('body').innerText({ timeout: 1000 }).catch(() => page.locator('body').innerText()))
  await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 15000 }).catch(() => undefined)
  throw error
} finally {
  await app.close()
}
