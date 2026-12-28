// Windows release rehearsal. No login window, inference, installation or user account required.
// node tests/ux/packaged-agent-login.e2e.mjs <unpacked Dopi.exe> [official qodercli.exe]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright'

const require = createRequire(import.meta.url)
const { NATIVE_CANVAS_AGENTS } = require('../../dist-electron/shared/nativeCanvas.js')
const [executable, cli] = process.argv.slice(2)
assert(process.platform === 'win32' && executable && fs.statSync(executable).isFile())
if (cli) assert(/^qodercli\.exe$/i.test(path.basename(cli)) && fs.statSync(cli).isFile())
const tmp = path.resolve('.tmp')
fs.mkdirSync(tmp, { recursive: true })
const profile = fs.mkdtempSync(path.join(tmp, 'Dopi 新装验证 '))
const settings = path.join(profile, 'settings')
const userData = path.join(profile, 'user-data')
const roaming = path.join(profile, 'AppData', 'Roaming')
const local = path.join(profile, 'AppData', 'Local')
for (const dir of [roaming, local, settings, userData, ...['Desktop', 'Documents', 'Downloads'].map(d => path.join(profile, d))]) {
  fs.mkdirSync(dir, { recursive: true })
}
if (cli) fs.writeFileSync(path.join(settings, 'qoder-agent.json'), JSON.stringify({ executablePath: path.resolve(cli) }))
const env = {
  SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, COMSPEC: process.env.ComSpec,
  PATH: path.join(process.env.SystemRoot, 'System32'), USERPROFILE: profile, HOME: profile, TEMP: profile, TMP: profile,
  APPDATA: roaming, LOCALAPPDATA: local, OXLYC_SETTINGS_DIR: settings, OXLYC_ELECTRON_USER_DATA_DIR: userData,
  OXLYC_PROJECTS_DIR: path.join(profile, 'projects'), HERMES_HOME: path.join(profile, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(profile, 'unconfigured-python.exe'), OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
}

const instance = await electron.launch({ executablePath: path.resolve(executable), cwd: profile, env,
  args: ['--user-data-dir=' + userData, '--window-position=-32000,-32000'], timeout: 30000 })
try {
  assert.equal(await instance.evaluate(({ app, BrowserWindow }) => {
    app.on('browser-window-created', (_, win) => win.hide())
    for (const win of BrowserWindow.getAllWindows()) win.hide()
    return app.isPackaged
  }), true)
  const page = await instance.firstWindow({ timeout: 25000 })
  await page.waitForFunction(() => !!window.oxlycDesktop?.nativeCanvas?.connectionStatus, null, { timeout: 20000 })
  for (const agent of NATIVE_CANVAS_AGENTS) {
    const state = await page.evaluate(id => window.oxlycDesktop.nativeCanvas.connectionStatus(id, false), agent)
    assert.equal(typeof state.installed, 'boolean', agent)
    assert.equal(state.authState, 'unknown', 'Passive discovery should not assert a login for ' + agent)
  }
  if (cli) {
    const state = await page.evaluate(() => window.oxlycDesktop.nativeCanvas.connectionStatus('qoder', true))
    assert.equal(state.installed, true)
    assert.equal(state.authState, 'required')
    assert.equal(state.modelCount, 0)
  }
  console.log('PASS: packaged app, isolated Windows profile, ' + NATIVE_CANVAS_AGENTS.length +
    ' passive agent checks' + (cli ? ', signed-out Qoder CLI' : ''))
} finally {
  // Close only this isolated instance. The normal close action can minimize it to the tray.
  const closed = instance.waitForEvent('close', { timeout: 10000 })
  await instance.evaluate(({ app }) => { setTimeout(() => app.exit(0), 80) })
  await closed
}
