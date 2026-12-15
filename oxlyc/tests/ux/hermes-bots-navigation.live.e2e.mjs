import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { botComposer, botModelCatalog, botWebappView, enterBotProject, liveBotLaunchOptions, waitForBotWebapp } from './helpers/hermesBotWebapp.mjs'

// Use real profile backends with an isolated project/home. No model prompts.
const existingFixture = process.env.OXLYC_BOT_TEST_REOPEN_FIXTURE
const output = path.resolve(existingFixture || `.tmp/bot-navigation-${Date.now()}`)
const preference = process.env.OXLYC_BOT_TEST_LOCALE || 'system'
assert.ok(['system', 'zh-CN'].includes(preference))
const priorModelUrl = existingFixture && fs.readFileSync(path.join(output, 'hermes-home/config.yaml'), 'utf8').match(/^\s*base_url: (http:\/\/127\.0\.0\.1:\d+\/v1)$/m)?.[1]
if (existingFixture) assert.ok(priorModelUrl, 'An isolated local model fixture is required to reopen a project')
const catalog = await botModelCatalog(priorModelUrl ? Number(new URL(priorModelUrl).port) : 0)
const launch = liveBotLaunchOptions(output, { modelUrl: catalog.url, reuseHome: Boolean(existingFixture) })
if (preference === 'system') launch.env.OXLYC_TEST_SYSTEM_LOCALE = '1'
async function clickBot(button) {
  await button.evaluate(el => el.addEventListener('click', () => { window.__botEntryClick = Date.now() }, { once: true, capture: true }))
  await button.click()
  return button.evaluate(() => window.__botEntryClick)
}

async function sizeStudio(app) {
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]
    if (window.isMaximized()) window.unmaximize()
    window.setContentSize(1360, 850)
  })
}

async function testReopenedProject(projectId, previousPid) {
  const reopenStart = Date.now()
  const app = await _electron.launch(launch)
  try {
    if (previousPid) assert.notEqual(app.process().pid, previousPid)
    const studio = await app.firstWindow()
    await studio.waitForLoadState('domcontentloaded')
    const returnButton = await enterBotProject(studio, projectId)
    await studio.locator('.generation-canvas-v2').first().waitFor()
    // The workbench restores its previous window state as it opens a project.
    await sizeStudio(app)
    await studio.waitForFunction(() => Math.abs(innerWidth - 1360) <= 1 && Math.abs(innerHeight - 850) <= 1)
    const canvasAt = Date.now()
    const hiddenWeb = await waitForBotWebapp(app, studio, projectId, { visible: false })
    await studio.locator('[data-hermes-bot-webapp] [role="status"]').waitFor({ state: 'detached', timeout: 60000 })
    assert.notEqual(await returnButton.getAttribute('aria-pressed'), 'true')
    const hiddenChild = await botWebappView(app)
    assert.equal(hiddenChild.visible, false)
    await hiddenWeb.waitForFunction(() => {
      const editor = document.querySelector('[data-slot="portal-composer-body"] [contenteditable="true"][aria-label*="Hermes"]')
      const rect = editor?.getBoundingClientRect()
      return !!rect && rect.width > 0 && rect.height > 0
    }, null, { polling: 200, timeout: 60000 })
    const backgroundReady = Date.now()
    console.log('BOT_PREPARED_ON_CANVAS', JSON.stringify({ hiddenChild, backgroundPrepareMs: backgroundReady - canvasAt }))
    const returnClick = await clickBot(returnButton)
    const returned = await waitForBotWebapp(app, studio, projectId)
    const visibleMs = Date.now() - returnClick
    const visibleChild = await botWebappView(app)
    const host = await studio.locator('[data-hermes-bot-webapp]').boundingBox()
    assert.equal(visibleChild.id, hiddenChild.id)
    assert.deepEqual(visibleChild.bounds, Object.fromEntries(Object.entries(host).map(([key, value]) => [key, Math.round(value)])))
    const actions = []
    const input = await botComposer(returned, name => actions.push({ name, ms: Date.now() - returnClick }))
    const inputMs = Date.now() - returnClick
    await input.fill('Returning BOT draft')
    const relaunch = { processToCanvasMs: canvasAt - reopenStart, backgroundPrepareMs: backgroundReady - canvasAt,
      wasHidden: !hiddenChild.visible, reusedGuestId: (await botWebappView(app)).id === hiddenChild.id,
      hiddenBounds: hiddenChild.bounds, visibleBounds: visibleChild.bounds,
      clickToVisibleMs: visibleMs, clickToInputMs: inputMs, composerLabel: await input.getAttribute('aria-label'), actions }
    fs.writeFileSync(path.join(output, 'relaunch.json'), JSON.stringify(relaunch, null, 2))
    console.log('RELAUNCH', JSON.stringify(relaunch))
  } catch (error) {
    console.error('Reopened BOT native view', await botWebappView(app))
    throw error
  } finally {
    await app.close()
  }
}

