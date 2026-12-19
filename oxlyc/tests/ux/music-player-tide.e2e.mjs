/* global document, requestAnimationFrame, innerWidth */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright'

// No desktop media, network services or saved preferences are needed.
const require = createRequire(import.meta.url)
const profile = mkdtempSync(path.join(os.tmpdir(), 'dopi-local-tide-'))
const music = path.join(profile, '听音室')
mkdirSync(music)
const rate = 16000
const pcm = Buffer.alloc(44 + rate * 40 * 2)
pcm.write('RIFF'); pcm.writeUInt32LE(pcm.length - 8, 4); pcm.write('WAVEfmt ', 8)
pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22)
pcm.writeUInt32LE(rate, 24); pcm.writeUInt32LE(rate * 2, 28)
pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34)
pcm.write('data', 36); pcm.writeUInt32LE(pcm.length - 44, 40)
for (let i = 0; i < 40 * rate; i++) {
  const t = i / rate
  const tone = Math.sin(2 * Math.PI * t * 110) + .46 * Math.sin(2 * Math.PI * t * 660)
  pcm.writeInt16LE(Math.round(17000 * tone * (.75 + .2 * Math.cos(t * 8))), 44 + 2 * i)
}
writeFileSync(path.join(music, '光潮.wav'), pcm)
const entry = path.join(profile, 'player.cjs')
writeFileSync(entry, [
  "const {app}=require('electron')",
  "for(const key of ['appData','userData','sessionData','desktop','home','temp']) app.setPath(key,__dirname)",
  "app.setPath('music'," + JSON.stringify(music) + ")",
  "app.on('browser-window-created',(_,win)=>{win.focus=win.show=()=>{};win.setContentSize(1180,780)})",
  'require(' + JSON.stringify(path.resolve('resources/music-workbench/local-player/process.js')) + ').start({serveMusicPipe:async()=>({close(){}})})',
].join('\n'))
const env = { ...process.env, OXLYC_SETTINGS_DIR: profile }
delete env.ELECTRON_RUN_AS_NODE
const player = await _electron.launch({ executablePath: require('electron'), env, colorScheme:null,
  args:[entry, '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--force-device-scale-factor=1'] })
