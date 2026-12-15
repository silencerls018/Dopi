/* global document, window */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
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
  'require(' + JSON.stringify(path.resolve('dist-electron/entry.js')) + ')',
].join('\n'))
writeFileSync(host, [
  "const { app, BrowserWindow } = require('electron')",
  'app.setPath("userData", __dirname)',
  'globalThis.send = require(' + JSON.stringify(path.resolve('dist-electron/music/localPlayer.js')) + ').sendPlayerCommand',
  'app.whenReady().then(() => { globalThis.owner = new BrowserWindow({ show: false }); owner.loadURL("about:blank") })',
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
  await workbench.firstWindow({ timeout: 5000 })
  const send = command => workbench.evaluate((_, command) => globalThis.send(command), command)
  assert.deepEqual(await send({ action: 'folder', path: music, language: 'en' }), { ok: true })
  await page.waitForFunction(() => document.querySelectorAll('.track').length === 2 && document.querySelector('#language').value === 'en')
  assert.equal(await page.locator('#audio').evaluate(a => a.paused), true)
  assert.deepEqual(await send({ action: 'file', path: file, language: 'zh' }), { ok: true })
  await page.waitForFunction(() => document.querySelector('#audio').currentTime > .1 && document.querySelector('#waveform').dataset.state === 'ready')
  assert.equal(await page.locator('#language').inputValue(), 'zh')
  const time = () => page.locator('#audio').evaluate(a => a.currentTime)
  const start = await time()
  await workbench.close()
  workbench = null
  await page.waitForFunction(start => document.querySelector('#audio').currentTime > start + .5, start)
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#meter')
    const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 1] > rgba[i] + 35 && rgba[i + 3] > 180) return true
    }
    return false
  })
  await page.screenshot({ path: path.join(output, 'zh.png') })
  await page.locator('#play').click()
  await page.waitForFunction(() => document.querySelector('#audio').paused)
  const box = await page.locator('#waveform').boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForFunction(() => Math.abs(document.querySelector('#audio').currentTime - 15) < 1)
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
  await page.locator('#language').selectOption('en')
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(output, 'en.png') })
  await page.locator('#stop').click()
  await page.waitForFunction(() => document.querySelector('#audio').paused && document.querySelector('#audio').currentTime < .1)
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
