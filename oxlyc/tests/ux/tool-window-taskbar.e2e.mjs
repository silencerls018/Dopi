// Real production window creation + Windows property stores. Isolated data and
// a local static ComfyUI response: this checks window chrome, not model execution.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'

if (process.platform !== 'win32') {
  console.log('SKIP: requires Windows taskbar')
  process.exit(0)
}
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-tool-taskbar-'))
const output = path.join(root, '.artifacts/tool-window-taskbar')
fs.mkdirSync(output, { recursive: true })
for (const name of ['app-data', 'project']) fs.mkdirSync(path.join(temp, name))
const backend = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>ComfyUI window fixture</title>'))
await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve))
const baseUrl = `http://127.0.0.1:${backend.address().port}`
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow}=require('electron');
app.setAppPath(${JSON.stringify(root)});
app.setPath('appData',${JSON.stringify(path.join(temp, 'app-data'))});
app.setPath('userData',${JSON.stringify(path.join(temp, 'user-data'))});
app.setAppUserModelId('com.oxlyc.app');
BrowserWindow.prototype.show=function(){};
BrowserWindow.prototype.maximize=function(){};
app.on('browser-window-created',(_event,win)=>win.hide());
global.testRequire=require;
app.whenReady().then(async()=>{
 const {createWindow}=require(${JSON.stringify(path.join(root, 'dist-electron/window/mainWindowLifecycle.js'))});
 global.mainWindow=await createWindow({rendererUrl:'data:text/html,<title>OXLYC window fixture</title>'});
});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_SETTINGS_DIR: path.join(temp, 'settings') }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_RENDERER_URL']) delete env[key]
const properties = handle => JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
  '-File', path.join(root, 'tests/ux/windows-taskbar-properties.ps1'), '-TaskWindowHandle', handle, '-IncludeWindowState'],
{ encoding: 'utf8', windowsHide: true }).trim())
const inspect = async (instance, id) => properties(await instance.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)
  .getNativeWindowHandle().readBigUInt64LE().toString(), id))
