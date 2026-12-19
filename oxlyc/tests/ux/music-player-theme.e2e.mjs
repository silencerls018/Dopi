/* global window */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright'

// Run after build:electron. Use two hidden processes and an isolated, authenticated
// pipe to exercise the real canvas IPC event, host and player during theme changes.
const require = createRequire(import.meta.url)
const root = mkdtempSync(path.join(os.tmpdir(), 'dopi-player-theme-'))
const compiled = path.resolve(process.argv[2] || 'dist-electron')
const transport = JSON.stringify(path.join(compiled,'music/musicTransport.js'))
const hostEntry = path.join(root,'host.cjs')
const playerEntry = path.join(root,'player.cjs')
const music = path.join(root,'music')
mkdirSync(music)
const setup = [
  'const { app, BrowserWindow, ipcMain } = require("electron")',
  'for (const key of ["appData","userData","sessionData","desktop","home","temp"]) app.setPath(key,__dirname)',
  'app.setPath("music",' + JSON.stringify(music) + ')',
  'app.on("browser-window-created", (_, win) => { win.show = win.focus = () => { globalThis.focusCalls++ } })',
  'globalThis.focusCalls = 0',
  'globalThis.pipe = require(' + transport + ')',
].join('\n')
writeFileSync(hostEntry, [
  setup,
  'app.whenReady().then(async () => {',
  '  await require(' + JSON.stringify(path.join(compiled,'music/musicHost.js')) + ').registerMusicIpc()',
  '  const win = new BrowserWindow({ show:false })',
  '  globalThis.canvas = colorScheme => ipcMain.emit("oxlyc:music:target", { sender:win.webContents },',
  '    colorScheme && {projectId:"demo",canvasId:"one",categoryId:"audio",canvasName:"Test",colorScheme})',
  '  await win.loadURL("about:blank")',
  '}).catch(error => { console.error(error); app.exit(1) })',
].join('\n'))
writeFileSync(playerEntry, [
  setup,
  'require(' + JSON.stringify(path.resolve('resources/music-workbench/local-player/process.js')) + ').start(globalThis.pipe)',
].join('\n'))
const env = { ...process.env, OXLYC_SETTINGS_DIR:root }
delete env.ELECTRON_RUN_AS_NODE
delete env.OXLYC_MUSIC_PROCESS
// Leave Chromium's scheme under nativeTheme control rather than emulating light.
const launch = entry => _electron.launch({ executablePath:require('electron'), env, colorScheme:null, args:[entry, '--mute-audio'] })
let player, host
try {
  host = await launch(hostEntry)
  await host.firstWindow({ timeout:12000 })
  const target = scheme => host.evaluate((_,value) => globalThis.canvas(value),scheme)
  await target('dark')
  assert.deepEqual(await host.evaluate(() => globalThis.pipe.requestMusicPipe('host',{action:'host-status'})),
    { active:true,colorScheme:'dark' })
  player = await launch(playerEntry)
  const page = await player.firstWindow({ timeout:12000 })
  await page.waitForLoadState('load')
  const expectScheme = async scheme => {
    const end = Date.now() + 5000
    while (await player.evaluate(({ nativeTheme }) => nativeTheme.themeSource) !== scheme) {
      if (Date.now() > end) assert.fail('Theme not applied: ' + scheme)
      await page.waitForTimeout(50)
    }
    const dark = await player.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors)
    if (scheme !== 'system') assert.equal(dark,scheme === 'dark')
    await page.waitForFunction(dark =>
      window.matchMedia('(prefers-color-scheme: dark)').matches === dark &&
      window.document.documentElement.dataset.theme === (dark ? 'dark' : 'light'),
    dark,{ timeout:5000,polling:50 })
    const color = await player.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBackgroundColor())
    assert.equal(color.toLowerCase(),dark ? '#11131c' : '#f6f7fc')
  }
  await expectScheme('dark')
  const calls = await player.evaluate(() => globalThis.focusCalls)
  await target('light')
  await expectScheme('light')
  await target(null)
  await expectScheme('system')
  await target('dark')
  await expectScheme('dark')
  await assert.rejects(host.evaluate(() => globalThis.pipe.requestMusicPipe('player',
    { action:'player-theme',colorScheme:'invalid' })),/INVALID_THEME/)
  await expectScheme('dark')
  assert.equal(await host.evaluate(({ nativeTheme }) => nativeTheme.themeSource),'system')
  await host.close()
  host = null
  await expectScheme('system')
  assert.equal(await player.evaluate(() => globalThis.focusCalls),calls)
  await player.close()
  player = await launch(playerEntry)
  await player.firstWindow({ timeout:12000 })
  assert.equal(await player.evaluate(({ nativeTheme }) => nativeTheme.themeSource),'system')
  console.log('PASS: host theme on startup, live switching, detached system fallback, no focus or host override')
} finally {
  if (host) await host.close()
  if (player) await player.close()
  rmSync(root,{ recursive:true,force:true,maxRetries:5 })
}
