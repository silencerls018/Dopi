/* global document, window */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright'

// Run after build:electron. Both processes use the compiled transport and
// isolated profiles. Never scan the machine's actual music or launch a canvas.
const require = createRequire(import.meta.url)
const temp = mkdtempSync(path.join(os.tmpdir(), 'music-independent-'))
const music = path.join(temp, '测试音乐')
mkdirSync(music)
const sampleRate = 16000
const audio = Buffer.alloc(44 + sampleRate * 30 * 2)
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(sampleRate, 24); audio.writeUInt32LE(sampleRate * 2, 28)
audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40)
for (let i = 0; i < sampleRate * 30; i++) {
  const t = i / sampleRate
  const level = 12000 + 9000 * Math.cos(t * 2) + 5000 * Math.sin(t * 23)
  audio.writeInt16LE(Math.round(level * Math.sin(t * 440 * Math.PI)), 44 + i * 2)
}
const file = path.join(music, '雨夜 01.wav')
writeFileSync(file, audio)
writeFileSync(path.join(music, '雨夜 02.wav'), audio)
writeFileSync(path.join(music, 'unrelated.txt'), 'not audio')
const env = { ...process.env, OXLYC_SETTINGS_DIR: temp, OXLYC_ELECTRON_USER_DATA_DIR: temp }
delete env.ELECTRON_RUN_AS_NODE
delete env.OXLYC_MUSIC_PROCESS
const config = { env, executablePath: require('electron') }
const standalone = path.join(temp, 'player.cjs')
const host = path.join(temp, 'host.cjs')
writeFileSync(standalone, [
  "const { app } = require('electron')",
  'app.setPath("music", ' + JSON.stringify(music) + ')',
  'app.setPath("desktop", __dirname)',
  'require(' + JSON.stringify(path.resolve('dist-electron/entry.js')) + ')',
].join('\n'))
writeFileSync(host, [
  "const { app, ipcMain } = require('electron')",
  'for (const key of ["appData", "userData", "sessionData", "music", "desktop"]) app.setPath(key, __dirname)',
  'globalThis.send = require(' + JSON.stringify(path.resolve('dist-electron/music/localPlayer.js')) + ').sendPlayerCommand',
  "ipcMain.handle('music:shared-settings', () => ({settings:{}}))",
  "ipcMain.handle('music:canvas-context', () => ({colorScheme:'dark'}))",
  'globalThis.oxlycMusicIntegration = { sendPlayerCommand: globalThis.send }',
  'require(' + JSON.stringify(path.resolve('resources/music-workbench/main.js')) + ')',
].join('\n'))