const checkTool = (result, tool, source) => {
  assert.equal(result.appId, `com.oxlyc.${tool}`)
  const icon = path.join(temp, 'app-data', 'OXLYC', 'icons', `${tool}.ico`)
  assert.equal(result.relaunchIcon, `${icon},0`)
  assert.deepEqual(fs.readFileSync(icon), fs.readFileSync(path.join(root, source)))
  assert.equal(result.window.owner, 0, `${tool} must not be owned by the main window`)
  assert.equal(result.window.toolWindow, false)
  assert.equal(result.window.hasLargeIcon, true)
  assert.equal(result.window.hasSmallIcon, true)
}
let host, music
try {
  host = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  const page = await host.firstWindow()
  await page.waitForLoadState('load')
  const mainId = await host.evaluate(() => global.mainWindow.id)
  assert.equal(await host.evaluate(() => global.mainWindow.webContents.getLastWebPreferences().sandbox), true)
  const main = await inspect(host, mainId)
  const popupCreated = host.waitForEvent('window')
  await page.evaluate(() => {
    window.studio = window.open('about:blank', 'oxlyc-cthink-taskbar', 'popup=yes,width=1440,height=900')
    window.studio.document.title = 'C-Think AI'
    window.studio.document.body.textContent = 'Same-origin canvas session'
  })
  const studioPage = await popupCreated
  assert.equal(await studioPage.locator('body').innerText(), 'Same-origin canvas session')
  const studioId = await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'C-Think AI').id)
  const cthink = await inspect(host, studioId)
  checkTool(cthink, 'cthink', 'resources/window-icons/cthink.ico')

  const libraryCreated = host.waitForEvent('window')
  assert.equal(await page.evaluate(() => {
    const library = window.open('about:blank', 'oxlyc-drama-library', 'popup=yes')
    return library?.opener === window && !!library.document.body
  }), true, 'asset library retains its same-origin opener')
  await libraryCreated
  const libraryId = await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.getTitle() === '全剧资产库').id)
  const library = await inspect(host, libraryId)
  checkTool(library, 'drama-library', 'resources/window-icons/drama-library.ico')
  assert.notEqual(library.appId, main.appId)

  const editorCreated = host.waitForEvent('window')
  await host.evaluate((_electron, { root, temp, baseUrl }) => {
    const require = global.testRequire
    const { WorkflowStore } = require(`${root}/dist-electron/comfyui/workflowStore.js`)
    const { WorkflowRuns } = require(`${root}/dist-electron/comfyui/workflowRuns.js`)
    const { WorkflowEditors } = require(`${root}/dist-electron/comfyui/workflowEditor.js`)
    const resolve = () => `${temp}/project`, store = new WorkflowStore(resolve)
    const scope = { projectId: 'project', canvasId: 'canvas', nodeId: 'node' }
    store.update(scope, doc => ({ ...doc, baseUrl }))
    global.editors = new WorkflowEditors(store, new WorkflowRuns(store, resolve))
    // Only exercise real window creation; the local response has no frontend.
    void global.editors.open(scope).catch(() => {})
  }, { root, temp, baseUrl })
  const editorPage = await editorCreated
  await editorPage.waitForLoadState('load')
  const editorId = await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith('http:')).id)
  const comfyui = await inspect(host, editorId)
  checkTool(comfyui, 'comfyui', 'resources/window-icons/comfyui.ico')

  // Load the same bundled music entry used by musicProcess, without account keys.
  const musicEntry = path.join(temp, 'music.cjs')
  fs.writeFileSync(musicEntry, `const {app}=require('electron');
app.setAppPath(${JSON.stringify(root)});
app.setPath('appData',${JSON.stringify(path.join(temp, 'app-data'))});
app.setPath('userData',${JSON.stringify(path.join(temp, 'music-data'))});
app.setAppUserModelId('com.oxlyc.music');
app.on('browser-window-created',(_event,win)=>win.hide());
require(${JSON.stringify(path.join(root, 'resources/music-workbench/main.js'))});`)
  music = await electron.launch({ executablePath: require('electron'), args: [musicEntry], cwd: root, env })
  await music.firstWindow()
  const musicId = await music.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].id)
  const musicProperties = await inspect(music, musicId)
  checkTool(musicProperties, 'music', 'resources/music-workbench/src/music-icon.ico')
  assert.equal(new Set([main, cthink, comfyui, musicProperties, library].map(item => item.appId)).size, 5)

  await Promise.all([
    studioPage.waitForEvent('close'),
    host.evaluate(({ BrowserWindow }, studioId) => BrowserWindow.fromId(studioId).destroy(), studioId),
  ])
  await page.waitForFunction(() => window.studio.closed)
  assert.equal(await host.evaluate(({ BrowserWindow }, mainId) => !BrowserWindow.fromId(mainId).isDestroyed(), mainId), true)
  const reopened = host.waitForEvent('window')
  await page.evaluate(() => { window.studio = window.open('about:blank', 'oxlyc-cthink-taskbar', 'popup=yes') })
  await reopened
  const reopenedId = await host.evaluate(({ BrowserWindow }, ids) => BrowserWindow.getAllWindows().find(win => !ids.includes(win.id)).id, [mainId, editorId])
  checkTool(await inspect(host, reopenedId), 'cthink', 'resources/window-icons/cthink.ico')
  assert.deepEqual(await inspect(host, mainId), main, 'Opening tools does not change the main window taskbar identity')
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, main, cthink, comfyui, music: musicProperties, isolatedData: temp }, null, 2))
  console.log('PASS: five distinct Windows taskbar identities; custom large/small icons; unowned top-level tool windows; C-Think close/reopen; main identity retained')
} finally {
  if (music) await music.close().catch(() => {})
  if (host) {
    // The static ComfyUI fixture never becomes ready to save; destroy only these
    // test windows so the production save-before-close guard cannot block exit.
    await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(win => win.destroy())).catch(() => {})
    await host.close().catch(() => {})
  }
  backend.closeAllConnections()
  await new Promise(resolve => backend.close(resolve))
}
