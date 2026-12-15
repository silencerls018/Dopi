import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-waveform-'))
const audioFile = path.join(temp, 'test.wav'), sampleRate = 8000, seconds = 12
const audio = Buffer.alloc(44 + sampleRate * seconds * 2)
audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(sampleRate, 24); audio.writeUInt32LE(sampleRate * 2, 28)
audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(audio.length - 44, 40)
for (let i = 0; i < sampleRate * seconds; i++) {
  const second = i / sampleRate, amplitude = second < 3 ? .2 : second < 6 ? 0 : .8
  audio.writeInt16LE(Math.round(Math.sin(i / sampleRate * Math.PI * 440 * 2) * 32767 * amplitude), 44 + i * 2)
}
writeFileSync(audioFile, audio)
const { createMusicFavorites } = require('../../resources/music-workbench/music-favorites')
const store = createMusicFavorites(temp), category = store.createCollection('战斗类')
const tracks = ['B Music 10', 'A Music 2', 'C Music 1'].map((title, index) => ({ id: String(index), provider: 'local', title, duration: seconds, filePath: audioFile, fileUrl: pathToFileURL(audioFile).href }))
const items = tracks.map((track, index) => store.add(track, index === 0 ? category.id : 'default'))
store.fail(items[0].id, 'The operation was aborted')
store.complete(items[1].id, tracks[1]); store.complete(items[2].id, tracks[2])
const entry = path.join(temp, 'entry.cjs')
writeFileSync(entry, `const {app,ipcMain}=require('electron');
app.setPath('userData',${JSON.stringify(temp)});app.setPath('sessionData',${JSON.stringify(temp)});
app.setPath('music',${JSON.stringify(temp)});
globalThis.oxlycMusicIntegration={credentials(){throw new Error('No paid or external requests allowed')}};
ipcMain.handle('music:shared-settings',()=>({settings:{analysisApiMode:'general'}}));
ipcMain.handle('music:canvas-context',()=>({colorScheme:'dark'}));
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
const errors = []
const launch = async () => {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
  const page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message)); await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => favoriteData.items.length === 3)
  return page
}
try {
  let page = await launch()
  await page.locator('#openFavorites').click()
  await page.locator('#favoriteSort').selectOption('name-asc')
  assert.deepEqual(await page.locator('#favoriteList .result-track-info strong').allTextContents(), ['A Music 2', 'B Music 10', 'C Music 1'])
  const retry = page.locator(`#favoriteList [data-favorite-id="${items[0].id}"] .row-retry-download`)
  assert.equal(await retry.innerText(), '重新检查文件')
  const created = store.get(items[0].id).createdAt
  await retry.click()
  await page.waitForFunction(id => favoriteData.items.find(item => item.id === id)?.status === 'ready', items[0].id)
  assert.equal(await retry.count(), 0)
  const downloaded = store.get(items[0].id)
  assert.equal(downloaded.collectionId, category.id); assert.equal(downloaded.createdAt, created)
  assert.deepEqual(readFileSync(downloaded.track.filePath), audio)
  await page.locator('#favoriteList .music-result-play').first().click()
  await page.waitForFunction(() => document.getElementById('musicWaveform').dataset.state === 'ready')
  await page.locator('#candidatePlayer').evaluate(player => { player.pause(); player.muted = true; player.currentTime = 1 })
  const peaks = await page.locator('#musicWaveformCanvas').evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    return [.125, .375, .75].map(position => {
      let count = 0
      for (let x = Math.round(canvas.width * position); x < Math.round(canvas.width * position) + 8; x++)
        for (let y = 0; y < canvas.height; y++) if (pixels[(y * canvas.width + x) * 4 + 3]) count++
      return count
    })
  })
  assert.ok(peaks[2] > peaks[0] * 2 && peaks[0] > peaks[1] * 2, `Waveform must reflect audio and silence: ${peaks}`)
  const wave = page.locator('#musicWaveform'), box = await wave.boundingBox()
  await wave.click({ position: { x: box.width * .75, y: 10 } })
  await page.waitForFunction(() => Math.abs(document.getElementById('candidatePlayer').currentTime - 9) < .2)
  await wave.press('Home'); await wave.press('ArrowRight')
  await page.waitForFunction(() => Math.abs(document.getElementById('candidatePlayer').currentTime - 5) < .2)
  await wave.press('Space')
  await page.locator('#musicPlayToggle').click()
  await page.waitForFunction(() => document.getElementById('candidatePlayer').paused)
  assert.equal(await page.locator('#musicPlayToggle').getAttribute('aria-label'), '播放')
  assert.equal(await page.locator('#candidatePlayer').isVisible(), false, 'Only the waveform is visible as the progress control')
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.controls), false)
  const dockHeight = (await page.locator('#playbackDock').boundingBox()).height
  assert.ok(dockHeight < 110, `Desktop player is compact: ${dockHeight}`)

  const searchError = [
    'Pixabay: Pixabay 页面无法连接，请检查网络后重试。',
    'Incompetech: The operation was aborted',
    'Chosic: Chosic 搜索或网站验证超时，请检查网络并重新搜索。',
    'Freesound: 请在主软件「设置 → 音乐」打开 Freesound 官网，申请免费的 API Key 并粘贴到设置中。',
  ].join('；')
  const status = page.locator('#status')
  const initialStatus = await status.evaluate(element => ({ text: element.textContent, tone: element.classList[1] }))
  const initialSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  await page.evaluate(message => setStatus(message, 'error'), searchError)
  for (const width of [1280, 960, 480]) {
    const viewportWidth = await app.evaluate(({ BrowserWindow }, width) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setSize(width, 800)
      return window.getContentSize()[0]
    }, width)
    await page.waitForFunction(width => innerWidth === width, viewportWidth)
    for (const selector of ['.topbar', '#storageMenuButton', '#favoritesPage', '#favoriteList .row-save-as', '#playbackDock', '#musicVolumeButton', '.statusbar']) {
      const box = await page.locator(selector).first().boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= viewportWidth + 1, `Long status pushes ${selector} outside ${viewportWidth}px: ${JSON.stringify(box)}`)
    }
    assert.ok(await status.evaluate(element => element.scrollWidth > element.clientWidth), 'Long status should be truncated inside the footer')
    assert.equal(await status.getAttribute('title'), searchError, 'Show the full failure detail on hover')
  }
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), initialSize)
  await page.evaluate(({ text, tone }) => setStatus(text, tone), initialStatus)

  await page.locator('#musicVolumeButton').click()
  await page.locator('#musicVolume').fill('0.35')
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.volume), .35)
  await page.locator('#musicMute').click()
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.muted), true)
  await page.locator('#musicMute').click()
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.muted), false)
  await page.locator('#musicPlaybackRate').selectOption('1.5')
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.playbackRate), 1.5)
  await page.locator('#musicPlaybackRate').selectOption('1')
  await page.locator('#musicVolumeButton').click()
  await page.locator('#musicPlayToggle').click()
  await page.waitForFunction(() => Number(document.getElementById('musicWaveform').getAttribute('aria-valuenow')) > 5.2)
  await wave.press('Space')
  await page.locator('#nextCandidate').click()
  await page.waitForFunction(id => currentCandidate?.favoriteId === id && !candidateOperation, items[0].id)
  await page.waitForFunction(() => document.getElementById('musicWaveform').dataset.state === 'ready')
  await page.locator('#candidatePlayer').evaluate(player => player.pause())
  await page.screenshot({ path: path.join(temp, 'favorites-waveform.png') })
  await page.locator('#playbackDock').screenshot({ path: path.join(temp, 'compact-player.png') })
  // Use the real renderer list with immutable backend indexes.
  await page.evaluate(() => {
    revealSearchWorkspace(); showSearchPage('current'); byId('searchTab').disabled = false
    renderSearchResults({ sessionId: 'fixture-sort', results: [
      { index: 17, provider: 'pixabay', title: 'Z Music', duration: 60 },
      { index: 23, provider: 'chosic', title: 'A Music', duration: 15 },
      { index: 41, provider: 'pixabay', title: 'B Music', duration: 0 },
    ] }); showPanel('acquisitionSection')
  })
  await page.locator('#searchSort').selectOption('duration-asc')
  assert.deepEqual(await page.locator('#musicResultList .music-result-row').evaluateAll(rows => rows.map(row => Number(row.dataset.index))), [23, 17, 41])
  await page.locator('#musicSourceFilters [data-source="pixabay"]').click()
  assert.deepEqual(await page.locator('#musicResultList .music-result-row').evaluateAll(rows => rows.map(row => Number(row.dataset.index))), [17, 41])
  await page.locator('#searchSort').selectOption('name-asc')
  assert.deepEqual(await page.locator('#musicResultList .music-result-row').evaluateAll(rows => rows.map(row => Number(row.dataset.index))), [41, 17])
  // Stable outer frame across all three tabs at both desktop and narrow sizes.
  for (const width of [1280, 480]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 800), width)
    let expected
    for (const id of ['searchTab', 'directionsTab', 'generateTab']) {
      await page.locator(`#${id}`).click()
      const measured = await page.evaluate(() => ['.topbar', '.workspace', '.result-panel', '.workspace-tabs'].map(selector => {
        const box = document.querySelector(selector).getBoundingClientRect(); return [box.x, box.y, box.width, box.height]
      }))
      if (expected) measured.flat().forEach((value, index) => assert.ok(Math.abs(value - expected.flat()[index]) < 1, `Frame moves: ${width} ${id}`))
      expected = measured
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.screenshot({ path: path.join(temp, `${width}-${id}.png`) })
    }
  }
  // Generated music uses exactly the same progress/seek surface.
  await page.evaluate(({ filePath, fileUrl }) => {
    generatedFilePath = filePath; byId('player').src = fileUrl; byId('player').load(); byId('musicResult').classList.remove('hidden')
    byId('resultName').textContent = 'AI 生成配乐'; document.dispatchEvent(new CustomEvent('music-generated')); showPanel('aiGeneration')
  }, { filePath: audioFile, fileUrl: pathToFileURL(audioFile).href })
  await page.waitForFunction(() => document.getElementById('playbackDock').dataset.mode === 'generated' && document.getElementById('musicWaveform').dataset.state === 'ready')
  await wave.press('Home'); await wave.press('ArrowRight')
  await page.waitForFunction(() => Math.abs(document.getElementById('player').currentTime - 5) < .2)
  await page.locator('#musicPlayToggle').click()
  await page.waitForFunction(() => !document.getElementById('player').paused)
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.paused), true)
  assert.equal(await page.locator('#nextCandidate').isDisabled(), true)
  await page.locator('#musicPlayToggle').click()
  assert.equal(await page.locator('#player').evaluate(player => player.controls), false)
  await page.evaluate(async id => {
    const result = await window.musicApp.playFavorite({ id, collectionId: 'all' })
    renderCandidate(result, result.track.provider, false)
  }, items[1].id)
  for (const width of [1280, 480]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 800), width)
    const activeFrames = []
    for (const id of ['searchTab', 'directionsTab', 'generateTab']) {
      await page.locator(`#${id}`).click()
      activeFrames.push(await page.locator('.workspace').boundingBox())
      assert.equal(await page.locator('.unified-transport:visible').count(), 1)
      assert.equal(await page.locator('audio[controls]:visible').count(), 0)
      const playerBox = await page.locator('#playbackDock').boundingBox()
      assert.ok(playerBox.height < (width > 1000 ? 72 : 116), `Compact player height: ${width}, ${playerBox.height}`)
      if (width === 1280 && id === 'searchTab') await page.screenshot({ path: path.join(temp, 'compact-player-desktop.png') })
      if (width === 480 && id === 'generateTab') await page.screenshot({ path: path.join(temp, 'compact-player-narrow.png') })
    }
    assert.ok(Math.max(...activeFrames.map(box => box.height)) - Math.min(...activeFrames.map(box => box.height)) < 1, `Playing frame moves: ${JSON.stringify(activeFrames)}`)
  }
  await app.close(); app = null; page = await launch()
  assert.equal(await page.locator('#searchSort').inputValue(), 'name-asc')
  assert.equal(await page.locator('#favoriteSort').inputValue(), 'name-asc')
  assert.deepEqual(errors, [])
  console.log(`PASS: explicit retry, preserved category/date, sorting/filter/queue/persistence, actual waveform/silence/seek/playback, generated audio, stable three-tab geometry; ${temp}`)
} finally { await app?.close() }
