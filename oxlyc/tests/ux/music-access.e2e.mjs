import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const require = createRequire(import.meta.url)
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-verification-')), entry = path.join(temp, 'entry.cjs')
const id = randomUUID()
const verificationHtml = `<html><head><title>Security Verification</title></head><body><button onclick="fetch('/verified').then(()=>{document.title='Track';document.body.innerHTML='Verified'})">完成模拟验证</button></body></html>`
const tracks = [1, 2, 3].map(id => ({ id: String(id), provider: 'pixabay', title: `Verification track ${id}`, artist: 'Fixture', duration: 6,
  sourceUrl: `https://pixabay.com/music/fixture-${id}/`, audioUrl: `https://cdn.pixabay.com/audio/${id}.mp3` }))
require('../../resources/music-workbench/search-history').createSearchHistory(temp).save(id, { id, createdAt: new Date().toISOString(),
  provider: 'pixabay', tracks, downloads: new Map(), index: -1, sources: [], input: { query: 'fixture', previewOnly: true } })
writeFileSync(entry, `
const {app,ipcMain,session}=require('electron');
app.setPath('userData',${JSON.stringify(temp)});app.setPath('sessionData',${JSON.stringify(temp)});
app.setPath('music',${JSON.stringify(temp)});
globalThis.oxlycMusicIntegration={credentials(){throw Error('No model/API calls allowed')}};
ipcMain.handle('music:shared-settings',()=>({settings:{}}));ipcMain.handle('music:canvas-context',()=>({colorScheme:'dark'}));
globalThis.verified=false;globalThis.sourceVisits=0;
app.whenReady().then(()=>{
 const audio=Buffer.alloc(44+8000*2*6);audio.write('RIFF');audio.writeUInt32LE(audio.length-8,4);audio.write('WAVEfmt ',8);audio.writeUInt32LE(16,16);audio.writeUInt16LE(1,20);audio.writeUInt16LE(1,22);audio.writeUInt32LE(8000,24);audio.writeUInt32LE(16000,28);audio.writeUInt16LE(2,32);audio.writeUInt16LE(16,34);audio.write('data',36);audio.writeUInt32LE(audio.length-44,40);
 session.fromPartition('persist:music-pixabay').protocol.handle('https',request=>{
  const url=new URL(request.url);
  if(url.hostname==='cdn.pixabay.com') {
   if(url.pathname.endsWith('/3.mp3'))return new Response('gone',{status:404});
   if(!globalThis.verified)return new Response('<html>Verification required</html>',{status:403,headers:{'Content-Type':'text/html','cf-mitigated':'challenge'}});
   return new Response(audio,{headers:{'Content-Type':'audio/wav'}});
  }
  if(url.pathname==='/verified'){globalThis.verified=true;return new Response('ok')}
  globalThis.sourceVisits++;
  return new Response(${JSON.stringify(verificationHtml)},{headers:{'Content-Type':'text/html; charset=utf-8'}});
 });
});
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))});
`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
  const page = await app.firstWindow({ timeout: 20000 }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForFunction(() => typeof currentSearchSession !== 'undefined' && currentSearchSession && !historyBusy)
  await page.evaluate(() => { document.getElementById('candidatePlayer').muted = true; document.getElementById('continuousPlayback').checked = false })
  let popupPromise = app.waitForEvent('window', { timeout: 15000 })
  await page.locator('#musicResultList .music-result-play').nth(0).click()
  let popup = await popupPromise
  await popup.getByRole('button', { name: '完成模拟验证' }).waitFor()
  await page.waitForFunction(() => document.getElementById('prefetchStatus').textContent.includes('需要安全验证'))
  // A bookmark can be saved even while the source requires playback verification.
  await page.locator('#favoriteCandidate').click()
  await page.waitForFunction(() => favoriteData.items[0]?.status === 'linked')
  assert.equal(await page.evaluate(() => favoriteData.items[0].track.filePath), undefined)
  assert.equal((await app.windows()).length, 2)
  await popup.screenshot({ path: path.join(temp, 'verification-window.png') })
  await popup.getByRole('button', { name: '完成模拟验证' }).click()
  await page.waitForFunction(() => !document.getElementById('candidatePlayer').paused && document.getElementById('candidatePlayer').currentTime > 0.1)
  assert.equal((await app.windows()).length, 1)
  assert.equal(await app.evaluate(() => globalThis.sourceVisits), 1)
  await page.locator('#candidatePlayer').evaluate(audio => audio.pause())
  // A second track needs verification again. Closing the popup must not crash,
  // and pressing the same play button must start a fresh request/window.
  await app.evaluate(() => { globalThis.verified = false })
  popupPromise = app.waitForEvent('window', { timeout: 15000 })
  await page.locator('#musicResultList .music-result-play').nth(1).click()
  popup = await popupPromise; await popup.getByRole('button', { name: '完成模拟验证' }).waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('https://pixabay.com/')).close())
  await page.waitForFunction(() => Boolean(document.getElementById('candidatePlayer').error))
  assert.equal((await app.windows()).length, 1)
  popupPromise = app.waitForEvent('window', { timeout: 15000 })
  await page.locator('#musicPlayToggle').click()
  popup = await popupPromise; await popup.getByRole('button', { name: '完成模拟验证' }).click()
  await page.waitForFunction(() => document.getElementById('candidatePlayer').currentTime > 0.1)
  assert.equal((await app.windows()).length, 1)
  await page.locator('#candidatePlayer').evaluate(audio => audio.pause())
  const visits = await app.evaluate(() => globalThis.sourceVisits)
  await page.locator('#musicResultList .music-result-play').nth(2).click()
  await page.waitForFunction(() => Boolean(document.getElementById('candidatePlayer').error))
  assert.equal(await app.evaluate(() => globalThis.sourceVisits), visits, '404 must not trigger a verification popup')
  assert.equal((await app.windows()).length, 1)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, scenarios: ['popup then resume', 'bookmark during verification', 'close and retry', '404 without popup'], folder: temp }))
} finally { await app?.close() }