const output = path.resolve('.artifacts/music-player-tide')
mkdirSync(output,{recursive:true})
try {
  const page = await player.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(10000)
  const audio = page.locator('#audio'), canvas = page.locator('#waveform')
  const blend = page.locator('#waveBlend')
  // Hidden windows can repaint at 1 Hz. Wait for the actual paint cycle,
  // rather than assuming a fixed sleep is longer than a single frame.
  const paint = () => page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  const shot = async name => {
    const height = await page.locator('.transport').evaluate(el=>Math.ceil(el.getBoundingClientRect().bottom))
    const png = await player.evaluate(async ({ BrowserWindow }, height) => {
      const window = BrowserWindow.getAllWindows()[0]
      const rect = { x:0, y:0, width:window.getContentSize()[0], height }
      return (await window.webContents.capturePage(rect,{ stayHidden:true,stayAwake:true })).toPNG().toString('base64')
    },height)
    writeFileSync(path.join(output,name+'.png'),Buffer.from(png,'base64'))
  }
  // Sample only the opposite half of the plot: neither ruler nor playhead
  // should produce a false positive for the movement of the ribbons.
  const sample = () => canvas.evaluate(node => {
    const left = Math.floor(node.width*.52), top = Math.floor(node.height*.28)
    const w = Math.floor(node.width*.36), h = Math.floor(node.height*.49)
    const data = node.getContext('2d').getImageData(left,top,w,h).data
    let hash = 1, colored = 0, opacity = 0
    for (let i = 0; i < data.length; i += 4) {
      hash = Math.imul(hash^data[i+3],16777619)
      opacity += data[i+3]
      if (data[i+3]>55 && Math.abs(data[i]-data[i+2])>25) colored++
    }
    return { hash, colored, opacity }
  })
  const layout = () => page.evaluate(() =>
    ['#waveform','.transport','#play','.ab','#meter','#volume','main','#browserPane','#tracks'].map(selector => {
      const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect()
      return [x,y,width,height]
    }))
  const sound = () => audio.evaluate(a => [a.currentSrc,a.volume,a.muted,a.playbackRate,a.paused,a.currentTime])
  const dragBlend = async end => {
    const { x,y,width,height } = await blend.boundingBox()
    await page.mouse.move(x+width/2,y+height/2)
    await page.mouse.down()
    await page.mouse.move(x+(end ? width : 0),y+height/2,{steps:6})
    await page.mouse.up()
    assert.equal(await blend.inputValue(),String(end))
    await paint()
  }
  const theme = async value => {
    await player.evaluate(({ nativeTheme },scheme) => { nativeTheme.themeSource=scheme },value)
    await page.waitForFunction(x=>document.documentElement.dataset.theme===x,value,{polling:35})
    await paint()
  }
  await page.locator('#file-0').waitFor()
  await theme('dark')
  await page.locator('#file-0').evaluate(el=>el.click())
  await page.waitForFunction(()=>document.querySelector('#waveform').dataset.state==='ready'
    && document.querySelector('#audio').currentTime>.5,null,{polling:40})
  const palette = await canvas.getAttribute('data-palette')
  assert.ok(['glacier','amber','iris','jade'].includes(palette))
  assert.equal(await blend.inputValue(),'75')
  const geometry = await layout()
  await paint()
  const first = await sample()
  assert.ok(first.colored>150,JSON.stringify(first))
  await paint()
  assert.notEqual((await sample()).hash,first.hash,'the strands move with playback')
  await audio.evaluate(el=>el.pause())
  await paint()
  const paused = await sample()
  await paint()
  assert.deepEqual(await sample(),paused,'pause freezes the entire waveform')
  const pausedSound = await sound()
  await dragBlend(0)
  const envelope = await sample()
  await shot('local-envelope')
  await dragBlend(100)
  const flow = await sample()
  await shot('local-flow')
  // These samples use the same paused song, excluding the ruler and the
  // cursor. Exchanging the two layers must change more than just the thumb.
  assert.ok(envelope.opacity > flow.opacity * 1.25, JSON.stringify({envelope,flow}))
  await blend.press('ArrowLeft')
  assert.equal(await blend.inputValue(),'99')
  await blend.press('Home')
  assert.equal(await blend.inputValue(),'0')
  await blend.press('End')
  assert.equal(await blend.inputValue(),'100')
  await blend.fill('75')
  await paint()
  assert.deepEqual(await sound(),pausedSound,'Adjusting the blend cannot seek, resume or alter the audio')
  assert.deepEqual(await layout(),geometry)
  await theme('light')
  const light = await sample()
  assert.notEqual(light.hash,paused.hash)
  assert.ok(light.colored>150)
  assert.equal(await canvas.getAttribute('data-palette'),palette)
  await shot('local-light')
  await theme('dark')
  await page.emulateMedia({reducedMotion:'reduce'})
  await audio.evaluate(el=>el.play())
  await paint()
  const still = await sample()
  const time = await audio.evaluate(el=>el.currentTime)
  await paint()
  assert.ok(await audio.evaluate(el=>el.currentTime)>time)
  assert.deepEqual(await sample(),still,'reduced motion retains progress without animating the strands')
  await page.emulateMedia({reducedMotion:'no-preference'})
  await audio.evaluate(el=>{el.currentTime=7.7})
  await paint()
  await shot('local-dark')
  const playingSound = await sound()
  await audio.evaluate(a => {
    a.dataset.seeks = '0'
    a.addEventListener('seeking',()=>{ a.dataset.seeks = String(Number(a.dataset.seeks)+1) })
  })
  await dragBlend(0)
  await dragBlend(100)
  const after = await sound()
  assert.equal(await audio.getAttribute('data-seeks'),'0')
  assert.deepEqual(after.slice(0,-1),playingSound.slice(0,-1))
  assert.ok(after.at(-1)>playingSound.at(-1),'Playback continues while dragging')
  await blend.fill('61')
  await audio.evaluate(a=>a.pause())
  await page.locator('#spectrumMode').evaluate(el=>el.click())
  await paint()
  assert.equal(await page.locator('#spectrumMode').getAttribute('aria-pressed'),'true')
  assert.equal(await blend.isVisible(),false)
  assert.deepEqual(await layout(),geometry)
  await page.locator('#waveformMode').evaluate(el=>el.click())
  await paint()
  assert.ok((await sample()).colored>150)
  assert.equal(await blend.inputValue(),'61')
  assert.deepEqual(await layout(),geometry)
  await player.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(700,500))
  await page.waitForFunction(()=>innerWidth===700)
  await page.evaluate(()=>{
    const audio = document.getElementById('audio')
    audio.currentTime = 3
    document.getElementById('setA').click()
    audio.currentTime = 31
    document.getElementById('setB').click()
  })
  const loop = page.locator('#rangeInfo')
  const range = await loop.textContent()
  assert.match(range,/A.*B/)
  for (const language of ['zh','en']) {
    await page.locator('#language').selectOption(language)
    await paint()
    const headerFits = await blend.evaluate(input => {
      const slider = input.getBoundingClientRect()
      const limits = document.getElementById('rangeInfo').getBoundingClientRect()
      const adjust = input.parentElement.getBoundingClientRect()
      const visible = document.elementFromPoint(slider.x+slider.width/2,slider.y+slider.height/2)===input
      const children = [...document.querySelector('header').children].map(el=>el.getBoundingClientRect()).filter(b=>b.width)
      return limits.right<=adjust.left && visible && slider.width>=40 && children.every((r,i)=>r.left>=0 && r.right<=innerWidth &&
        (!i || r.left>=children[i-1].right-1))
    })
    assert.ok(headerFits,'Blend and existing header controls must fit the narrow '+language+' layout')
    assert.match(await blend.getAttribute('aria-valuetext'), /39%.*61%/)
    assert.equal(await loop.textContent(),range)
    await shot('local-small-'+language)
  }
  await page.reload()
  await page.locator('#file-0').click()
  await page.waitForFunction(()=>document.querySelector('#waveform').dataset.state==='ready')
  assert.equal(await blend.inputValue(),'61','Persist the blend across player loads')
  assert.equal(await canvas.getAttribute('data-palette'),palette,'Give a reopened file the same colors')
  assert.deepEqual(errors,[])
  console.log('PASS: local waveform movement, pause, stable palette, waveform/ribbon blend, keyboard, audio isolation, saved preference, narrow layout, themes, reduced motion and spectrum')
} finally {
  await player.close()
  rmSync(profile,{recursive:true,force:true,maxRetries:4})
}
