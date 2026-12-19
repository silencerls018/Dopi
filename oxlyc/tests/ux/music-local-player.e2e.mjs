/* global document, window */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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
    if (globalThis.failOnce) { globalThis.failOnce = false; throw Error('Simulated startup failure') }
    audit.launches.push(command)
    if (globalThis.block) return new Promise(resolve => { globalThis.resume = () => resolve({ ok: true }) })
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
  const idle = () => page.waitForFunction(() => !document.getElementById('openLocalPlayer').hasAttribute('aria-busy'))
  const output = path.resolve('.artifacts/music-local-player')
  mkdirSync(output, { recursive: true })
  await page.waitForLoadState('load')
  // Stale preferences from the old popup must not override the player's language.
  await page.evaluate(() => window.localStorage.setItem('music-maker:local-player:language', 'en'))
  await page.reload()
  assert.equal(await page.locator('#localPlayerPanel').count(), 0)
  assert.equal(await opener.getAttribute('popovertarget'), null)
  assert.equal(await opener.getAttribute('aria-label'), '本地播放器')
  const disc = opener.locator('img.player-disc')
  assert.equal(await disc.getAttribute('src'), '../local-player/player-icon.svg')
  await disc.evaluate(image => image.decode())
  const initialStatus = await page.locator('#status').textContent()
  await app.evaluate(() => { globalThis.block = true })
  await opener.click()
  await page.locator('#openLocalPlayer[aria-busy=true]').waitFor()
  await opener.click()
  assert.deepEqual(await audit(), { launches: [{ action: 'open' }], dialogs: [], requests: [] })
  assert.equal(await page.locator(':popover-open').count(), 0)
  await app.evaluate(() => { globalThis.block = false; globalThis.resume() })
  await idle()
  assert.equal(await page.locator('#status').textContent(), initialStatus)
  await opener.press('Enter')
  await idle()
  await opener.press('Space')
  await idle()
  assert.deepEqual((await audit()).launches, Array(3).fill({ action: 'open' }))
  await page.mouse.move(20, 100)
  await opener.blur()
  const header = page.locator('.topbar')
  for (const theme of ['dark', 'light']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await header.screenshot({ path: path.join(output, 'toolbar-' + theme + '.png'), animations: 'disabled' })
  }
  for (const width of [1024, 921, 920, 761, 760, 480]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 440), width)
    await page.waitForFunction(width => Math.abs(window.innerWidth - width) <= 1, width)
    assert.ok(await opener.isVisible())
    assert.ok(await disc.isVisible(), 'The record must remain visible when the text label is hidden')
    const overflow = await page.evaluate(() => {
      const elements = document.querySelectorAll('.brand, .header-tools button')
      let lastEdge = 0
      return [...elements].filter(element => {
        const rect = element.getBoundingClientRect()
        const clipped = rect.left < lastEdge || rect.right > innerWidth || rect.bottom > innerHeight
        lastEdge = rect.right
        return clipped
      }).map(element => element.id || element.className)
    })
    assert.deepEqual(overflow, [], `Clipped controls at ${width}px: ${overflow}`)
  }
  await header.screenshot({ path: path.join(output, 'toolbar-compact.png'), animations: 'disabled' })
  await app.evaluate(() => { globalThis.failOnce = true })
  await opener.click()
  await idle()
  await page.locator('#status.error').waitFor()
  await opener.click()
  await idle()
  assert.equal((await audit()).launches.length, 4)
  assert.equal(await page.locator('#status').textContent(), initialStatus)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 780))
  await page.locator('#openFavorites').click()
  const menu = item => page.locator(`[data-favorite-id="${item.id}"] .row-favorite-menu`)
  const playLocal = page.locator('#playFavoriteLocally')
  await menu(local).click()
  await playLocal.waitFor()
  assert.equal(await playLocal.innerText(), '用本地播放器播放')
  await playLocal.click()
  await page.locator('#favoriteDialog').waitFor({ state: 'hidden' })
  await menu(link).click()
  await page.locator('#favoriteDialog').waitFor()
  assert.equal(await playLocal.isVisible(), false)
  const unavailable = await page.evaluate(id => window.musicApp.localPlayerCommand('track', { favoriteId: id }), link.id)
  assert.deepEqual(unavailable, { ok: false, code: 'unavailable' })
  const result = await audit()
  assert.deepEqual(result.launches.slice(4), [{ action: 'file', path: file }])
  assert.deepEqual(result.requests, [])
  assert.deepEqual(store.get(link.id), link)
  assert.deepEqual(errors, [])
  console.log('PASS: one-click local player, keyboard, double click, retry, narrow windows, local versus linked favorites')
} finally {
  await app.close()
}