let player, workbench
const output = path.resolve('.artifacts/music-local-player')
mkdirSync(output, { recursive: true })
try {
  player = await _electron.launch({ ...config, args: [standalone, '--local-player', '--mute-audio'], timeout: 12000 })
  const page = await player.firstWindow({ timeout: 10000 })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
  await page.waitForLoadState('load')
  workbench = await _electron.launch({ ...config, args: [host], timeout: 12000 })
  const studio = await workbench.firstWindow({ timeout: 5000 })
  const send = command => workbench.evaluate((_, command) => globalThis.send(command), command)
  assert.deepEqual(await send({ action: 'folder', path: music, language: 'en' }), { ok: true })
  await page.waitForFunction(() => document.querySelectorAll('.track').length === 2 && document.querySelector('#language').value === 'en')
  assert.equal(await page.locator('#audio').evaluate(a => a.paused), true)
  assert.deepEqual(await send({ action: 'file', path: file, language: 'zh' }), { ok: true })
  await page.waitForFunction(() => document.querySelector('#audio').currentTime > .1 && document.querySelector('#waveform').dataset.state === 'ready')
  assert.equal(await page.locator('#language').inputValue(), 'zh')
  const time = () => page.locator('#audio').evaluate(a => a.currentTime)
  const start = await time()
  await page.locator('#language').selectOption('en')
  await page.evaluate(() => {
    window.playerVisible = true
    window.localPlayer.onSignalVisibility(visible => { window.playerVisible = visible })
  })
  await player.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
  await page.waitForFunction(() => !window.playerVisible, null, { polling:50 })
  const position = () => page.locator('#waveform').getAttribute('aria-valuenow')
  const frozen = await position()
  await page.waitForFunction(from => document.querySelector('#audio').currentTime > from + 1.2,
    await time(), { polling:50 })
  assert.equal(await position(), frozen, 'minimizing stops drawing while the music continues')
  await studio.locator('#openLocalPlayer').click()
  await studio.waitForFunction(() => !document.querySelector('#openLocalPlayer').hasAttribute('aria-busy'))
  assert.equal(await player.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()), false)
  await page.waitForFunction(() => window.playerVisible &&
    Math.abs(Number(document.querySelector('#waveform').getAttribute('aria-valuenow')) -
      document.querySelector('#audio').currentTime) < .2)
  assert.equal(await page.locator('#language').inputValue(), 'en')
  assert.equal(await page.locator('#audio').evaluate(a => a.paused), false)
  assert.ok(await time() >= start)
  await page.locator('#language').selectOption('zh')
  await workbench.close()
  workbench = null
  await page.waitForFunction(start => document.querySelector('#audio').currentTime > start + .5, start)
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#meter')
    if (canvas.width < 4 || canvas.height < 2) return false
    // Both channels must light up regardless of the active theme's meter hue.
    const ctx = canvas.getContext('2d')
    return [.25,.75].every(row => {
      const left = Math.floor(canvas.width * .3)
      const rgba = ctx.getImageData(left, Math.floor(canvas.height * row), left, 1).data
      let lit = 0
      for (let i = 0; i < rgba.length; i += 4) {
        const [r,g,b,a] = rgba.subarray(i,i+4)
        if (a > 180 && Math.max(r,g,b) - Math.min(r,g,b) > 35) lit++
      }
      return lit > left / 2
    })
  })
  await page.screenshot({ path: path.join(output, 'zh.png') })
  await page.locator('#play').click()
  await page.waitForFunction(() => document.querySelector('#audio').paused)
  const box = await page.locator('#waveform').boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForFunction(() => {
    const audio = document.querySelector('#audio')
    return !audio.paused && Math.abs(audio.currentTime - 15) < 1
  })
  await page.locator('#play').click()
  await page.waitForFunction(() => document.querySelector('#audio').paused)
  await page.locator('#audio').evaluate(a => { a.currentTime = 15 })
  await page.locator('#setA').click()
  await page.locator('#audio').evaluate(a => { a.currentTime = 16 })
  await page.locator('#setB').click()
  await page.locator('#play').click()
  await page.waitForTimeout(1400)
  assert.ok(await time() < 16.2 && await time() > 14, 'Active A–B selection loops')
  await page.locator('#clearRange').click()
  await page.locator('#next').click()
  await page.waitForFunction(() => document.querySelector('#trackTitle').textContent.includes('02'))
  await page.locator('#spectrumMode').click()
  assert.equal(await page.locator('#spectrumMode').getAttribute('aria-pressed'), 'true')
  await page.locator('#language').selectOption('en')
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(output, 'en.png') })
  await page.locator('#stop').click()
  await page.waitForFunction(() => document.querySelector('#audio').paused && document.querySelector('#audio').currentTime < .1)
  await page.locator('#help').click()
  if (process.platform === 'win32') {
    assert.equal(await player.evaluate(({ app }) => app.getPath('desktop')), temp)
    const create = async () => {
      if (!await page.locator('#shortcuts').isVisible()) await page.locator('#help').click()
      await page.locator('#createShortcut').click()
      await page.waitForFunction(() => !document.querySelector('#createShortcut').disabled)
      assert.equal(await page.locator('#status').textContent(), 'Desktop shortcut ready.')
    }
    await create()
    const shortcut = path.join(temp, 'Local Player.lnk')
    const readLink = () => player.evaluate(({ shell }, link) => shell.readShortcutLink(link), shortcut)
    const link = await readLink()
    assert.match(link.args, / --local-player$/)
    const ico = readFileSync('resources/music-workbench/local-player/player-icon.ico')
    assert.deepEqual(readFileSync(link.icon), ico)
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i] || 256)
    assert.deepEqual(sizes, [16, 20, 24, 32, 40, 48, 64, 128, 256])
    const setIcon = icon => player.evaluate(({ shell }, { shortcut, icon }) =>
      shell.writeShortcutLink(shortcut, 'update', { icon, iconIndex: 0 }), { shortcut, icon })
    const old = path.join(temp, 'music-workbench', 'local-player.ico')
    mkdirSync(path.dirname(old), { recursive: true })
    writeFileSync(old, readFileSync('resources/music-workbench/src/music-icon.ico'))
    assert.ok(await setIcon(old))
    await create()
    assert.equal((await readLink()).icon, link.icon)
    const custom = path.join(temp, 'user.ico')
    writeFileSync(custom, ico)
    assert.ok(await setIcon(custom))
    await create()
    assert.equal((await readLink()).icon, custom)
  } else {
    assert.equal(await page.locator('#createShortcut').isVisible(), false)
    await page.keyboard.press('Escape')
  }
  await page.locator('#search').fill('01')
  await page.waitForFunction(() => document.querySelectorAll('.track').length === 1)
  await player.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(700, 500))
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(output, 'compact.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  assert.deepEqual(errors, [])
  console.log('PASS: standalone process, real playback after workbench exit, waveform, seek, A–B, next, stop, filter, languages')
} catch (error) {
  const page = player?.windows()[0]
  if (page) {
    console.log((await page.locator('body').innerText()).slice(0, 640))
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  }
  throw error
} finally {
  await workbench?.close()
  await player?.close()
}
