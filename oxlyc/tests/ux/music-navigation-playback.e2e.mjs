import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-navigation-'))
const audio = Buffer.alloc(44 + 8000 * 2 * 40)
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(16000, 28)
audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40)
function track(id, title) {
  const filePath = path.join(temp, `${id}.wav`); writeFileSync(filePath, audio)
  return { id, title, provider: 'pixabay', artist: 'Fixture', duration: 40, filePath, fileUrl: pathToFileURL(filePath).href, sourceUrl: `https://pixabay.com/music/${id}/` }
}
const searches = [track('s1', 'Search One'), track('s2', 'Search Two')]
const searchId = randomUUID()
require('../../resources/music-workbench/search-history').createSearchHistory(temp).save(searchId, {
  id: searchId, createdAt: new Date().toISOString(), provider: 'pixabay', tracks: searches,
  downloads: new Map(searches.map((track, index) => [index, track])), index: 0, sources: [], input: { query: 'piano', previewOnly: true } })
const store = require('../../resources/music-workbench/music-favorites').createMusicFavorites(temp)
const category = store.createCollection('战斗'), empty = store.createCollection('空分类')
const favorites = [track('f1', 'Favorite A'), track('f2', 'Favorite B')].map(track => {
  const item = store.add(track, category.id); store.complete(item.id, track); return item
})
const generated = track('ai', 'Generated music'), entry = path.join(temp, 'entry.cjs')
writeFileSync(entry, `const {app,ipcMain}=require('electron');app.setPath('userData',${JSON.stringify(temp)});app.setPath('sessionData',${JSON.stringify(temp)});
app.setPath('music',${JSON.stringify(temp)});
globalThis.oxlycMusicIntegration={credentials(){throw Error('No external API calls')}};globalThis.fetch=async()=>{throw Error('No network calls')};
ipcMain.handle('music:shared-settings',()=>({settings:{}}));ipcMain.handle('music:canvas-context',()=>({colorScheme:'dark'}));
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
  const page = await app.firstWindow(), errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => typeof currentCandidate !== 'undefined' && currentCandidate && !historyBusy)
  await page.evaluate(() => {
    byId('candidatePlayer').muted = true; byId('player').muted = true; byId('continuousPlayback').checked = false
    window.playbackInterruptions = 0
    for (const id of ['candidatePlayer', 'player']) for (const event of ['pause', 'emptied']) byId(id).addEventListener(event, () => { window.playbackInterruptions++ })
  })
  async function checkNavigation(playerId, mode) {
    const before = await page.evaluate(id => ({ time: byId(id).currentTime, src: byId(id).src, title: byId(id === 'player' ? 'resultName' : 'candidateTitle').textContent, interruptions: window.playbackInterruptions }), playerId)
    for (const button of ['openFavorites', 'openSearchHistory', 'openMusicPlans', 'backToSearchResults', 'directionsTab', 'generateTab', 'searchTab']) {
      await page.locator(`#${button}`).click()
      assert.equal(await page.locator(`#${playerId}`).evaluate(p => p.paused), false, `${button} must not pause`)
      assert.equal(await page.locator('#playbackDock').getAttribute('data-mode'), mode)
      assert.equal(await page.locator('#playbackDock').isVisible(), true)
    }
    const after = await page.evaluate(id => ({ time: byId(id).currentTime, src: byId(id).src, title: byId(id === 'player' ? 'resultName' : 'candidateTitle').textContent, interruptions: window.playbackInterruptions }), playerId)
    assert.equal(after.src, before.src); assert.equal(after.title, before.title)
    assert.equal(after.interruptions, before.interruptions); assert.ok(after.time > before.time)
  }
  await page.locator('#musicPlayToggle').click()
  await page.waitForFunction(() => byId('candidatePlayer').currentTime > .1)
  await checkNavigation('candidatePlayer', 'candidate')
  await page.locator('#openFavorites').click()
  await page.locator('#favoriteSort').selectOption('name-asc')
  await page.locator(`#favoriteCollections [data-collection="${category.id}"]`).click()
  assert.equal(await page.locator('#candidatePlayer').evaluate(p => p.paused), false)
  await page.locator(`#favoriteList [data-favorite-id="${favorites[0].id}"] .music-result-play`).click()
  await page.waitForFunction(id => currentCandidate.favoriteId === id && byId('candidatePlayer').currentTime > .1, favorites[0].id)
  await page.locator(`#favoriteCollections [data-collection="${empty.id}"]`).click()
  assert.equal(await page.locator('#candidatePlayer').evaluate(p => p.paused), false)
  assert.equal(await page.locator('#playbackDock').isVisible(), true)
  await checkNavigation('candidatePlayer', 'candidate')
  await page.locator('#nextCandidate').click()
  await page.waitForFunction(id => currentCandidate.favoriteId === id && !candidateOperation, favorites[1].id)
  assert.equal(await page.locator('#candidateTitle').innerText(), 'Favorite B', 'Transport follows the playing collection, not the visible search')
  await page.locator('#previousCandidate').click()
  await page.waitForFunction(id => currentCandidate.favoriteId === id && !candidateOperation && byId('candidatePlayer').readyState >= 1, favorites[0].id)
  await page.locator('#generateTab').click()
  await page.evaluate(() => { byId('continuousPlayback').checked = true; byId('candidatePlayer').currentTime = byId('candidatePlayer').duration - .05 })
  await page.waitForFunction(id => currentCandidate.favoriteId === id && !candidateOperation && !byId('candidatePlayer').paused, favorites[1].id)
  await page.evaluate(() => { byId('continuousPlayback').checked = false })
  await page.locator('#searchTab').click()
  // Row actions must still target the visible search session while a favorite plays.
  const copy = path.join(temp, 'Search One copy.wav')
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async options => { globalThis.lastSaveName = options.defaultPath; return { canceled: false, filePath } } }, copy)
  await page.locator('#musicResultList .row-save-as').first().click()
  assert.match(await app.evaluate(() => globalThis.lastSaveName), /Search One/)
  assert.equal(await page.locator('#candidateTitle').innerText(), 'Favorite B')
  await page.locator('#musicResultList .music-result-play').first().click()
  await page.waitForFunction(id => currentSearchSession === id && !candidateOperation, searchId)
  assert.equal(await page.locator('#candidateTitle').innerText(), 'Search One')
  await page.evaluate(generated => {
    generatedFilePath = generated.filePath; byId('player').src = generated.fileUrl; byId('player').load()
    byId('resultName').textContent = generated.title; byId('musicResult').classList.remove('hidden'); byId('listenGenerated').classList.remove('hidden')
    document.dispatchEvent(new CustomEvent('music-generated')); showPanel('aiGeneration')
  }, generated)
  assert.equal(await page.locator('#playbackDock').getAttribute('data-mode'), 'candidate', 'A newly available generated track must not replace playing music')
  await page.locator('#listenGenerated').click()
  await page.waitForFunction(() => byId('player').currentTime > .1)
  assert.equal(await page.locator('#candidatePlayer').evaluate(p => p.paused), true)
  await checkNavigation('player', 'generated')
  await page.locator('#musicPlayToggle').click()
  assert.equal(await page.locator('#player').evaluate(p => p.paused), true, 'Explicit pause still works')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, folder: temp, scenarios: ['search and favorites navigation', 'stable favorite queue', 'correct search actions', 'generated playback across tabs', 'explicit switching and pause'] }))
} finally { await app?.close() }
