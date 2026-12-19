/* global document, window */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron } from 'playwright'

// Real Chromium mouse gestures, local files, player and sandboxed preload.
// Capture only the final OS handoff so this test never drags onto a user's desktop.
const require = createRequire(import.meta.url)
const root = mkdtempSync(path.join(os.tmpdir(), 'dopi-drag-track-'))
const music = path.join(root, '测试曲目')
mkdirSync(music)
const original = path.join(music, '01 风铃.wav')
const converted = path.join(music, '02 雨声.wave')
const pcm = Buffer.alloc(16000 * 2 * 12 + 44)
pcm.write('RIFF'); pcm.writeUInt32LE(pcm.length - 8, 4); pcm.write('WAVEfmt ', 8)
pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22)
pcm.writeUInt32LE(16000, 24); pcm.writeUInt32LE(32000, 28)
pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34)
pcm.write('data', 36); pcm.writeUInt32LE(pcm.length - 44, 40)
for (let i = 44; i < pcm.length; i += 2) pcm.writeInt16LE(Math.round(9000 * Math.sin(i / 20)), i)
writeFileSync(original, pcm)
writeFileSync(converted, pcm)
const entry = path.join(root, 'main.cjs')
writeFileSync(entry, `
const {app,Menu,dialog,shell}=require('electron')
for(const key of ['appData','userData','sessionData','desktop','home','temp']) app.setPath(key,__dirname)
app.setPath('music', ${JSON.stringify(music)})
globalThis.audit=[]
globalThis.actions=[]
Menu.prototype.popup=function({callback}){
  const flatten=m=>m.items.flatMap(item=>item.submenu?flatten(item.submenu):[item])
  const entries=flatten(this)
  globalThis.actions.push(entries.map(item=>item.id))
  const item=entries.find(entry=>entry.id===globalThis.choice)
  if(item?.enabled) item.click()
  callback()
}
shell.showItemInFolder=file=>globalThis.revealed=file
shell.trashItem=async file=>{ globalThis.trashed=file }
dialog.showMessageBox=async (_,info)=>{
  globalThis.confirmation=info
  return {response:globalThis.confirmTrash?1:0}
}
dialog.showSaveDialog=async ()=>({filePath:require('node:path').join(__dirname,'test.m3u8')})
app.on('browser-window-created',(_,win)=>{
  win.show=win.focus=()=>{}
  win.webContents.startDrag=({ file, files, icon })=>globalThis.audit.push({ file:files || file, icon: !icon.isEmpty() })
})
require(${JSON.stringify(path.resolve('resources/music-workbench/local-player/process.js'))}).start({
  serveMusicPipe: async () => ({close(){}})
})
`)
const env = { ...process.env, OXLYC_SETTINGS_DIR: root }
delete env.ELECTRON_RUN_AS_NODE
const player = await _electron.launch({ executablePath: require('electron'), args: [entry, '--mute-audio'], env })
try {
  const page = await player.firstWindow()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const row = name => page.locator('.track').filter({ hasText: path.basename(name) })
  const audio = page.locator('#audio')
  const wave = page.locator('#waveform')
  const time = () => audio.evaluate(a => a.currentTime)
  const audit = () => player.evaluate(() => globalThis.audit)
  const drag = async (el, fromX, toX, dy, offsetY, button = 'left') => {
    const box = await el.boundingBox()
    const y = box.y + (offsetY ?? box.height / 2)
    await page.mouse.move(box.x + box.width * fromX, y)
    await page.mouse.down({button})
    await page.mouse.move(box.x + box.width * toX, y + dy, { steps: 6 })
    await page.mouse.up({button})
    // Await a roundtrip on the same bridge before inspecting the drag log.
    await page.evaluate(() => window.localPlayer.roots())
  }
  await row(original).waitFor()
  await drag(row(converted), .22, .55, -80)
  assert.deepEqual(await audit(), [{ file: converted, icon: true }])
  assert.equal(await audio.getAttribute('src'), null, 'dragging an unplayed row does not play it')
  await row(original).click()
  await page.waitForFunction(() => document.querySelector('#waveform').dataset.state === 'ready' && !document.querySelector('#audio').paused)
  await page.locator('#play').click()
  await page.waitForFunction(() => document.querySelector('#audio').paused)
  const hit = async (x, button = 'left', y) => {
    const box = await wave.boundingBox()
    await page.mouse.click(box.x + box.width * x, box.y + (y ?? box.height / 2), {button})
  }
  const pauseAfterSeek = async seconds => {
    // Inspect the first frame without waiting for the hidden window to repaint.
    const result = await page.evaluate(() => {
      const audio = document.getElementById('audio')
      const state = {playing:!audio.paused, time:audio.currentTime}
      if (state.playing) document.getElementById('play').click()
      return state
    })
    assert.ok(result.playing,'clicking a paused track starts it immediately')
    assert.ok(Math.abs(result.time - seconds) < .3, 'expected playback at ' + seconds + ', got ' + result.time)
  }
  await hit(.5)
  await pauseAfterSeek(6)
  const beforeDrag = await time()
  await drag(wave, .2, .8, 0)
  assert.deepEqual((await audit()).map(item => item.file), [converted, original])
  assert.ok(Math.abs(await time() - beforeDrag) < .05, 'file drag must not seek')
  assert.equal(await audio.evaluate(a => a.paused), true)
  await hit(.15,'left',8)
  await pauseAfterSeek(1.8)
  await drag(wave, .1, .3, 0, 8)
  await pauseAfterSeek(3.6)
  const rangeInfo = page.locator('#rangeInfo')
  await hit(.6,'right')
  assert.match(await rangeInfo.textContent(),/^A[^B]+$/)
  await hit(.25,'right')
  assert.match(await rangeInfo.textContent(),/A.*B/)
  assert.ok(Math.abs(await time() - 3) < .15,'right-click loop accepts reversed endpoints')
  await hit(.45,'right')
  assert.equal(await rangeInfo.textContent(),'','third right-click clears the loop')
  await drag(wave, .2, .5, 0, undefined, 'right')
  const rightLoop = await rangeInfo.textContent()
  assert.match(rightLoop,/A.*B/)
  assert.ok(Math.abs(await time() - 2.4) < .15)
  await hit(.45)
  assert.equal(await rangeInfo.textContent(),rightLoop,'seeking inside keeps the loop')
  await page.waitForFunction(() => {
    const audio = document.getElementById('audio')
    return !audio.paused && audio.currentTime >= 2.3 && audio.currentTime < 4.5
  }, null, {polling:50})
  await hit(.75)
  await pauseAfterSeek(9)
  assert.equal(await rangeInfo.textContent(),'','seeking outside exits the loop')
  assert.deepEqual(await player.evaluate(() => globalThis.actions),[],'no file menu on the waveform')
  const suppressed = await wave.evaluate(el => !el.dispatchEvent(new window.MouseEvent('contextmenu',{bubbles:true,cancelable:true})))
  assert.ok(suppressed,'the browser context menu is suppressed too')
  await page.keyboard.down('Shift')
  await drag(wave, .25, .6, 0)
  await page.keyboard.up('Shift')
  assert.ok(Math.abs(await time() - 3) < .15)
  await drag(wave, .25, .35, 0)
  assert.ok(Math.abs(await time() - 4.2) < .15, 'loop start handle remains draggable')
  assert.equal((await audit()).length, 2)
  const range = await rangeInfo.textContent()
  assert.match(range, /A.*B/)
  await drag(wave, .85, .85, 90)
  assert.equal(await rangeInfo.textContent(), range, 'drag outside loop preserves it')
  await page.locator('#search').fill('雨声')
  await drag(row(converted), .2, .2, -80)
  assert.ok((await page.locator('#trackTitle').textContent()).includes('风铃'))
  assert.equal(await audio.evaluate(a => a.paused), true)
  await row(converted).click()
  await page.waitForFunction(() => document.querySelector('#audio').src.endsWith('.flac') && !document.querySelector('#audio').paused)
  await drag(wave, .55, .2, 45)
  assert.deepEqual((await audit()).map(item => item.file), [converted, original, original, converted, converted])
  assert.equal(await audio.evaluate(a => a.paused), false)
  assert.deepEqual(readFileSync(original), pcm)
  assert.deepEqual(readFileSync(converted), pcm)
  renameSync(original, original + '.bak')
  for (const bad of [original, 'https://example.invalid/test.mp3', entry, music]) {
    assert.equal(await page.evaluate(file => window.localPlayer.dragFile(file), bad), false)
  }
  assert.equal((await audit()).length, 5)
  renameSync(original + '.bak', original)
  await page.locator('#search').fill('')
  await page.locator('#tracks').focus()
  const right = async (element,choice) => {
    const n = await player.evaluate((_,id) => {
      globalThis.choice = id
      return globalThis.actions.length
    },choice)
    await element.click({button:'right'})
    await page.evaluate(() => window.localPlayer.roots())
    const ids = await player.evaluate((_,i) => globalThis.actions[i],n)
    assert.ok(ids?.includes(choice),choice + ' missing in ' + ids)
    return ids
  }
  const menu = await right(row(original),'reveal')
  for (const op of ['play','cut','copy','paste','copy-name','copy-path','copy-to','move-to','rename','remove',
    'trash','save-list','save-selected','rescan','properties','column-2']) assert.ok(menu.includes(op),op)
  assert.equal(await player.evaluate(() => globalThis.revealed),original)
  assert.equal(await page.locator('#trackTitle').textContent(),path.basename(converted))
  await row(converted).click({modifiers:['Control']})
  assert.equal(await page.locator('.track[aria-selected=true]').count(),2)
  await drag(row(original),.15,.25,-45)
  assert.deepEqual((await audit()).at(-1).file,[original,converted])
  const multi = await right(row(original),'remove')
  assert.ok(!multi.includes('rename'))
  await page.locator('#empty').waitFor()
  assert.deepEqual(readFileSync(original),pcm)
  assert.deepEqual(readFileSync(converted),pcm)
  assert.equal(await audio.getAttribute('src'),null)
  await page.keyboard.press('Control+z')
  await row(original).waitFor()
  await right(row(original),'trash')
  const warning = await player.evaluate(() => globalThis.confirmation)
  assert.equal(warning.defaultId,0)
  assert.match(warning.detail,/01 /)
  assert.ok(!warning.detail.includes('02 '))
  assert.equal(await player.evaluate(() => globalThis.trashed),undefined)
  await right(row(original),'save-list')
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('操作完成'))
  assert.equal(readFileSync(path.join(root,'test.m3u8'),'utf8'),'#EXTM3U\r\n'+original+'\r\n'+converted+'\r\n')
  await right(page.locator('.columns'),'column-2')
  await page.locator('[data-sort=ext]').waitFor({state:'hidden'})
  await right(page.locator('.columns'),'columns-reset')
  await page.locator('[data-sort=ext]').waitFor()
  await row(original).click()
  await page.waitForFunction(() => document.querySelector('#waveform').dataset.state === 'ready')
  await drag(page.locator('#trackTitle'),.15,.35,55)
  assert.equal((await audit()).at(-1).file,original)
  await right(page.locator('#trackTitle'),'rename')
  await page.locator('#fileName').fill('改名测试')
  await page.keyboard.press('Enter')
  const renamed = path.join(music,'改名测试.wav')
  await row(renamed).waitFor()
  assert.deepEqual(readFileSync(renamed),pcm)
  await drag(wave,.3,.7,0)
  assert.equal((await audit()).at(-1).file,renamed)
  await page.locator('#search').fill('改名测试')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  assert.equal(await page.locator('#search').inputValue(),'')
  assert.equal(await player.evaluate(() => globalThis.trashed),undefined)
  await player.evaluate(() => { globalThis.confirmTrash=true })
  await right(row(converted),'trash')
  await page.waitForFunction(() => document.querySelectorAll('.track[aria-selected=true]').length === 0)
  assert.equal(await player.evaluate(() => globalThis.trashed),converted)
  assert.equal(await page.locator('#trackTitle').textContent(),path.basename(renamed))
  await page.locator('#tracks').focus()
  await page.keyboard.press('F7')
  await page.locator('#fileName').fill('测试目录')
  await page.keyboard.press('Enter')
  const folder = page.locator('#folders button').filter({hasText:'测试目录'})
  await folder.waitFor()
  await row(converted).click()
  await page.waitForFunction(() => document.querySelector('#audio').src.endsWith('.flac') && !document.querySelector('#audio').paused)
  await row(renamed).click({modifiers:['Control']})
  await audio.evaluate(a => a.dispatchEvent(new Event('ended')))
  assert.equal(await page.locator('.track[aria-selected=true]').count(),2)
  await page.locator('#prev').click()
  await right(folder,'browse')
  await page.locator('#empty').waitFor()
  await page.locator('#next').click()
  await page.waitForFunction(() => document.querySelector('#trackTitle').textContent === '改名测试.wav')
  await drag(wave,.2,.3,60)
  assert.equal((await audit()).at(-1).file,renamed)
  const outside = await right(page.locator('#trackTitle'),'reveal')
  assert.ok(!outside.includes('paste') && !outside.includes('remove'))
  await page.locator('#trackTitle').click()
  await row(renamed).waitFor()
  await page.locator('#tracks').focus()
  await page.keyboard.press('F2')
  await page.locator('#nameDialog').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('#nameDialog').waitFor({state:'hidden'})
  assert.deepEqual(readFileSync(renamed),pcm)
  assert.deepEqual(errors, [])
  console.log('PASS: native drag handoff, click to play, scrub, right-click and drag loops, multi-selection, file menus, undo, export, rename, trash confirmation and input safety')
} finally {
  await player.close()
  rmSync(root,{recursive:true,force:true,maxRetries:4})
}
