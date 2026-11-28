import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { createMusicFavorites } = require('../../resources/music-workbench/music-favorites')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-storage-'))
const dataRoot = path.join(root, 'profile'), musicRoot = path.join(root, '系统音乐'), projectRoot = path.join(root, 'project')
const audio = Buffer.alloc(32044)
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(16000, 28)
audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40)
for (const dir of [dataRoot, musicRoot]) fs.mkdirSync(dir, { recursive: true })
const store = createMusicFavorites(dataRoot), category = store.createCollection('安静'), ids = []
for (const [provider, file, collectionId] of [
  ['pixabay', path.join(projectRoot, '音乐', '收藏音乐', category.name, 'favorite.wav'), category.id],
  ['generated', path.join(dataRoot, 'generated-music', 'generated.wav'), 'generated'],
]) {
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, audio)
  const track = { id: provider, provider, title: provider, duration: 2, filePath: file, bytes: audio.length }
  const item = store.add(track, collectionId); store.complete(item.id, track, provider === 'generated' ? undefined : path.join(projectRoot, '音乐'))
  ids.push(item.id)
}
const entry = path.join(root, 'entry.cjs')
fs.writeFileSync(entry, `const {app,ipcMain}=require('electron');
app.setPath('userData',${JSON.stringify(dataRoot)});app.setPath('sessionData',${JSON.stringify(dataRoot)});app.setPath('music',${JSON.stringify(musicRoot)});
app.on('browser-window-created',(_event,window)=>{window.show=()=>{};window.maximize=()=>{};window.focus=()=>{};window.hide()});
globalThis.oxlycMusicIntegration={credentials(){throw Error('No model calls')}};globalThis.fetch=async()=>{throw Error('No network')};
ipcMain.handle('music:shared-settings',()=>({settings:{}}));ipcMain.handle('music:canvas-context',()=>({colorScheme:'dark'}));
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
  let page = await app.firstWindow()
  await page.waitForFunction(async () => !(await window.musicApp.getStorage()).migration.running)
  assert.deepEqual(await page.evaluate(async () => {
    const storage = await window.musicApp.getStorage()
    return { mode: storage.mode, root: storage.root, updated: storage.migration.updated, failed: storage.migration.failed }
  }), { mode: 'system', root: musicRoot, updated: 2, failed: 0 })
  await page.locator('#storageMenuButton').click()
  assert.equal(await page.locator('#storagePath').innerText(), musicRoot)
  assert.ok((await page.locator('#storageMode').innerText()).includes('系统'))
  const migrated = store.list().items
  assert.equal(path.dirname(store.get(ids[0]).track.filePath), path.join(musicRoot, '收藏音乐', category.name))
  assert.equal(path.dirname(store.get(ids[1]).track.filePath), path.join(musicRoot, 'AI生成'))
  assert.equal(path.dirname(projectRoot), root)
  fs.rmSync(projectRoot, { recursive: true, force: true }) // Disposable fixture only.
  for (const item of migrated) assert.deepEqual(fs.readFileSync(item.track.filePath), audio)
  await app.close()
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
  page = await app.firstWindow()
  await page.waitForFunction(() => typeof favoriteData !== 'undefined' && favoriteData.items.length === 2)
  for (const id of ids) {
    await page.evaluate(async id => { byId('candidatePlayer').muted = true; await playFavorite(favoriteData.items.find(item => item.id === id)) }, id)
    await page.waitForFunction(() => byId('candidatePlayer').readyState >= 2 && byId('musicWaveform').dataset.state === 'ready')
    assert.equal(await page.evaluate(() => byId('candidatePlayer').error), null)
  }
  await page.waitForFunction(async () => !(await window.musicApp.getStorage()).migration.running)
  assert.equal(await page.evaluate(async () => (await window.musicApp.getStorage()).migration.updated), 0)
  console.log(`PASS: startup migration, system path UI, project deletion leaves music, offline restart playback; ${root}`)
} finally { if (app) await app.close() }
