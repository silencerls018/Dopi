import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-stream-')), entry = path.join(root, 'entry.cjs')
writeFileSync(entry, `
const { app, ipcMain, session } = require('electron');
app.setPath('userData', ${JSON.stringify(root)}); app.setPath('sessionData', ${JSON.stringify(root)});
require('node:fs').mkdirSync(${JSON.stringify(path.join(root, '音乐'))}, {recursive:true}); app.setPath('music', ${JSON.stringify(path.join(root, '音乐'))});
globalThis.oxlycMusicIntegration = { storageContext: async () => ({projectId:'project',projectDir:${JSON.stringify(path.join(root, 'project'))}}), credentials: kind => kind === 'freesound' ? {apiKey:''} : {apiKey:'fixture',model:'fixture',endpoint:'https://analysis.fixture/v1/chat/completions',protocol:'openai-compatible'} };
ipcMain.handle('music:shared-settings',()=>({settings:{analysisApiMode:'general'}}));
ipcMain.handle('music:canvas-context',()=>({colorScheme:'dark'}));
const audio = Buffer.alloc(44 + 16000 * 60); audio.write('RIFF'); audio.writeUInt32LE(audio.length-8,4); audio.write('WAVEfmt ',8); audio.writeUInt32LE(16,16); audio.writeUInt16LE(1,20); audio.writeUInt16LE(1,22); audio.writeUInt32LE(8000,24); audio.writeUInt32LE(16000,28); audio.writeUInt16LE(2,32); audio.writeUInt16LE(16,34); audio.write('data',36); audio.writeUInt32LE(audio.length-44,40);
const track = (id,provider) => ({id,provider,title:id+' Piano',artist:'Fixture',duration:60,audioUrl:'https://fixture.test/'+id+'.mp3'});
const audioResponse = async () => new Response(audio,{headers:{'Content-Type':'audio/wav'}});
require.cache[require.resolve(${JSON.stringify(path.resolve('resources/music-workbench/pixabay-browser.js'))})] = {exports:{createPixabayBrowser:()=>({ search:async()=>[track('Early','pixabay')],fetchAudio:audioResponse })}};
require.cache[require.resolve(${JSON.stringify(path.resolve('resources/music-workbench/free-music-browsers.js'))})] = {exports:{createFreeMusicBrowsers:()=>({
 chosic:{search:async()=>{await new Promise(resolve=>{globalThis.releaseSlow=resolve});return [track('Late','chosic')]},fetchAudio:audioResponse},
 audionautix:{search:async()=>[],fetchAudio:audioResponse}
})}};
globalThis.modelCalls = 0;
globalThis.fetch = async (url, options) => {
 if(!String(url).startsWith('https://analysis.fixture')) return new Response('Unavailable',{status:503});
 globalThis.modelCalls++;
 const text=JSON.parse(options.body).messages[1].content;
 let value;
 if(text.includes('只输出一个检索计划')) value={intent:'piano',queries:['piano'],exclude:[]};
 else { await new Promise(resolve=>{globalThis.releaseRanking=resolve}); value={candidates:[{id:require(${JSON.stringify(path.resolve('resources/music-workbench/music-finder.js'))}).trackKey(track('Late','chosic')),score:90,suitable:true,reason:'Piano metadata',cautions:[]}]}; }
 return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
};
app.whenReady().then(()=>session.fromPartition('persist:music-public').protocol.handle('https',()=>Response.json([])));
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))});
`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
  const page = await app.firstWindow(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.locator('#script').fill('piano'); await page.locator('#directSearch').click()
  await page.locator('#searchAdvancedOptions > summary').click()
  await page.locator('#smartSearchEnabled').check()
  await page.locator('#searchMinDuration').fill('1'); await page.locator('#searchMaxDuration').fill('120')
  await page.evaluate(() => { document.getElementById('continuousPlayback').checked = false; document.getElementById('candidatePlayer').muted = true })
  await page.locator('#startAutoSearch').click()
  await page.locator('#musicResultList .music-result-row').waitFor()
  assert.equal(await page.locator('#startAutoSearch').isDisabled(), true, 'The first result arrives while another source is still blocked')
  assert.match(await page.locator('#musicResultCount').innerText(), /继续搜索/)
  await page.locator('#musicResultList .music-result-play').first().click()
  await page.waitForFunction(() => currentCandidate?.title === 'Early Piano' && !candidateOperation && !document.getElementById('candidatePlayer').paused)
  const playback = await page.evaluate(() => ({ session: currentSearchSession, index: candidateIndex, url: document.getElementById('candidatePlayer').src }))
  await page.locator('#musicSourceFilters [data-source="pixabay"]').click()
  await app.evaluate(async () => { while (!globalThis.releaseSlow) await new Promise(resolve => setTimeout(resolve, 10)); globalThis.releaseSlow() })
  await page.waitForFunction(() => musicResults.length === 2)
  assert.equal(await page.locator('#musicResultList .music-result-row').count(), 1, 'Late results preserve the selected source filter')
  assert.equal(await page.locator('#startAutoSearch').isDisabled(), true, 'Both sources are visible before model ranking completes')
  await app.evaluate(async () => { while (!globalThis.releaseRanking) await new Promise(resolve => setTimeout(resolve, 10)); globalThis.releaseRanking() })
  await page.waitForFunction(() => !document.getElementById('startAutoSearch').disabled)
  assert.deepEqual(await page.evaluate(() => musicResults.map(track => [track.title,track.index])), [['Late Piano',1],['Early Piano',0]], 'Final recommendations keep their order without changing playback IDs')
  assert.deepEqual(await page.evaluate(() => ({ session: currentSearchSession, index: candidateIndex, url: document.getElementById('candidatePlayer').src })), playback)
  assert.equal(await page.locator('#candidatePlayer').evaluate(audio => audio.paused), false, 'Completion must not stop playback')
  await page.screenshot({ path: path.join(root, 'streaming-playback.png') })
  // Favorites use the captured project and the user-defined category name, with no default subfolder.
  const first = await page.evaluate(() => window.musicApp.addFavorite({sessionId:browsedSearchSession,index:0}))
  assert.equal(first.ok, true)
  assert.equal(path.dirname(first.item.track.filePath), path.join(root, '音乐', '收藏音乐'))
  const category = await page.evaluate(() => window.musicApp.createFavoriteCollection({name:'安静场景'}))
  const move = await page.evaluate(({id,collectionId}) => window.musicApp.moveFavorite({id,collectionId}), {id:first.item.id,collectionId:category.collection.id})
  assert.equal(move.ok, true)
  const favorite = JSON.parse(readFileSync(path.join(root,'music-favorites.json'),'utf8')).items[0]
  assert.equal(path.dirname(favorite.track.filePath), path.join(root, '音乐', '收藏音乐', '安静场景'))
  assert.equal(existsSync(favorite.track.filePath), true)
  assert.deepEqual(errors, [])
  console.log('PASS: source batches and pre-ranking results are playable; final update preserves audio/filter/index; category folders match;',root)
} finally { await app?.close() }