try {
  if (existingFixture) {
    const project = JSON.parse(fs.readFileSync(path.join(output, 'project/.oxlyc/project.json'), 'utf8'))
    await testReopenedProject(project.id)
  } else {
    const { projectId, previousPid, locale, firstOfficial } = await testNewProject()
    if (process.env.OXLYC_BOT_TEST_RELAUNCH === '1') await testReopenedProject(projectId, previousPid)
    if (process.env.OXLYC_BOT_ASSERT_LOCALE === '1') {
      const language = locale.system.toLowerCase().startsWith('zh') ? 'zh' : 'en'
      assert.equal(firstOfficial.documentLanguage.split('-')[0], language, 'The first official page follows the system language')
      assert.equal(locale.official.split('-')[0], language)
      assert.equal(locale.composerLabel, language === 'zh' ? '给 Hermes 发消息' : 'Message Hermes')
      if (preference === 'system') assert.equal(language, locale.dopi.toLowerCase().startsWith('zh') ? 'zh' : 'en')
    }
    console.log('PASS native official BOT navigation, cold open, warm switching and retained draft')
  }
} finally {
  catalog.close()
}

async function testNewProject() {
  const app = await _electron.launch(launch)
  try {
    const page = await app.firstWindow()
    // A cold native view must get its initial layout after the studio is resized.
    await sizeStudio(app)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') console.error('RENDERER', message.text().slice(0, 500)) })
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(locale => {
      if (locale === 'system') localStorage.removeItem('oxlyc:locale:v1')
      else localStorage.setItem('oxlyc:locale:v1', locale)
    }, preference)
    const project = await app.evaluate(({ app }, rootPath) => {
      const require = process.mainModule.require.bind(process.mainModule)
      return require(require('node:path').join(app.getAppPath(), 'dist-electron/projects/repository.js'))
        .createProject({ name: 'BOT 导航验收', rootPath })
    }, path.join(output, 'project'))
    const button = await enterBotProject(page, project.id)
    await button.waitFor()
    const layout = await button.evaluate(button => {
      const box = button.getBoundingClientRect()
      const text = button.querySelector('span').getBoundingClientRect()
      return { text: button.querySelector('span').textContent, contained: text.left >= box.left && text.right <= box.right && text.top >= box.top && text.bottom <= box.bottom,
        dots: button.querySelectorAll('svg circle').length }
    })
    assert(layout.contained, 'BOT label stays inside its button')
    assert(layout.text.includes('\n'), 'BOT label uses two lines')
    assert(layout.dots > 0, 'BOT navigation renders its dot-matrix icon')
    const markers = {}
    const mark = name => { markers[name] ??= Date.now() }
    const directActions = []
    if (process.env.OXLYC_BOT_TRACE_STARTUP === '1') {
      await app.evaluate(({ app }) => {
        const req = process.mainModule.require.bind(process.mainModule)
        const ChildProcess = req('node:child_process').ChildProcess
        const spawn = ChildProcess.prototype.spawn
        globalThis.botStartupProcesses = []
        globalThis.botStartupNavigations = []
        app.on('web-contents-created', (_event, contents) => {
          const record = (event, raw, code) => {
            const url = URL.parse(raw)
            if (url?.hostname === '127.0.0.1') globalThis.botStartupNavigations.push({ at: Date.now(), event, path: url.pathname, code })
          }
          contents.on('did-start-navigation', (_event, url, _sameDocument, mainFrame) => { if (mainFrame) record('start', url) })
          contents.on('did-navigate', (_event, url, status) => record('commit', url, status))
          contents.on('did-fail-load', (_event, error, _reason, url, mainFrame) => { if (mainFrame) record('failure', url, error) })
        })
        ChildProcess.prototype.spawn = function (options) {
          const args = options.args || []
          const file = req('node:path').basename(options.file || '').toLowerCase()
          const code = args.includes('-c') ? args[args.indexOf('-c') + 1] || '' : ''
          const category = args.includes('webapp') ? (args.includes('--status') ? 'webapp-status' : 'webapp-login')
            : args.includes('gateway') ? 'gateway'
            : code.includes('webapp-launch') ? 'webapp-ticket'
            : code.includes('discover_gateway_endpoint') ? 'desktop-socket-ticket'
            : code.includes('getproxies') ? 'proxy-settings'
            : code.includes('_ensure_mcp_sdk') ? 'mcp-sdk'
            : args.some(arg => String(arg).endsWith('prepare_home.py')) ? 'project-home'
            : /python/.test(file) ? 'python' : 'other'
          const scoped = options.envPairs?.find(pair => pair.startsWith('HERMES_HOME=')) || ''
          const home = scoped.includes('hermes-bots-native') ? 'project' : scoped ? 'global' : null
          const event = { category, home, start: Date.now() }
          globalThis.botStartupProcesses.push(event)
          this.once('exit', () => { event.end = Date.now() })
          return spawn.call(this, options)
        }
      })
    }
    const cmdStarted = Date.now()
    const started = await clickBot(button)
    assert.ok(Number.isFinite(started))
    mark('click-command-finished')
    console.log('BOT_OPEN', output)
    const web = await waitForBotWebapp(app, page, project.id, { onStage: mark })
    const firstOfficial = await web.evaluate(() => ({
      documentLanguage: document.documentElement.lang,
      openingText: document.querySelector('#root').innerText.trim().replace(/\s+/g, ' ').slice(0, 100),
    }))
    const editor = await botComposer(web, name => directActions.push({ name, ms: Date.now() - started }))
    mark('composer-actionable')
    const initialMs = markers['composer-actionable'] - started
    const locale = {
      preference,
      system: await app.evaluate(({ app }) => app.getSystemLocale()),
      dopi: await page.evaluate(() => document.documentElement.lang),
      official: await web.evaluate(() => document.documentElement.lang),
      composerLabel: await editor.getAttribute('aria-label'),
    }
    const firstView = await botWebappView(app)
    const hostBounds = await page.locator('[data-hermes-bot-webapp]').boundingBox()
    const { zoom, size } = await app.evaluate(({ BrowserWindow }) => {
      const owner = BrowserWindow.getAllWindows()[0]
      return { zoom: owner.webContents.getZoomFactor(), size: owner.getContentSize() }
    })
    assert.ok(Math.abs(size[0] - 1360) <= 1 && Math.abs(size[1] - 850) <= 1)
    assert.ok(hostBounds.width > 0 && hostBounds.height > 0)
    for (const key of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(firstView.bounds[key] - hostBounds[key] * zoom) <= 1, 'Cold native view matches workspace ' + key)
    }
    console.log('COLD_BOT_BOUNDS', JSON.stringify({ size, host: hostBounds, native: firstView.bounds }))
    const id = firstView.id
    const draft = locale.system.toLowerCase().startsWith('zh') ? '请整理当前画布的节点。' : 'Organize the nodes on this canvas.'
    await editor.fill(draft)
    const timings = []
    for (let round = 0; round < 2; round++) {
      const start = Date.now()
      await button.click()
      await page.locator('[data-hermes-bot-webapp]').waitFor({ state: 'hidden' })
      const returnClick = await clickBot(button)
      const restored = await waitForBotWebapp(app, page, project.id)
      assert.equal((await botWebappView(app)).id, id)
      assert.equal(await (await botComposer(restored)).innerText(), draft)
      timings.push({ backToChatMs: Date.now() - returnClick, roundTripMs: Date.now() - start })
    }
    await web.screenshot({ path: path.join(output, 'official-webapp.png'), timeout: 15000 })
    await page.screenshot({ path: path.join(output, 'bot-navigation.png'), timeout: 15000 })
    const windowPng = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
      const owner = BrowserWindow.getAllWindows().find(window => window.contentView.children.length)
      if (!owner) return null
      owner.focus()
      const [width, height] = owner.getSize()
      const source = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width, height } }))
        .find(item => item.id === owner.getMediaSourceId())
      return source && !source.thumbnail.isEmpty() ? source.thumbnail.toPNG().toString('base64') : null
    }).catch(() => null)
    if (windowPng) fs.writeFileSync(path.join(output, 'bot-window.png'), Buffer.from(windowPng, 'base64'))
    assert.deepEqual(errors, [])
    const stages = Object.fromEntries(Object.entries(markers).map(([key, value]) => [key, value - started]))
    const metrics = { initialMs, stages, clickActionabilityWaitMs: started - cmdStarted, directActions, timings, locale, firstOfficial, layout, errors }
    if (process.env.OXLYC_BOT_TRACE_STARTUP === '1') {
      metrics.processes = await app.evaluate((_, origin) => globalThis.botStartupProcesses
        .filter(item => item.start >= origin && item.category !== 'other')
        .map(item => ({ category: item.category, home: item.home, startMs: item.start - origin, durationMs: item.end ? item.end - item.start : null })), started)
    }
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(metrics, null, 2))
    console.log(JSON.stringify({ ...metrics, output }))
    if (process.env.OXLYC_BOT_TEST_RELAUNCH === '1') {
      await button.click()
      await page.locator('[data-hermes-bot-webapp]').waitFor({ state: 'hidden' })
    }
    return { projectId: project.id, previousPid: app.process().pid, locale, firstOfficial }
  } catch (error) {
    if (process.env.OXLYC_BOT_TRACE_STARTUP === '1') console.error('Guest navigation', await app.evaluate(() => globalThis.botStartupNavigations))
    const page = app.windows()[0]
    console.error('BOT state', await botWebappView(app), await page.locator('[data-hermes-bot-webapp]').allTextContents())
    await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 15000 }).catch(() => undefined)
    throw error
  } finally {
    await app.close()
  }
}
