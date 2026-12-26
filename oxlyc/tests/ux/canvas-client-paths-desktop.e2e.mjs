// Real preload, main IPC, settings and validators. Only the native dialog is substituted.
// Use an isolated profile. No login, version query or client launch is needed.
import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import os from 'node:os'

if (process.platform !== 'win32' || process.arch !== 'x64') process.exit(0)
const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = mkdtempSync(path.join(os.tmpdir(), 'dopi-paths-'))
const settings = path.join(temp, 'settings')
const fixture = path.join(temp, '工具 & 画布', '随意位置', 'doubao.exe')
const optionalDesktop = process.env.DOPI_TEST_DOUBAO_DESKTOP
const entry = path.join(temp, 'main.cjs')
let host
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_SMOKE: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'missing.exe'),
  OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_RENDERER_URL', 'OXLYC_MUSIC_PROCESS']) delete env[key]

async function start() {
  host = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  const page = await host.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => !!window.oxlycDesktop?.nativeCanvas?.clientPath)
  return page
}

try {
  mkdirSync(settings)
  const runtime = path.dirname(fixture)
  mkdirSync(path.join(runtime, 'resources/js_app'), { recursive: true })
  writeFileSync(fixture, 'fixture for passive location detection only')
  writeFileSync(path.join(runtime, 'manifest.json'), JSON.stringify({
    schema_version: 1, entrypoint: 'doubao.exe', target: 'win-x64', version: '2.38.2',
  }))
  writeFileSync(path.join(runtime, 'resources/js_app/cli-manifest.json'), '{}')
  writeFileSync(entry, [
    "const {app,BrowserWindow,dialog}=require('electron')",
    'app.setAppPath(' + JSON.stringify(root) + ')',
    "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide())",
    'dialog.showOpenDialog=async()=>({canceled:!global.pick,filePaths:global.pick?[global.pick]:[]})',
    'require(' + JSON.stringify(path.join(root, 'dist-electron/entry.js')) + ')',
  ].join('\n'))
  let page = await start()
  const action = (client, name) => page.evaluate(([c, a]) => window.oxlycDesktop.nativeCanvas.clientPath(c, a), [client, name])
  const choose = async (client, file) => {
    await host.evaluate((_electron, v) => { global.pick = v }, file)
    return action(client, 'choose')
  }
  const status = client => page.evaluate(c => window.oxlycDesktop.nativeCanvas.connectionStatus(c, false), client)
  await assert.rejects(action('unknown', 'auto'), /Invalid client|无效/)
  await assert.rejects(action('doubao', fixture), /Invalid client|无效/)
  const cli = await choose('doubaocli', fixture)
  assert.deepEqual(cli, { configured: fixture, resolved: realpathSync(fixture) })
  assert.equal((await choose('doubaocli', '')).cancelled, true)
  await assert.rejects(choose('doubaocli', entry), /doubao.exe/i)
  assert.deepEqual(await action('doubaocli', 'status'), cli)
  await assert.rejects(choose('doubao', fixture), /Doubao.exe/i)
  let desktop
  if (optionalDesktop) {
    desktop = await choose('doubao', optionalDesktop)
    assert.equal(desktop.configured, desktop.resolved)
    assert.equal((await status('doubao')).resolvedPath, desktop.resolved)
    await assert.rejects(choose('doubao', fixture), /Doubao.exe/i)
    assert.deepEqual(await action('doubao', 'status'), desktop)
  }
  await host.close()
  page = await start()
  assert.deepEqual(await action('doubaocli', 'status'), cli)
  const saved = await status('doubaocli')
  assert.equal(saved.configuredPath, cli.configured)
  assert.equal(saved.authState, 'unknown')
  rmSync(fixture)
  const moved = await action('doubaocli', 'refresh')
  assert.equal(moved.configured, fixture)
  assert.notEqual(moved.resolved, cli.resolved)
  assert.equal((await action('doubaocli', 'auto')).configured, '')
  assert.equal((await status('doubaocli')).configuredPath, undefined)
  if (desktop) {
    assert.deepEqual(await action('doubao', 'status'), desktop)
    assert.equal((await action('doubao', 'auto')).configured, '')
  }
  console.log('Client path desktop IPC passed, including restart and stale selection' + (desktop ? ' with signed Doubao desktop.' : '.'))
} finally {
  await host?.close().catch(() => {})
  if (path.dirname(temp) === os.tmpdir() && path.basename(temp).startsWith('dopi-paths-')) {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
  }
}
