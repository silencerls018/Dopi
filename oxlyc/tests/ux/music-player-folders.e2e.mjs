/* global document */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright'

const require = createRequire(import.meta.url)
const root = mkdtempSync(path.join(os.tmpdir(), 'dopi-player-tree-'))
const music = path.join(root, '曲库')
const rain = path.join(music, '雨声')
const wind = path.join(music, '风声')
const forest = path.join(rain, '森林')
const hiddenRoot = path.join(music, '.unused')
const hiddenChild = path.join(rain, '.drafts')
const entry = path.join(root, 'player.cjs')
const playerDir = path.resolve('resources/music-workbench/local-player')
const env = { ...process.env, OXLYC_SETTINGS_DIR: root }
delete env.ELECTRON_RUN_AS_NODE
delete env.OXLYC_MUSIC_PROCESS

function prepareFixture() {
  mkdirSync(wind, { recursive:true })
  mkdirSync(forest, { recursive:true })
  mkdirSync(hiddenRoot)
  mkdirSync(hiddenChild)
  const rate = 8000
  const wave = Buffer.alloc(44 + rate * 2 * 90)
  wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8)
  wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22)
  wave.writeUInt32LE(rate, 24); wave.writeUInt32LE(rate * 2, 28)
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34)
  wave.write('data', 36); wave.writeUInt32LE(wave.length - 44, 40)
  for (let i = 44; i < wave.length; i += 2) wave.writeInt16LE(Math.round(4000 * Math.sin(i / 8)), i)
  for (const [folder,name] of [[music,'开场'],[wind,'风铃'],[rain,'01 小雨'],[rain,'02 大雨'],[forest,'松林']]) {
    writeFileSync(path.join(folder,name+'.wav'),wave)
  }
  // Keep real file enumeration, playback and IPC inside the fixture. Present
  // only the ancestors of the fixture above it, without enumerating a real drive.
  writeFileSync(entry,`
const { app, dialog, shell } = require('electron')
globalThis.destructivePrompt = false
dialog.showMessageBox = async () => { globalThis.destructivePrompt=true; return {response:0} }
shell.trashItem = async () => { throw new Error('Unexpected trash request') }
const path = require('node:path')
const music = ${JSON.stringify(music)}
const drive = path.parse(music).root
globalThis.folderReads = 0
for (const key of ['appData','userData','sessionData','desktop','home','temp']) app.setPath(key,__dirname)
app.setPath('music',music)
const library = require(${JSON.stringify(path.join(playerDir,'library.js'))})
const create = library.createLibrary
library.createLibrary = options => {
  const lib = create(options)
  const inside = dir => dir === music || dir.startsWith(music+path.sep)
  return {
    ...lib,
    roots:async () => [{name:'Music',path:music},{name:'Desktop',path:__dirname},{name:drive === '/' ? '/' : drive.slice(0,2),path:drive}],
    driveLabels:async () => ({}),
    branches:async (dir,hidden) => {
      if (inside(dir)) return lib.branches(dir,hidden)
      const next = path.relative(dir,music).split(path.sep)[0]
      if (!next || next === '..' || path.isAbsolute(next)) throw new Error('Outside test tree')
      return [{name:next,path:path.join(dir,next),hasChildren:true}]
    },
    list:async (dir,options) => {
      if (!inside(dir)) throw new Error('Outside test music directory')
      globalThis.folderReads++
      return lib.list(dir,options)
    },
  }
}
app.on('browser-window-created',(_,win)=>{ win.show = win.focus = () => {} })
require(${JSON.stringify(path.join(playerDir,'process.js'))}).start({serveMusicPipe:async () => ({close(){}})})
`)
}

let player, page
const errors = []
async function start() {
  player = await _electron.launch({ executablePath:require('electron'), args:[entry,'--mute-audio'],env })
  page = await player.firstWindow({ timeout:12000 })
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
}
const selector = dir => 'button.dir-name[title='+JSON.stringify(dir)+']'
const name = dir => page.locator('#folders '+selector(dir))
const arrow = dir => page.locator('#folders .folder').filter({ has:page.locator(selector(dir)) }).last().locator('button.expand').first()
const bookmark = dir => page.locator('#bookmarks '+selector(dir))
async function selected(dir, ...tracks) {
  await page.locator('#folders '+selector(dir)+'[aria-current=true]').waitFor()
  await page.waitForFunction(expected => {
    const rows = Array.from(document.querySelectorAll('#rows .track'), row => row.dataset.name)
    return rows.length === expected.length && expected.every(track => rows.includes(track))
  },tracks.map(t => t+'.wav'),{polling:50})
}
async function expand(dir,child) {
  if (await name(child).isVisible()) {
    await arrow(dir).click()
    await name(child).waitFor({state:'hidden'})
  }
  await arrow(dir).click()
  await name(child).waitFor()
}

