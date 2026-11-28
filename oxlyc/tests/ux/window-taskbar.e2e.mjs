// Full production app and real Windows taskbar properties, using isolated data.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

if (process.platform !== 'win32') {
  console.log('SKIP: Windows taskbar integration test requires Windows')
  process.exit(0)
}
const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-taskbar-'))
const output = path.join(root, '.artifacts/taskbar-icon/desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow}=require('electron');
app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};
BrowserWindow.prototype.maximize=function(){};
app.on('browser-window-created',(_event,win)=>win.hide());
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => document.querySelector('#root')?.textContent?.trim())
  const window = await app.evaluate(({ app, BrowserWindow, nativeImage }, root) => {
    const win = BrowserWindow.getAllWindows()[0]
    return { handle: win.getNativeWindowHandle().readBigUInt64LE().toString(), title: win.getTitle(),
      iconLoaded: !nativeImage.createFromPath(`${root}/build/icon.ico`).isEmpty(), appData: app.getPath('appData') }
  }, root)
  const properties = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(root, 'tests/ux/windows-taskbar-properties.ps1'), '-TaskWindowHandle', window.handle], { encoding: 'utf8', windowsHide: true }).trim())
  const executable = require('electron')
  assert.deepEqual(properties, {
    appId: 'com.oxlyc.app',
    relaunchCommand: `"${executable}" "${root}"`,
    relaunchIcon: `${path.join(window.appData, 'OXLYC', 'icons', 'oxlyc.ico')},0`,
    relaunchName: 'oxlyc',
  })
  assert.equal(window.iconLoaded, true)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, window, properties, isolatedData: temp }, null, 2))
  console.log('PASS: full Electron startup, valid custom ICO and actual Windows taskbar identity/icon/relaunch properties')
} finally { if (app) await app.close().catch(() => {}) }
