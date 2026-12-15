/* global document, window */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright'

const require = createRequire(import.meta.url)
const { createMusicFavorites } = require('../../resources/music-workbench/music-favorites')
const temp = mkdtempSync(path.join(os.tmpdir(), 'music-local-player-'))
const store = createMusicFavorites(temp)
const file = path.join(temp, '本地 曲目.wav')
writeFileSync(file, 'Fixture never sent to an audio device')
const local = store.add({ id: 'local', title: '本地曲目', provider: 'local', filePath: file })
const link = store.add({ id: 'remote', title: '地址收藏', provider: 'mixkit', audioUrl: 'https://assets.mixkit.co/music/test.mp3' })

// Preserve the real preload, sender checks, command dispatch and track lookup.
// Use an isolated desktop and intercept the player pipe and native dialogs.
const entry = path.join(temp, 'entry.cjs')
writeFileSync(entry, `const { app, ipcMain, dialog } = require('electron')
for (const key of ['appData', 'userData', 'sessionData', 'music', 'desktop']) app.setPath(key, __dirname)
ipcMain.handle('music:shared-settings', () => ({ settings: {} }))
ipcMain.handle('music:canvas-context', () => ({ colorScheme: 'dark' }))
globalThis.oxlycMusicIntegration = {
  credentials() { throw Error('Unexpected credential request') },
  sendPlayerCommand(command) {
    if (command.action === 'toggle' && !audit.launches.length) return { ok: false, code: 'closed' }
    audit.launches.push(command)
    return { ok: true }
  },
}
globalThis.audit = { launches: [], dialogs: [], requests: [] }
globalThis.fetch = async url => { audit.requests.push(String(url)); throw Error('Network disabled') }
dialog.showOpenDialog = (owner, options) => {
  audit.dialogs.push(options.title)
  return options.properties.includes('openFile')
    ? { canceled: true, filePaths: [] }
    : { canceled: false, filePaths: [__dirname] }
}
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))})`)

const env = { ...process.env, OXLYC_SETTINGS_DIR: temp }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({ executablePath: require('electron'), args: [entry, '--mute-audio'], env })
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(6000)
  const audit = () => app.evaluate(() => globalThis.audit)
  const opener = page.locator('#openLocalPlayer')
  const panel = page.locator('#localPlayerPanel')
  const language = page.locator('#localPlayerLanguage')
  const command = action => panel.locator(`[data-player-command="${action}"]`)
  await opener.click()
  assert.equal(await language.inputValue(), 'zh')
  assert.equal(await command('open').innerText(), '打开播放器')
  await command('file').click()
  await panel.getByText('播放器独立运行，关闭画布后仍可播放。').waitFor()
  assert.deepEqual(await audit(), { launches: [], dialogs: ['打开音频文件'], requests: [] })
  await language.selectOption('en')
  assert.equal(await command('open').innerText(), 'Open player')
  await page.reload()
  await opener.click()
  assert.equal(await language.inputValue(), 'en')
  assert.equal(await opener.getAttribute('aria-label'), 'Local playback')
  assert.doesNotMatch(await panel.innerText(), /resonic|liqube/i)
  await command('toggle').click()
  await panel.getByText('Open the player first.').waitFor()
  assert.deepEqual((await audit()).launches, [])
  for (const action of ['open', 'folder', 'toggle', 'stop']) await command(action).click()
  await panel.getByText('Command sent to the player.').waitFor()
  assert.deepEqual((await audit()).dialogs, ['打开音频文件', 'Browse folder'])
  assert.deepEqual((await audit()).launches, [{ action: 'open', language: 'en' }, { action: 'folder', language: 'en', path: temp },
    { action: 'toggle' }, { action: 'stop' }])
  if (process.platform === 'win32') {
    await command('shortcut').click()
    await panel.getByText('Use the desktop shortcut to open the player directly.').waitFor()
    const shortcut = path.join(temp, 'Local Player.lnk')
    const readLink = () => app.evaluate(({ shell }, link) => shell.readShortcutLink(link), shortcut)
    const link = await readLink()
    assert.match(link.args, / --local-player$/)
    const ico = readFileSync('resources/music-workbench/local-player/player-icon.ico')
    assert.deepEqual(readFileSync(link.icon), ico)
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i] || 256)
    assert.deepEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256])
    const setIcon = icon => app.evaluate(({ shell }, { shortcut, icon }) =>
      shell.writeShortcutLink(shortcut, 'update', { icon, iconIndex: 0 }), { shortcut, icon })
    const old = path.join(temp, 'local-player.ico')
    writeFileSync(old, readFileSync('resources/music-workbench/src/music-icon.ico'))
    assert.ok(await setIcon(old))
    await command('shortcut').click()
    await page.waitForFunction(() => !document.querySelector('[data-player-command="shortcut"]').disabled)
    assert.equal((await readLink()).icon, link.icon)
    const custom = path.join(temp, 'user.ico')
    writeFileSync(custom, ico)
    assert.ok(await setIcon(custom))
    await command('shortcut').click()
    await page.waitForFunction(() => !document.querySelector('[data-player-command="shortcut"]').disabled)
    assert.equal((await readLink()).icon, custom)
  }

  for (const width of [921, 761, 480]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 440), width)
    await page.waitForFunction(width => Math.abs(window.innerWidth - width) <= 1, width)
    assert.ok(await panel.isVisible())
    const overflow = await page.evaluate(() => {
      const elements = document.querySelectorAll('.brand, .header-tools button, #localPlayerPanel, #localPlayerPanel button')
      return [...elements].filter(element => {
        const rect = element.getBoundingClientRect()
        return rect.left < 0 || rect.right > window.innerWidth || rect.bottom > window.innerHeight ||
          (element.id === 'localPlayerPanel' && element.scrollWidth > element.clientWidth)
      }).map(element => element.id || element.className)
    })
    assert.deepEqual(overflow, [], `Clipped controls at ${width}px: ${overflow}`)
  }
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 780))
  await page.locator('#openFavorites').click()
  const menu = item => page.locator(`[data-favorite-id="${item.id}"] .row-favorite-menu`)
  const playLocal = page.locator('#playFavoriteLocally')
  await menu(local).click()
  await playLocal.waitFor()
  assert.equal(await playLocal.innerText(), 'Play in local player')
  await playLocal.click()
  await page.locator('#favoriteDialog').waitFor({ state: 'hidden' })
  await menu(link).click()
  await page.locator('#favoriteDialog').waitFor()
  assert.equal(await playLocal.isVisible(), false)
  const unavailable = await page.evaluate(id => window.musicApp.localPlayerCommand('track', 'en', { favoriteId: id }), link.id)
  assert.deepEqual(unavailable, { ok: false, code: 'unavailable' })
  const result = await audit()
  assert.deepEqual(result.launches.slice(4), [{ action: 'file', path: file, language: 'en' }])
  assert.deepEqual(result.requests, [])
  assert.deepEqual(store.get(link.id), link)
  assert.deepEqual(errors, [])
  console.log('PASS: independent local playback, bilingual controls, cancel, narrow windows, local versus linked favorites')
} finally {
  await app.close()
}
