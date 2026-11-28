import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const live = process.argv.includes('--live')
const dataChallenge = process.argv.includes('--data-challenge')
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-pixabay-e2e-'))
const entry = path.join(temp, 'entry.cjs')
const source = path.resolve('resources/music-workbench/main.js')
writeFileSync(entry, `
const { app, ipcMain } = require('electron')
${live ? '' : "app.on('browser-window-created', (_event, window) => { window.show = () => {}; window.focus = () => {}; window.maximize = () => {}; window.hide() })"}
app.setPath('userData', ${JSON.stringify(temp)})
app.setPath('music', ${JSON.stringify(temp)})
app.setPath('sessionData', ${JSON.stringify(temp)})
globalThis.oxlycMusicIntegration = {
  credentials() { throw new Error('This search test must not use model or paid API credentials') },
  captureTarget: async () => ({ projectId: 'fixture', canvasId: 'fixture' }),
  importMusic: async () => ({ imported: true, canvasName: 'Fixture' }),
}
ipcMain.handle('music:shared-settings', () => ({ settings: { analysisApiMode: 'general' } }))
ipcMain.handle('music:canvas-context', () => ({ colorScheme: 'dark' }))
require(${JSON.stringify(source)})
`)
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env, timeout: 30000 })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  if (!live) await app.evaluate(({ session }, dataChallenge) => {
    const audio = Buffer.alloc(44 + 16000 * 3)
    audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8)
    audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22)
    audio.writeUInt32LE(8000, 24); audio.writeUInt32LE(16000, 28); audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34)
    audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40)
    let dataVerified = false
    session.fromPartition('persist:music-pixabay').protocol.handle('https', request => {
      const url = new URL(request.url)
      if (url.pathname === '/fixture-verify') { dataVerified = true; return new Response('ok') }
      if (url.hostname === 'cdn.pixabay.com') return new Response(audio, { headers: { 'Content-Type': 'audio/wav' } })
      if (dataChallenge && url.pathname.startsWith('/bootstrap/') && !dataVerified) {
        return new Response(`<html><head><title>请稍候…</title></head><body>正在进行安全验证<button onclick="fetch('/fixture-verify', {method:'POST'}).then(() => location.reload())">完成测试验证</button><script>history.replaceState({}, '', location.pathname + '?__cf_chl_rt_tk=fixture')</script></body></html>`, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'cf-mitigated': 'challenge' } })
      }
      if (url.pathname.startsWith('/bootstrap/')) return Response.json({ page: { results: [1, 2].map(id => ({
        id, name: `Cinematic ${id}`, user: { username: 'Fixture' }, duration: 3,
        href: `/music/cinematic-${id}/`, tagList: [['instrumental', '/music/search/instrumental/']],
        sources: { src: `https://cdn.pixabay.com/audio/${id}.mp3` },
      })) } })
      if (dataChallenge) {
        dataVerified = false
        return new Response(`<html><head><title>Cinematic music</title></head><body><script>window.__BOOTSTRAP_URL__='/bootstrap/abc123.json'</script></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      }
      return new Response(`<html><head><title>Just a moment...</title></head><body><button onclick="window.__BOOTSTRAP_URL__='/bootstrap/abc123.json';document.title='Cinematic music'">完成测试验证</button></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    })
  }, dataChallenge)
  await page.locator('#script').fill('cinematic')
  await page.locator('#directSearch').click()
  await page.locator('#searchAdvancedOptions > summary').click()
  await page.locator('#smartSearchEnabled').uncheck()
  await page.locator('input[name="searchProvider"][value="pixabay"]').check()
  await page.locator('#searchMinDuration').fill('1')
  await page.locator('#searchMaxDuration').fill('300')
  await page.locator('#searchInstrumental').check()
  await page.evaluate(() => {
    document.getElementById('continuousPlayback').checked = false
    document.getElementById('candidatePlayer').muted = true
  })
  const sourceWindow = app.waitForEvent('window')
  await page.locator('#startAutoSearch').click()
  assert.equal(await page.locator('#searchDialog').isVisible(), false, 'Starting a valid search closes its options automatically')
  const browser = await sourceWindow
  if (!live) {
    await browser.getByRole('button', { name: '完成测试验证' }).waitFor()
    await page.waitForFunction(() => /需要网站验证|音乐数据请求被网站拦截/.test(document.getElementById('backgroundSearchText').textContent))
    await browser.getByRole('button', { name: '完成测试验证' }).click()
  }
  await page.waitForFunction(() => !document.getElementById('musicResults').classList.contains('hidden') || document.getElementById('searchDialogStatus').classList.contains('error'), undefined, { timeout: 140000 })
  await page.locator('#musicResultList .music-result-play').first().click()
  await page.waitForFunction(() => currentCandidate && !candidateOperation)
  assert.equal(await page.locator('#candidateCard').isVisible(), true, await page.locator('#searchDialogStatus').innerText())
  const first = await page.evaluate(() => ({ track: currentCandidate, total: candidateTotal }))
  assert.equal(first.track.provider, 'pixabay')
  assert.ok(first.total > 0)
  assert.match(first.track.sourceUrl, /^https:\/\/pixabay.com\/music\//)
  assert.equal(first.track.preview, true)
  await page.locator('#candidatePlayer').evaluate(async audio => { audio.muted = true; await audio.play() })
  await page.waitForFunction(() => document.getElementById('candidatePlayer').currentTime > 0.15)
  await page.locator('#candidatePlayer').evaluate(audio => audio.pause())
  assert.ok(await page.locator('#candidatePlayer').evaluate(audio => Number.isFinite(audio.duration) && audio.duration > 0))
  if (first.total > 1) {
    await page.locator('#nextCandidate').click()
    await page.waitForFunction(id => currentCandidate.id !== id, first.track.id)
  }
  await page.locator('#candidatePlayer').evaluate(audio => audio.pause())
  const second = await page.evaluate(() => ({ title: currentCandidate.title, sourceUrl: currentCandidate.sourceUrl }))
  assert.equal((await app.windows()).length, 1)
  await page.screenshot({ path: path.join(temp, 'music-results.png'), timeout: 10000 })
  if (!live) {
    await page.locator('#openAutoSearch').click()
    const verification = app.waitForEvent('window')
    await page.locator('#startAutoSearch').click()
    const verificationPage = await verification
    await page.waitForFunction(() => /需要网站验证|音乐数据请求被网站拦截/.test(document.getElementById('backgroundSearchText').textContent))
    const verificationClosed = verificationPage.waitForEvent('close')
    await page.locator('#cancelBackgroundSearch').click()
    await page.waitForFunction(() => !document.getElementById('startAutoSearch').disabled)
    await verificationClosed
    assert.equal((await app.windows()).length, 1)
    // Close the native verification window itself, rather than cancelling from
    // the owner. Its webContents getter is invalid by the time 'closed' fires.
    await page.locator('#openAutoSearch').click()
    const closingVerification = app.waitForEvent('window')
    await page.locator('#startAutoSearch').click()
    await closingVerification
    await page.waitForFunction(() => /需要网站验证|音乐数据请求被网站拦截/.test(document.getElementById('backgroundSearchText').textContent))
    await app.evaluate(({ BrowserWindow }) => {
      const source = BrowserWindow.getAllWindows().find(window => window.webContents.getURL().startsWith('https://pixabay.com/'))
      if (!source) throw new Error('Verification window missing')
      source.close()
    })
    await page.waitForFunction(() => !document.getElementById('startAutoSearch').disabled)
    assert.equal((await app.windows()).length, 1)
  }
  assert.deepEqual(errors, [])
  const evidence = { mode: live ? 'live Pixabay search and audio' : dataChallenge ? 'simulated data HTTP 403 verification' : 'simulated verification', total: first.total, first: first.track.title, second, screenshot: path.join(temp, 'music-results.png') }
  writeFileSync(path.join(temp, 'evidence.json'), JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify(evidence))
} finally { await app?.close() }
