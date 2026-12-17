// Production renderer and preload with isolated data. Run from the app root after building.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-interface-scale-'))
const mainEntry = path.join(root, 'dist-electron/main.js')
const errors = []
console.log('Test output', temp)

async function launch(profile, dpi, check) {
  const userData = path.join(temp, profile)
  fs.mkdirSync(userData, { recursive: true })
  const entry = path.join(temp, 'main.cjs')
  fs.writeFileSync(entry, `
    const { app, BrowserWindow } = require('electron')
    app.setAppPath(${JSON.stringify(root)})
    app.commandLine.appendSwitch('force-device-scale-factor', '${dpi}')
    app.commandLine.appendSwitch('disable-background-timer-throttling')
    app.commandLine.appendSwitch('disable-renderer-backgrounding')
    BrowserWindow.prototype.show = function () {}
    BrowserWindow.prototype.maximize = function () { this.setSize(1440, 900) }
    app.on('browser-window-created', (_event, win) => win.hide())
    require(${JSON.stringify(mainEntry)})
  `)
  const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_FIRST_RUN: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_DISABLE_CAPABILITY_CORE: '1',
    OXLYC_PROJECTS_DIR: path.join(userData, 'projects'), HERMES_HOME: path.join(userData, 'hermes'),
    OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
  for (const key of ['VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'ELECTRON_RUN_AS_NODE', 'OXLYC_RENDERER_URL']) delete env[key]
  const app = await electron.launch({ executablePath: require('electron'), args: [entry, '--user-data-dir=' + userData], cwd: root, env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.waitForLoadState('domcontentloaded')
    const state = () => page.evaluate(() => window.oxlycDesktop.settings.interfaceScale.get())
    const zoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor())
    const waitScale = async percent => {
      await page.waitForFunction(async ({ value, dpi }) => {
        const current = await window.oxlycDesktop.settings.interfaceScale.get()
        const expectedDpr = dpi * value / current.systemPercent
        return current.appliedPercent === value && Math.abs(devicePixelRatio - expectedDpr) < .01
      }, { value: percent, dpi })
      const expected = percent / (await state()).systemPercent
      assert.ok(Math.abs(await zoom() - expected) < .001)
    }
    const welcome = page.locator('[data-interface-scale-welcome]')
    await page.locator('.oxlyc-library-heading__title').waitFor()
    console.log(profile, dpi, await state())
    await check({ app, page, state, waitScale, welcome, file: path.join(userData, 'interface-scale.json') })
  } catch (error) {
    console.error(errors)
    await page.screenshot({ path: path.join(temp, profile + '-error.png'), timeout: 3000 }).catch(() => {})
    throw error
  } finally {
    await app.close()
  }
}

// macOS uses points independent of the Retina backing ratio.
const system = process.platform === 'darwin' ? 100 : 150
const fixed = process.platform === 'darwin' ? 90 : 100
await launch('new', 1.5, async ({ page, welcome, state, waitScale, file }) => {
  await welcome.waitFor()
  assert.equal((await state()).value, 'system')
  await waitScale(system)
  await page.locator('[role=dialog]').first().screenshot({ path: path.join(temp, 'welcome.png') })
  await welcome.locator('[data-interface-scale="' + fixed + '"]').click()
  await waitScale(fixed)
  assert.equal(fs.existsSync(file), false)
  await welcome.locator('[aria-busy=false]').waitFor()
  await welcome.locator('[data-interface-scale-confirm]').press('Enter')
  await welcome.waitFor({ state: 'hidden' })
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).value, fixed)
  await waitScale(fixed)
})

await launch('new', 1.5, async ({ app, page, welcome, state, waitScale, file }) => {
  assert.equal((await state()).showWelcome, false)
  assert.equal(await welcome.count(), 0)
  await waitScale(fixed)
  await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    const record = await window.oxlycDesktop.projects.create({ name: '缩放验收', version: 2, payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
    } })
    location.hash = '/studio?projectId=' + encodeURIComponent(record.id)
  })
  await page.reload()
  await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  await waitScale(fixed)
  // Electron mouse input uses device-independent pixels. The DOM uses zoomed CSS pixels.
  const nativeClick = async locator => {
    await locator.waitFor()
    const center = await locator.evaluate(element => {
      const rect = element.getBoundingClientRect()
      return [rect.x + rect.width / 2, rect.y + rect.height / 2]
    })
    await app.evaluate(({ BrowserWindow }, [x, y]) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      const factor = contents.getZoomFactor()
      const point = { x: Math.round(x * factor), y: Math.round(y * factor), button: 'left', clickCount: 1 }
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) contents.sendInputEvent({ ...point, type })
    }, center)
  }
  const slider = page.getByRole('slider', { name: '缩放比例', exact: true }).first()
  await slider.waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
  await slider.evaluate(element => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, '125')
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const shortcut = keyCode => app.evaluate(({ BrowserWindow }, keyCode) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents
    const modifiers = [process.platform === 'darwin' ? 'meta' : 'control']
    for (const type of ['keyDown', 'keyUp']) contents.sendInputEvent({ type, keyCode, modifiers })
  }, keyCode)
  await page.waitForFunction(() => document.querySelector('input[aria-label="缩放比例"]').value === '125')
  await shortcut('-')
  await page.waitForFunction(() => document.querySelector('input[aria-label="缩放比例"]').value !== '125')
  await waitScale(fixed)
  await shortcut('=')
  await page.waitForFunction(() => document.querySelector('input[aria-label="缩放比例"]').value === '125')
  await waitScale(fixed)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(0.8))
  await page.waitForFunction(() => Math.abs(devicePixelRatio - 1.2) < .01)
  await shortcut('0')
  await waitScale(fixed)
  await nativeClick(page.getByRole('button', { name: '设置', exact: true }).first())
  await nativeClick(page.locator('[data-settings-tab="general"]'))
  const picker = page.locator('[data-interface-scale-settings]')
  await picker.waitFor()
  const canvasZoom = await slider.inputValue()
  await nativeClick(picker.locator('[data-interface-scale="125"]'))
  await waitScale(125)
  await picker.locator('[aria-busy=false]').waitFor()
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).value, 125)
  assert.equal(await slider.inputValue(), canvasZoom)
  await nativeClick(picker.locator('[data-interface-scale="system"]'))
  await waitScale(system)
  assert.equal(await slider.inputValue(), canvasZoom)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).value, 'system')
})

await launch('new', 1, async ({ state, waitScale }) => {
  assert.equal((await state()).showWelcome, false)
  await waitScale(100)
})
await launch('skip', 1, async ({ page, welcome, waitScale, file }) => {
  await welcome.locator('[data-interface-scale="90"]').click()
  await waitScale(90)
  await welcome.locator('[aria-busy=false]').waitFor()
  await page.keyboard.press('Escape')
  await welcome.waitFor({ state: 'hidden' })
  await waitScale(100)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).value, 'system')
})
assert.deepEqual(errors, [])
console.log('Interface scale, persistence and canvas shortcuts passed')
