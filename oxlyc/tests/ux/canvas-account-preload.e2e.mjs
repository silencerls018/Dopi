// Run from the app root. Only the production sandboxed preload runs against a recording IPC stub.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright'
import { bundlePreload } from '../../scripts/build-electron.mjs'

const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-account-preload-'))
const entry = path.join(temp, 'main.cjs')
const profile = path.join(temp, 'profile')
const html = `
  <button type="button" data-account-action="switch">Change account</button>
  <button type="button" data-account-confirm="switch" data-account-agent="minimax" data-account-region="global">
    <svg width="20" height="20"><rect width="20" height="20" /></svg>
  </button>
  <button type="button" data-account-confirm="logout" data-account-agent="codex">Confirm</button>
`
let app
try {
  await bundlePreload(process.cwd(), temp)
  fs.mkdirSync(profile)
  fs.writeFileSync(entry, `
    const { app, BrowserWindow, ipcMain, session } = require('electron')
    app.setPath('userData', ${JSON.stringify(profile)})
    app.calls = []
    ipcMain.handle('oxlyc:native-canvas:logout', (_event, ...args) => {
      app.calls.push(args)
      return { ok: true }
    })
    app.whenReady().then(() => {
      session.defaultSession.webRequest.onBeforeRequest(({ url }, done) => done({ cancel: !url.startsWith('data:') }))
      const win = new BrowserWindow({ show: false, webPreferences: {
        preload: require('path').join(__dirname, 'preload.js'), contextIsolation: true,
        sandbox: true, nodeIntegration: false, backgroundThrottling: false,
      } })
      win.loadURL(${JSON.stringify('data:text/html,' + encodeURIComponent(html))})
    })
  `)
  const env = { HOME: temp, USERPROFILE: temp, APPDATA: temp, LOCALAPPDATA: temp, TMP: temp, TEMP: temp }
  for (const key of ['SystemRoot', 'WINDIR', 'SystemDrive', 'PATH', 'DISPLAY', 'XAUTHORITY', 'LANG']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  app = await electron.launch({ executablePath: require('electron'), args: [entry, '--user-data-dir=' + profile], cwd: temp, env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  await page.locator('svg rect').waitFor()
  const calls = () => app.evaluate(({ app }) => app.calls)
  const change = ['minimax', 'switch', 'global']
  const logout = ['codex', 'logout', undefined]
  const blocked = { ok: false, cancelled: true }
  const arm = (...requests) => page.evaluate(requests => {
    window.results = undefined
    document.onclick = () => {
      window.results = Promise.all(requests.map(args => window.oxlycDesktop.nativeCanvas.logout(...args)))
    }
  }, requests)
  const results = () => page.evaluate(() => window.results)
  const icon = page.locator('svg rect')
  assert.deepEqual(await page.evaluate(args => window.oxlycDesktop.nativeCanvas.logout(...args), change), blocked)
  await arm(change)
  await page.locator('[data-account-action]').click()
  assert.deepEqual(await results(), [blocked])
  await arm(change)
  await page.evaluate(() => document.querySelector('[data-account-confirm]').click())
  assert.deepEqual(await results(), [blocked])
  for (const wrong of [['codex', 'switch', 'global'], ['minimax', 'logout', 'global'], ['minimax', 'switch', 'cn']]) {
    await arm(wrong)
    await icon.click()
    assert.deepEqual(await results(), [blocked])
  }
  await arm()
  await icon.click()
  assert.deepEqual(await page.evaluate(args => window.oxlycDesktop.nativeCanvas.logout(...args), change), blocked)
  assert.deepEqual(await calls(), [])

  await arm(change, change)
  await icon.click()
  assert.deepEqual(await results(), [{ ok: true }, blocked])
  await arm(logout)
  await page.locator('[data-account-confirm="logout"]').press('Enter')
  assert.deepEqual(await results(), [{ ok: true }])
  assert.deepEqual(await calls(), [change, logout])
  console.log('PASS: real preload accepts one matching request per trusted mouse or keyboard confirmation')
} finally {
  await app?.close()
  if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('dopi-account-preload-')) {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
  }
}