try {
  prepareFixture()
  await start()
  await selected(music,'开场')
  await name(path.parse(music).root).waitFor()
  await name(root).waitFor()
  const hint = page.locator('#scanHint')
  assert.ok(await hint.isVisible())
  assert.match(await hint.textContent(),/Alt\s*\+\s*单击\s*扫描子目录/)
  assert.match(await hint.getAttribute('title'),/所有子目录/)
  await name(music).click()
  await name(rain).waitFor()
  assert.equal(await name(forest).isVisible(),false,'single-click opens exactly one level')
  assert.equal(await name(hiddenRoot).isVisible(),false)
  await selected(music,'开场')
  await name(rain).click()
  await name(forest).waitFor()
  await selected(rain,'01 小雨','02 大雨')
  assert.equal(await name(hiddenChild).isVisible(),false)
  await arrow(rain).click()
  await name(forest).waitFor({state:'hidden'})
  await name(rain).click()
  await name(forest).waitFor()
  await name(music).click()
  await selected(music,'开场')
  assert.ok(await name(forest).isVisible(),'revisiting the parent keeps expanded descendants')
  await expand(music,rain)
  await expand(rain,forest)
  await selected(music,'开场')
  await name(wind).click()
  await selected(wind,'风铃')
  assert.equal(await page.locator('#audio').getAttribute('src'),null,'browsing does not autoplay')
  assert.ok(await name(forest).isVisible(),'expanded sibling stays open')
  await name(wind).focus()
  await page.keyboard.press('Control+h')
  await name(hiddenRoot).waitFor()
  await name(hiddenChild).waitFor()
  assert.ok(await name(wind).evaluate(el => el === document.activeElement))
  await page.keyboard.press('Control+h')
  await name(hiddenRoot).waitFor({state:'detached'})
  await name(hiddenChild).waitFor({state:'detached'})
  await selected(wind,'风铃')
  const reads = await player.evaluate(() => globalThis.folderReads)
  await name(rain).dblclick()
  await selected(rain,'01 小雨','02 大雨')
  await page.waitForFunction(() => !document.getElementById('audio').paused &&
    document.getElementById('trackTitle').textContent === '01 小雨.wav',null,{polling:50})
  assert.equal(await player.evaluate(() => globalThis.folderReads),reads+1,'double-click reads the folder only once')
  await name(wind).click()
  await selected(wind,'风铃')
  await page.locator('#folders .folder.play-path '+selector(rain)).waitFor()
  assert.equal(await page.locator('#trackTitle').textContent(),'01 小雨.wav')
  assert.equal(await page.locator('#audio').evaluate(audio => audio.paused),false)
  await name(wind).focus()
  await page.keyboard.press('Alt+ArrowLeft')
  await selected(rain,'01 小雨','02 大雨')
  await page.keyboard.press('Alt+ArrowRight')
  await selected(wind,'风铃')
  await name(wind).focus()
  await page.keyboard.press('Backspace')
  await selected(music,'开场')
  await name(rain).click({modifiers:['Alt']})
  await selected(rain,'01 小雨','02 大雨','松林')
  await name(rain).click()
  await selected(rain,'01 小雨','02 大雨')
  assert.ok(await name(forest).isVisible())
  if (!await name(forest).isVisible()) await expand(rain,forest)
  await name(forest).click()
  await selected(forest,'松林')
  await page.locator('#bookmark').click()
  await bookmark(forest).waitFor()
  await player.close()
  player = null
  await start()
  await selected(forest,'松林')
  await name(music).waitFor()
  await name(rain).waitFor()
  await bookmark(forest).waitFor()
  await name(music).click()
  await selected(music,'开场')
  await bookmark(forest).click()
  await selected(forest,'松林')
  await bookmark(forest).focus()
  await page.keyboard.press('F2')
  await page.locator('#fileName').fill('常用环境音')
  await page.keyboard.press('Enter')
  await bookmark(forest).filter({hasText:'常用环境音'}).waitFor()
  await bookmark(forest).focus()
  await page.keyboard.press('Delete')
  await bookmark(forest).waitFor({state:'detached'})
  assert.equal(await player.evaluate(() => globalThis.destructivePrompt),false)
  assert.ok(existsSync(path.join(forest,'松林.wav')))
  await selected(forest,'松林')
  await name(forest).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await selected(rain,'01 小雨','02 大雨')
  await page.keyboard.press('ArrowLeft')
  await name(forest).waitFor({state:'hidden'})
  await page.keyboard.press('ArrowRight')
  await name(forest).waitFor()
  await selected(rain,'01 小雨','02 大雨')
  assert.deepEqual(errors,[])
  console.log('PASS: partial tree, independent expansion, browsing, double-click playback, playing path, history, parent, recursive scan, bookmarks and restart')
} finally {
  if (player) await player.close()
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
