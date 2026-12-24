/* global document, getComputedStyle, requestAnimationFrame */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright'

// Exercise real keyboard and mouse focus with a private player profile.
const require = createRequire(import.meta.url)
const profile = mkdtempSync(path.join(os.tmpdir(), 'dopi-player-focus-'))
const music = path.join(profile, '音乐')
mkdirSync(music)
const rate = 8000
const wav = Buffer.alloc(44 + rate * 2 * 30)
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let i = 0; i < rate * 30; i++) {
  const t = i / rate
  wav.writeInt16LE(Math.round((8000 + 5000 * Math.cos(t * 3)) * Math.sin(t * 440 * Math.PI)), 44 + i * 2)
}
for (const name of ['试听 1.wav', '试听 2.wav']) writeFileSync(path.join(music, name), wav)
const entry = path.join(profile, 'player.cjs')
writeFileSync(entry, [
  "const {app}=require('electron')",
  "for(const key of ['appData','userData','sessionData','desktop','home','temp']) app.setPath(key,__dirname)",
  "app.setPath('music'," + JSON.stringify(music) + ")",
  "app.on('browser-window-created',(_,win)=>{win.focus=win.show=()=>{};win.setContentSize(1180,760)})",
  'require(' + JSON.stringify(path.resolve('resources/music-workbench/local-player/process.js')) + ').start({serveMusicPipe:async()=>({close(){}})})',
].join('\n'))
const env = { ...process.env, OXLYC_SETTINGS_DIR:profile }
delete env.ELECTRON_RUN_AS_NODE
const output = path.resolve('.artifacts/music-player-focus')
mkdirSync(output, { recursive:true })
let app
try {
  app = await _electron.launch({ executablePath:require('electron'), env, colorScheme:null, args:[entry, '--mute-audio',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--force-device-scale-factor=1'] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const list = page.locator('#tracks'), wave = page.locator('#waveform')
  const state = target => target.evaluate(el => {
    const host = el.id === 'tracks' ? document.querySelector('.columns') : el.parentElement
    const cue = getComputedStyle(host, '::after')
    return {
      focused:document.activeElement === el,
      keyboard:el.matches(':focus-visible'),
      frame:getComputedStyle(el).outlineStyle,
      cue:cue.content !== 'none' && cue.pointerEvents === 'none' && parseFloat(cue.width) < el.clientWidth / 2,
    }
  })
  const check = async (target, keyboard) => {
    assert.deepEqual(await state(target), { focused:true, keyboard, frame:'none', cue:keyboard })
  }
  const capture = async name => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows()[0].webContents
      return (await contents.capturePage(undefined,{ stayHidden:true, stayAwake:true })).toPNG().toString('base64')
    })
    writeFileSync(path.join(output, name + '.png'), Buffer.from(png,'base64'))
  }
  await page.locator('#file-1').waitFor()
  for (const theme of ['dark', 'light']) {
    await app.evaluate(({ nativeTheme }, value) => { nativeTheme.themeSource = value }, theme)
    await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme)
    await page.locator(theme === 'dark' ? '#file-0' : '#file-1').click()
    await page.waitForFunction(() => document.getElementById('waveform').dataset.state === 'ready' && !document.querySelector('audio').paused)
    await check(list,false)
    await page.keyboard.press('Space')
    await page.waitForFunction(() => document.querySelector('audio').paused)
    await check(list,true)
    assert.equal(await list.locator('[aria-selected=true][aria-current=true]').count(), 1)
    await page.locator('.columns button:visible').last().focus()
    await page.keyboard.press('Tab')
    await check(list,true)
    await capture(theme + '-list')
    await wave.click({ position:{ x:150, y:12 } })
    await check(wave,false)
    await page.waitForFunction(() => !document.querySelector('audio').paused)
    await page.keyboard.press('Space')
    await page.waitForFunction(() => document.querySelector('audio').paused)
    await check(wave,true)
    await page.locator('#help').focus()
    await page.keyboard.press('Tab')
    await check(wave,true)
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    assert.equal(await page.locator('audio').evaluate(el => el.currentTime), 5)
    await capture(theme + '-waveform')
    await page.keyboard.press('Tab')
    assert.equal(await page.locator('#prev').evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid'), true)
  }
  assert.deepEqual(errors, [])
  console.log('PASS: player selection, seeking and keyboard cues without list or waveform frames in both themes')
} finally {
  if (app) await app.close()
  rmSync(profile, { recursive:true, force:true, maxRetries:5 })
}
