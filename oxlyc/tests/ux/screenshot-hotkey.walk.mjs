// Run after building both Electron and the renderer. No OS shortcut or real display is used.
import { _electron as electron } from 'playwright'
import { expect } from 'playwright/test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isolatedElectronLaunchOptions } from './helpers/electronFixture.mjs'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../', import.meta.url))
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-screenshot-'))
const { env, paths } = isolatedElectronLaunchOptions(root, temp)
const entry = path.join(temp, 'main.cjs')
const home = path.join(temp, 'home')
fs.mkdirSync(home)
Object.assign(env, {
  HOME: home, USERPROFILE: home, HERMES_HOME: path.join(temp, 'hermes'),
  APPDATA: path.join(home, 'Roaming'), LOCALAPPDATA: path.join(home, 'Local'),
  HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'),
})
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_RENDERER_URL', 'OXLYC_DESKTOP_DEV']) delete env[key]

// Install the fakes before importing the application. Fail closed if Electron rejects any replacement.
fs.writeFileSync(entry, `
'use strict'
const { app, BrowserWindow, globalShortcut, desktopCapturer, nativeImage, systemPreferences } = require('electron')
app.setAppPath(${JSON.stringify(root)})
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1')
app.commandLine.appendSwitch('proxy-server','http://127.0.0.1:9')
app.setPath('documents', ${JSON.stringify(home)})
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
BrowserWindow.prototype.show = BrowserWindow.prototype.maximize = function () {}
app.on('browser-window-created', (_, win) => win.hide())
const probe = globalThis.captureProbe = { keys: new Map(), taken: '', calls: 0, access: 'denied' }
globalShortcut.register = (key, callback) => {
  if (key === probe.taken || probe.keys.has(key)) return false
  probe.keys.set(key, callback)
  return true
}
globalShortcut.isRegistered = key => probe.keys.has(key)
globalShortcut.unregister = key => { probe.keys.delete(key) }
globalShortcut.unregisterAll = () => probe.keys.clear()
if (process.platform === 'darwin') systemPreferences.getMediaAccessStatus = () => probe.access
desktopCapturer.getSources = async () => {
  probe.calls++
  const width = 640, height = 360
  const pixels = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) pixels.writeUInt32LE(i % width < width / 2 ? 0xff008866 : 0xffdd0022, i * 4)
  return [{ display_id: '', thumbnail: nativeImage.createFromBitmap(pixels, { width, height }) }]
}
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))})
`)

const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(20000)
  await page.waitForURL(url => url.protocol === 'file:' && url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
  await page.addInitScript(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    document.hasFocus = () => true
  })
  await page.evaluate(async () => {
    const snapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [] }
    await window.oxlycDesktop.projects.create({ id: 'screen-test', name: '截图测试', version: 2, payload: {
      generationCanvas: snapshot, activeGenerationCanvasId: 'board',
      generationCanvases: [{ id: 'board', name: '1-1', snapshot, createdAt: 1, updatedAt: 1 }],
    } })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=screen-test'
  })
  await page.reload()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden' })
  const q = 'Alt+Shift+Q', s = 'Alt+Shift+S'
  const registered = key => app.evaluate((_, key) => globalThis.captureProbe.keys.has(key), key)
  const mac = process.platform === 'darwin'
  const section = page.locator('[data-screenshot-settings]')
  const toggle = section.getByLabel('全局截图热键', { exact: true })
  const options = section.locator('[data-screenshot-accelerator]')
  const option = key => section.locator('[data-screenshot-accelerator="' + key + '"]')
  const permission = section.locator('[data-screenshot-warning="permission"]')
  const conflict = section.locator('[data-screenshot-warning="taken"]')
  const openSettings = async () => {
    await page.getByRole('button', { name: '设置', exact: true }).first().click()
    await page.locator('[data-settings-tab="general"]').click()
    await expect(toggle).toBeEnabled()
  }
  await openSettings()
  expect(await registered(q)).toBe(false)
  await expect(toggle).not.toBeChecked()
  await expect(options).toHaveCount(0)
  await toggle.press('Space')
  await expect(option(q)).toHaveAttribute('aria-pressed', 'true')
  expect(await registered(q)).toBe(true)
  await expect(option(q)).toHaveText(mac ? '⌥⇧Q' : 'Alt + Shift + Q')
  await expect(option('CommandOrControl+Alt+Q')).toHaveText(mac ? '⌘⌥Q' : 'Ctrl + Alt + Q')
  if (mac) {
    await expect(permission).toBeVisible()
    await app.evaluate(() => { globalThis.captureProbe.access = 'granted' })
  } else {
    await expect(section).not.toContainText('macOS')
    await expect(permission).toHaveCount(0)
  }

  await app.evaluate((_, key) => { globalThis.captureProbe.taken = key }, s)
  await option(s).click()
  await expect(conflict).toBeVisible()
  expect(await registered(q)).toBe(false)
  expect(await registered(s)).toBe(false)
  await app.evaluate(() => { globalThis.captureProbe.taken = '' })
  await conflict.getByRole('button', { name: '重试' }).click()
  await expect(conflict).toHaveCount(0)
  await expect(toggle).toBeEnabled()
  expect(await registered(s)).toBe(true)
  await expect(permission).toHaveCount(0)
  await page.keyboard.press('Escape')
  await section.waitFor({ state: 'detached' })

  const overlay = page.locator('[data-screenshot-crop]')
  const nodes = page.locator('.generation-canvas-v2-node[data-node-id]')
  const imageFiles = () => fs.readdirSync(paths.projectsDir, { recursive: true }).filter(name => /\.png$/i.test(name))
  const initial = imageFiles()
  const capture = async () => {
    await app.evaluate((_, key) => globalThis.captureProbe.keys.get(key)(), s)
    await overlay.waitFor()
    expect(imageFiles()).toEqual(initial)
  }
  await capture()
  await page.keyboard.press('Escape')
  await overlay.waitFor({ state: 'detached' })
  await expect(nodes).toHaveCount(0)
  expect(imageFiles()).toEqual(initial)

  await capture()
  await overlay.locator('img').evaluate(img => img.decode())
  const rect = await overlay.locator('img').boundingBox()
  await page.mouse.move(rect.x + rect.width * .1, rect.y + rect.height * .1)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width * .4, rect.y + rect.height * .7, { steps: 8 })
  await page.mouse.up()
  expect(imageFiles()).toEqual(initial)
  await overlay.locator('[data-screenshot-commit]').click()
  await overlay.waitFor({ state: 'detached' })
  await expect(nodes).toHaveCount(1)
  const added = imageFiles().filter(name => !initial.includes(name))
  expect(added).toHaveLength(1)
  const crop = fs.readFileSync(path.join(paths.projectsDir, added[0]))
  expect(Math.abs(crop.readUInt32BE(16) - 192)).toBeLessThanOrEqual(3)
  expect(Math.abs(crop.readUInt32BE(20) - 216)).toBeLessThanOrEqual(3)
  expect(await app.evaluate(() => globalThis.captureProbe.calls)).toBe(2)

  await openSettings()
  await expect(option(s)).toHaveAttribute('aria-pressed', 'true')
  await toggle.press('Space')
  await expect(options).toHaveCount(0)
  expect(await registered(s)).toBe(false)
  expect(errors).toEqual([])
  console.log('PASS isolated screenshot settings, registration conflict, cancellation and crop-only storage')
} finally {
  await app.close()
}
