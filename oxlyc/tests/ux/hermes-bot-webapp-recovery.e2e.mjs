import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { _electron } from 'playwright'
import { botComposer, botModelCatalog, botWebappView, enterBotProject, liveBotLaunchOptions, waitForBotWebapp } from './helpers/hermesBotWebapp.mjs'

// A disposable project, a loopback-only model catalog and no message submissions.
const output = fs.mkdtempSync(path.resolve('.tmp/bot-recovery-'))
const catalog = await botModelCatalog()
const launch = liveBotLaunchOptions(output, { modelUrl: catalog.url })
const wrapper = path.join(output, 'hidden.cjs')
fs.writeFileSync(wrapper, `
  const { app, BrowserWindow } = require('electron')
  app.setAppPath(process.cwd())
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  BrowserWindow.prototype.show = function () {}
  app.on('browser-window-created', (_, win) => win.hide())
  require(require('node:path').resolve('dist-electron/main.js'))
`)
launch.args[0] = wrapper
let app
try {
  app = await _electron.launch(launch)
  const studio = await app.firstWindow()
  await studio.waitForLoadState('domcontentloaded')
  const projectId = await app.evaluate(({ app }, rootPath) => {
    const req = process.mainModule.require.bind(process.mainModule)
    return req(req('node:path').join(app.getAppPath(), 'dist-electron/projects/repository.js'))
      .createProject({ name: 'BOT recovery', rootPath }).id
  }, path.join(output, 'project'))
  const button = await enterBotProject(studio, projectId)
  await button.click()
  const web = await waitForBotWebapp(app, studio, projectId)
  const editor = await botComposer(web)
  // Feed the same already-saved fixture model to the real provider dialog
  // twice. The second opening used to leave an invisible modal over the app.
  // Locate the exported native store by shape, not a minified export name.
  const dist = path.join(launch.env.OXLYC_HERMES_DESKTOP_DIST, 'webapp')
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'renderer-manifest.json'), 'utf8'))
  const chunk = Object.values(manifest).find(({ file }) => file.endsWith('.js') &&
    fs.readFileSync(path.join(dist, file), 'utf8').includes('firstRunSkipped:'))
  assert.ok(chunk, 'Hermes 1.0 onboarding store chunk')
  for (let i = 0; i < 2; i++) {
    await web.evaluate(async file => {
      const mod = await import('/' + file)
      const store = Object.values(mod).find(v => v?.value?.flow && 'firstRunSkipped' in v.value && typeof v.set === 'function')
      if (!store || window.hermesDesktop.gatewayService) throw Error('Unexpected Webapp fixture')
      store.set({ ...store.get(), configured: true, manual: true, requested: true, flow: {
        status: 'confirming_model', savedModel: true, saving: false, currentModel: 'fixture', label: 'Fixture', providerSlug: 'custom',
      } })
    }, chunk.file)
    const dialog = web.locator('[data-slot="dialog-content"].onboarding-v2')
    await dialog.waitFor({ timeout: 8000 })
    await web.waitForFunction(() => {
      const el = document.querySelector('[data-slot="dialog-content"].onboarding-v2')
      return el && getComputedStyle(el).opacity === '1' && getComputedStyle(el).pointerEvents !== 'none'
    }, null, { timeout: 4000 })
    await dialog.locator('button').filter({ hasText: /\[.*\]/ }).click({ timeout: 4000 })
    await dialog.waitFor({ state: 'detached', timeout: 5000 })
    await editor.click({ trial: true })
  }
  console.log('PASS two consecutive native provider confirmations and actionable chat after each')
  const { id } = await botWebappView(app)
  const draft = 'draft kept across a stalled view'
  await editor.fill(draft)
  const emit = name => app.evaluate(({ webContents }, [id, name]) => webContents.fromId(id).emit(name), [id, name])
  const reconnect = studio.getByRole('button', { name: /重新连接 BOT|Reconnect BOT/ })
  await emit('unresponsive')
  await reconnect.waitFor({ timeout: 12000 })
  assert.equal((await botWebappView(app)).visible, false)
  await emit('responsive')
  await reconnect.waitFor({ state: 'hidden' })
  const same = await waitForBotWebapp(app, studio, projectId)
  assert.equal((await botWebappView(app)).id, id)
  assert.equal(await (await botComposer(same)).innerText(), draft)
  console.log('PASS restored the same guest, draft and input after an Electron stall')

  // Exercise Hermes' own Webapp window opener and the real gateway handshake,
  // including the browser's native input event, without minting tickets here.
  await web.evaluate(() => {
    const button = document.createElement('button')
    button.id = 'open-fixture'
    button.style.cssText = 'position:fixed;left:5px;top:5px;z-index:999999;width:100px;height:40px'
    button.onclick = () => { window.openingFixture = window.hermesDesktop.openWindow() }
    document.body.append(button)
  })
  const openFixture = async () => {
    await web.bringToFront()
    const [popup] = await Promise.all([
      app.context().waitForEvent('page', { timeout: 12000 }),
      web.locator('#open-fixture').click({ timeout: 7000 }),
    ])
    return popup
  }
  const child = await openFixture()
  const ok = await web.evaluate(() => window.openingFixture.then(r => r.ok))
  assert.equal(ok, true)
  await child.waitForFunction(() => location.pathname === '/' && !!window.hermesDesktop && !!document.querySelector('#root')?.innerText)
  assert.equal(new URL(child.url()).origin, new URL(web.url()).origin)
  assert.equal(await child.evaluate(() => typeof window.oxlycDesktop), 'undefined')
  console.log('PASS authenticated Hermes pop-out in the same project without a DOPI bridge')
  await web.evaluate(async () => {
    const url = await window.hermesDesktop.saveImageBuffer(new TextEncoder().encode('<p>Preview</p>'), '.html')
    document.querySelector('#open-fixture').onclick = () => window.hermesDesktop.openPreviewInBrowser(url)
  })
  // A blob preview is a native BrowserWindow. It may not be surfaced as a
  // separate Playwright Page on Windows, so check the window directly.
  await web.bringToFront()
  await web.locator('#open-fixture').click()
  const previewId = await app.evaluate(async ({ BrowserWindow }) => {
    for (let i = 0; i < 100; i++) {
      const preview = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('blob:'))
      if (preview && !preview.webContents.isLoading()) {
        const isolated = await preview.webContents.executeJavaScript(
          `!window.oxlycDesktop && !window.hermesDesktop && !!document.querySelector('iframe[sandbox="allow-scripts"]')`)
        if (isolated) return preview.id
      }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw Error('Missing isolated preview. Window protocols: ' +
      BrowserWindow.getAllWindows().map(w => w.webContents.getURL().split(':')[0]).join(','))
  })
  console.log('PASS isolated native HTML preview')
  await emit('unresponsive')
  await reconnect.click({ timeout: 12000 })
  if (!web.isClosed()) await web.waitForEvent('close', { timeout: 10000 })
  const fresh = await waitForBotWebapp(app, studio, projectId)
  assert.notEqual((await botWebappView(app)).id, id)
  assert.equal(child.isClosed(), true)
  assert.equal(await app.evaluate(({ BrowserWindow }, id) => !!BrowserWindow.fromId(id), previewId), false)
  await botComposer(fresh)
  console.log('PASS explicit reconnect with a new guest and no leftover windows')
} finally {
  await app?.close()
  catalog.close()
}
