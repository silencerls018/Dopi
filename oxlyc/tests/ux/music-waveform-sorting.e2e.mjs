import { _electron } from 'playwright'
import { createHash } from 'node:crypto'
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
app.whenReady().then(() => require('electron').session.defaultSession.webRequest.onBeforeRequest(
  {urls:['http://*/*','https://*/*']}, (_,next) => next({cancel:true})))
globalThis.oxlycMusicIntegration={credentials(){throw new Error('No paid or external requests allowed')}};
ipcMain.handle('music:shared-settings',()=>({settings:{analysisApiMode:'general'}}));
ipcMain.handle('music:canvas-context',()=>({colorScheme:'dark'}));
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
const errors = []
const launch = async () => {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry, '--mute-audio'], env })
  const page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message)); await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => typeof favoriteData !== 'undefined' && favoriteData.items.length === 3)
  return page
}
try {
  let page = await launch()
  await page.locator('#openFavorites').click()
  const requests = []
  page.on('request', request => {
    if (['media', 'fetch'].includes(request.resourceType())) requests.push(request.url())
  })
  const favorites = page.locator('#favoritesPage .list-display')
  const palettes = selector => page.locator(selector + ' .result-tide').evaluateAll(nodes => nodes.map(node => node.dataset.palette))
  const favoriteRow = index => `#favoriteList [data-favorite-id="${items[index].id}"]`
  const expectGlass = async (selector, state, expected) => {
    const row = page.locator(`${selector}.selected[data-playback="${state}"][data-glass]`)
    await row.waitFor({ timeout: 5000 })
    assert.equal(await page.locator('.music-result-row[data-playback]').count(), 1, 'Only the selected track carries the playback state')
    const glass = await row.getAttribute('data-glass')
    if (expected) assert.equal(glass, expected, 'A track keeps its glass across transport and list changes')
    else assert.ok(['frost', 'silver', 'crystal'].includes(glass))
    const pane = row.locator('.music-glass')
    assert.equal(await pane.evaluate(el => getComputedStyle(el).pointerEvents), 'none', 'The glass never traps row clicks')
    assert.equal(await row.locator('.song-playback').textContent(), state === 'playing' ? '播放中' : '已暂停')
    assert.equal(await pane.locator('.glass-sheet').isVisible(), state === 'playing')
    const icon = row.locator('.result-play-icon')
    if (state === 'playing') {
      assert.notEqual(await pane.locator('.glass-etch').evaluate(el => getComputedStyle(el).maskImage), 'none', 'The glass highlight needs a valid mask to avoid painting the whole row white')
      const bars = await icon.locator('svg rect').evaluateAll(nodes => nodes.map(node => {
        const box = node.getBoundingClientRect()
        return { x: box.x, width: box.width, height: box.height, y: box.y, radius: node.rx.baseVal.value }
      }))
      assert.equal(bars.length, 2)
      const [left, right] = bars
      assert.ok(left.width > 0 && left.height > left.width && left.radius > 0 && right.radius > 0)
      assert.ok(left.x + left.width < right.x && left.y === right.y && left.height === right.height)
    } else {
      assert.equal(await icon.textContent(), '▷')
      assert.equal(await icon.locator('svg').count(), 0)
    }
    return glass
  }
  assert.equal(await favorites.locator('[data-display=tide]').getAttribute('aria-pressed'), 'true')
  assert.equal(await favorites.locator('[data-colors=multi]').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await palettes('#favoriteList'), ['glacier', 'amber', 'iris'])
  await favorites.locator('[data-display=original]').click()
  assert.equal(await favorites.locator('[data-colors=multi]').isVisible(), false)
  assert.deepEqual(await palettes('#favoriteList'), [])
  await favorites.locator('[data-display=tide]').click()
  await favorites.locator('[data-colors=default]').click()
  assert.deepEqual(await palettes('#favoriteList'), ['default', 'default', 'default'])
  await favorites.locator('[data-colors=multi]').click()
  const swatches = await palettes('#favoriteList')
  assert.equal(new Set(swatches).size, 3)
  assert.equal(await page.locator('#favoriteList canvas, #favoriteList audio').count(), 0, 'Unplayed links must not simulate waveform data')
  assert.equal(await page.locator('#favoriteList .music-result-row[data-glass]').count(), 0)
  assert.deepEqual(requests, [], 'Changing list display must not read or download audio')
  await page.locator('#favoriteCollections [data-collection=default]').click()
  assert.deepEqual(await palettes('#favoriteList'), swatches.slice(0, 2))
  await page.locator('#favoriteCollections [data-collection=all]').click()
  await page.locator('#favoriteSort').selectOption('name-asc')
  assert.deepEqual(await palettes('#favoriteList'), swatches, 'Reassign palettes by visible order')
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
  const firstGlass = await expectGlass(favoriteRow(1), 'playing')
  await page.screenshot({ path: path.join(temp, `playing-${firstGlass}.png`) })
  await page.locator('#candidatePlayer').evaluate(player => { player.pause(); player.muted = true; player.currentTime = 1 })
  await expectGlass(favoriteRow(1), 'paused', firstGlass)
  await page.waitForFunction(() => Number(document.getElementById('musicWaveform').getAttribute('aria-valuenow')) === 1)
  const peaks = await page.locator('#musicWaveformCanvas').evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    // Exclude the faint (<10% alpha) bloom around the cursor and the silk so it is
    // the measured waveform, not its soft shadow, that determines the crest height.
    return [.125, .375, .75].map(position => {
      let count = 0
      for (let x = Math.round(canvas.width * position); x < Math.round(canvas.width * position) + 8; x++)
        for (let y = 0; y < canvas.height; y++) if (pixels[(y * canvas.width + x) * 4 + 3] >= 26) count++
      return count
    })
  })
  assert.ok(peaks[2] > peaks[0] * 2 && peaks[0] > peaks[1] * 2, `Waveform must reflect audio and silence: ${peaks}`)
  const wave = page.locator('#musicWaveform'), box = await wave.boundingBox()
  const silk = page.locator('#musicWaveformCanvas')
  const signature = png => createHash('sha256').update(png).digest('hex')
  const snapshot = () => silk.evaluate(canvas => canvas.toDataURL()).then(signature)
  const paused = await snapshot()
  const activeRow = page.locator('#favoriteList .music-result-row.selected .result-tide canvas')
  const rowSnapshot = () => activeRow.evaluate(canvas => canvas.toDataURL()).then(signature)
  // New canvas backing stores can differ at antialiased edges. Compare the
  // integrated tint, not the exact byte encoding of a newly allocated bitmap.
  const tint = locator => locator.evaluate(canvas => {
    const pixel = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let red = 0, blue = 0
    for (let i = 0; i < pixel.length; i += 4) { red += pixel[i] * pixel[i + 3]; blue += pixel[i + 2] * pixel[i + 3] }
    return red / blue
  })
  const rowTint = () => tint(activeRow)
  const expectMatch = async (row, name) => {
    const dock = page.locator('#playbackDock')
    assert.equal(await dock.getAttribute('data-palette'), name)
    assert.equal(await row.evaluate(el => el.closest('.music-result-row').dataset.palette), name)
    const gradient = el => getComputedStyle(el).backgroundImage
    assert.equal(await page.locator('#musicPlayToggle').evaluate(gradient),
      await row.evaluate(el => getComputedStyle(el.closest('.music-result-row').querySelector('.result-play-icon')).backgroundImage))
    const relative = await tint(row) / await tint(silk)
    assert.ok(Math.abs(relative - 1) < .16, 'Waveform colors in the row and dock must agree: ' + relative)
  }
  const waitForRow = () => page.waitForFunction(() => {
    const canvas = document.querySelector('#favoriteList .music-result-row.selected .result-tide canvas')
    return canvas && canvas.height < 150 && canvas.width && canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(x => x)
  })
  await waitForRow()
  await expectMatch(activeRow, swatches[0])
  const beforeSwitch = requests.length, colorful = await rowTint()
  await favorites.locator('[data-colors=default]').click()
  await waitForRow()
  assert.equal(await page.locator('#playbackDock').getAttribute('data-palette'), 'default')
  assert.notEqual(await snapshot(), paused)
  assert.ok(Math.abs(await rowTint() - colorful) > .05, 'Palette changes apply to real waveform pixels')
  await favorites.locator('[data-display=original]').click()
  assert.equal(await page.locator('#favoriteList .result-tide').count(), 0)
  await expectGlass(favoriteRow(1), 'paused', firstGlass)
  assert.equal(await favorites.locator('[data-colors=multi]').isVisible(), false)
  await favorites.locator('[data-display=tide]').click()
  await favorites.locator('[data-colors=multi]').click()
  await waitForRow()
  assert.ok(Math.abs(await rowTint() - colorful) < .01, 'Returning to tide restores the same tint')
  await expectGlass(favoriteRow(1), 'paused', firstGlass)
  assert.equal(requests.length, beforeSwitch, 'Switching display must reuse the playing song')
  assert.equal(await page.locator('#candidatePlayer').evaluate(a => a.paused && a.currentTime === 1), true)
  await wave.hover({ position: { x: box.width * .77, y: 10 } })
  assert.equal(await wave.locator('.music-seek-time').innerText(), '0:09')
  assert.equal(await snapshot(), paused, 'Mouse hover previews time without advancing the wave')
  await wave.click({ position: { x: box.width * .75, y: 10 } })
  await page.waitForFunction(() => Math.abs(document.getElementById('candidatePlayer').currentTime - 9) < .2)
  await wave.press('Home'); await wave.press('ArrowRight')
  await page.waitForFunction(() => Math.abs(document.getElementById('candidatePlayer').currentTime - 5) < .2)
  await wave.press('Space')
  await page.waitForFunction(() => document.getElementById('musicPlayToggle').getAttribute('aria-label') === '暂停')
  await expectGlass(favoriteRow(1), 'playing', firstGlass)
  await page.locator('#musicPlayToggle').click()
  await page.waitForFunction(() => document.getElementById('candidatePlayer').paused && document.getElementById('musicPlayToggle').getAttribute('aria-label') === '播放')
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
    for (const selector of ['.topbar', '#storageMenuButton', '#favoritesPage', '#favoritesPage [data-colors=multi]', '#favoriteList .result-tide', '#favoriteList .row-save-as', '#playbackDock', '#musicVolumeButton', '.statusbar']) {
      const box = await page.locator(selector).first().boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= viewportWidth + 1, `Long status pushes ${selector} outside ${viewportWidth}px: ${JSON.stringify(box)}`)
    }
    assert.ok(await status.evaluate(element => element.scrollWidth > element.clientWidth), 'Long status should be truncated inside the footer')
    assert.equal(await status.getAttribute('title'), searchError, 'Show the full failure detail on hover')
    await page.screenshot({ path: path.join(temp, 'favorite-list-' + width + '.png') })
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
  // While the cursor is in the silent part, the contours in the final quarter must move
  // independently of the cursor. The same region stays still in reduced motion mode.
  const farEnd = () => silk.evaluate(canvas => {
    const out = document.createElement('canvas')
    out.width = Math.floor(canvas.width / 4); out.height = canvas.height
    out.getContext('2d').drawImage(canvas, out.width - canvas.width, 0)
    return out.toDataURL()
  }).then(signature)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const moving = await farEnd(), movingRow = await rowSnapshot()
  await page.waitForTimeout(230)
  assert.notEqual(await farEnd(), moving, 'Music moves the silk')
  assert.notEqual(await rowSnapshot(), movingRow, 'The selected row follows the dock clock')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // Let Chromium settle the change in compositor mode before comparing two
  // timeupdate paints. Reduced motion doesn't run a requestAnimationFrame loop.
  const nextUpdate = () => page.locator('#candidatePlayer').evaluate(audio => new Promise(resolve => {
    audio.addEventListener('timeupdate', () => resolve(audio.currentTime), { once: true })
  }))
  await nextUpdate()
  const clock = await nextUpdate()
  const still = await farEnd()
  assert.ok(await nextUpdate() > clock, 'Reduced motion does not pause the audio')
  assert.equal(await farEnd(), still, 'Reduced motion freezes the strands but playback continues')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await wave.press('Space')
  await page.locator('#nextCandidate').click()
  await page.waitForFunction(id => currentCandidate?.favoriteId === id && !candidateOperation, items[0].id)
  await page.waitForFunction(() => document.getElementById('musicWaveform').dataset.state === 'ready')
  const secondGlass = await expectGlass(favoriteRow(0), 'playing')
  await page.screenshot({ path: path.join(temp, `playing-${secondGlass}.png`) })
  await page.locator('#candidatePlayer').evaluate(player => player.pause())
  await expectGlass(favoriteRow(0), 'paused', secondGlass)
  assert.equal(await page.locator('#favoriteList .result-tide canvas').count(), 2, 'The previous audition keeps its real, static waveform')
  assert.equal(await page.locator('#favoriteList .music-result-row.selected').getAttribute('data-favorite-id'), items[0].id)
  const sourceOnly = await page.evaluate(() => {
    const previous = favoriteData
    try {
      const link = { id: 'source-only', collectionId: 'default', status: 'linked', track: { provider: 'pixabay', title: '仅来源页' } }
      favoriteData = { ...previous, items: [...previous.items, link] }
      renderFavorites()
      updateCandidateControls()
      syncMusicSelection()
      const button = document.querySelector('#favoriteList [data-favorite-id="source-only"] .music-result-play')
      return [button.disabled, button.querySelector('.result-play-icon').textContent]
    } finally { favoriteData = previous; renderFavorites() }
  })
  assert.deepEqual(sourceOnly, [true, '↗'])
  await waitForRow()
  await expectMatch(activeRow, swatches[1])
  await page.screenshot({ path: path.join(temp, 'favorites-waveform.png') })
  await page.locator('#playbackDock').screenshot({ path: path.join(temp, 'compact-player.png') })
  await page.locator(favoriteRow(2) + ' .music-result-play').click()
  const thirdGlass = await expectGlass(favoriteRow(2), 'playing')
  assert.deepEqual([firstGlass, secondGlass, thirdGlass].sort(), ['crystal', 'frost', 'silver'], 'A shuffle uses every glass style once')
  await page.screenshot({ path: path.join(temp, `playing-${thirdGlass}.png`) })
  await page.locator('#favoriteSort').selectOption('name-desc')
  await expectGlass(favoriteRow(2), 'playing', thirdGlass)
  await page.locator('#favoriteSort').selectOption('name-asc')
  await page.locator(favoriteRow(1) + ' .music-result-play').click()
  await expectGlass(favoriteRow(1), 'playing', firstGlass)
  await page.locator('#musicPlayToggle').click()
  await expectGlass(favoriteRow(1), 'paused', firstGlass)
  // Use the real renderer list with immutable backend indexes.
  await page.evaluate(() => {
    revealSearchWorkspace(); showSearchPage('current'); byId('searchTab').disabled = false
    renderSearchResults({ sessionId: 'fixture-sort', results: [
      { index: 17, provider: 'pixabay', title: 'Z Music', duration: 60, listeningId: 'shared-listening-id' },
      { index: 23, provider: 'chosic', title: 'A Music', duration: 15 },
      { index: 41, provider: 'pixabay', title: 'B Music · End Of Hypnosis (Epic Hybrid Cinematic Trailer Main) · Extended Recording', duration: 0, listeningId: 'shared-listening-id' },
    ] }); showPanel('acquisitionSection')
  })
  await page.locator('#searchSort').selectOption('duration-asc')
  assert.deepEqual(await palettes('#musicResultList'), swatches)
  assert.equal(await page.locator('#musicResultList canvas, #musicResultList audio').count(), 0)
  assert.deepEqual(await page.locator('#musicResultList .music-result-row').evaluateAll(rows => rows.map(row => Number(row.dataset.index))), [23, 17, 41])
  await page.locator('#musicSourceFilters [data-source="pixabay"]').click()
  assert.deepEqual(await palettes('#musicResultList'), swatches.slice(0, 2))
  assert.deepEqual(await page.locator('#musicResultList .music-result-row').evaluateAll(rows => rows.map(row => Number(row.dataset.index))), [17, 41])
  await page.locator('#searchSort').selectOption('name-asc')
  assert.deepEqual(await palettes('#musicResultList'), swatches.slice(0, 2))
  const searchDisplay = page.locator('#musicResults .list-display')
  await searchDisplay.locator('[data-display=original]').click()
  assert.deepEqual(await palettes('#musicResultList'), [])
  await searchDisplay.locator('[data-display=tide]').click()
  await searchDisplay.locator('[data-colors=multi]').click()
  assert.deepEqual(await page.locator('#musicResultList .music-result-row').evaluateAll(rows => rows.map(row => Number(row.dataset.index))), [41, 17])
  await page.evaluate(fileUrl => {
    const track = { ...musicResults.find(item => item.index === 41), fileUrl, license: '测试' }
    renderCandidate({ sessionId: 'fixture-sort', index: 41, total: 3, track }, 'local', false)
  }, pathToFileURL(audioFile).href)
  const searchWave = page.locator('#musicResultList [data-index="41"] .result-tide:has(canvas)')
  await searchWave.waitFor()
  const searchRow = '#musicResultList [data-index="41"]'
  assert.equal(await page.locator(searchRow).getAttribute('data-glass'), null, 'Loading a result without playback does not draw a glass')
  await page.locator('#musicPlayToggle').click()
  const searchGlass = await expectGlass(searchRow, 'playing')
  await page.locator('#musicSourceFilters [data-source="chosic"]').click()
  assert.equal(await page.locator('.music-result-row[data-playback]').count(), 0, 'Filtering out the current result must not mark another song')
  await page.locator('#musicSourceFilters [data-source="pixabay"]').click()
  await expectGlass(searchRow, 'playing', searchGlass)
  assert.equal(await searchWave.getAttribute('data-palette'), swatches[0])
  const longTitle = page.locator('#musicResultList [data-index="41"] .result-track-info strong')
  assert.equal(await longTitle.getAttribute('title'), await longTitle.textContent())
  assert.equal(await page.locator('#candidateTitle').getAttribute('title'), await longTitle.textContent())
  assert.ok(await longTitle.evaluate(el => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth))
  const songRows = await page.locator('#musicResultList .music-result-row').evaluateAll(rows => rows.map(row => {
    const wave = row.querySelector('.result-tide').getBoundingClientRect()
    const icon = row.querySelector('.result-play-icon').getBoundingClientRect()
    return [wave.x, wave.width, wave.y + wave.height / 2 - icon.y - icon.height / 2]
  }))
  assert.ok(songRows.every(([x, width, y]) => x === songRows[0][0] && width > 0 && Math.abs(y) < 1), 'Long titles must not move the waveform')
  await page.locator('#searchSort').selectOption('name-desc')
  await expectGlass(searchRow, 'playing', searchGlass)
  await page.locator('#musicPlayToggle').click()
  await expectGlass(searchRow, 'paused', searchGlass)
  assert.equal(await searchWave.getAttribute('data-palette'), swatches[1], 'Real data follows its track; color follows the row')
  await page.waitForFunction(() => document.querySelector('#musicResultList [data-index="41"] canvas')?.height < 150)
  await expectMatch(searchWave.locator('canvas'), swatches[1])
  assert.equal(await page.locator('#musicResultList canvas').count(), 1, 'Duplicate listening IDs keep separate waveform data')
  await page.locator('#searchSort').selectOption('name-asc')
  await expectGlass(searchRow, 'paused', searchGlass)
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
  assert.equal(await page.locator('#playbackDock').getAttribute('data-palette'), 'default', 'Independent compositions cannot inherit the last candidate palette')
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
  assert.deepEqual(await palettes('#favoriteList'), swatches, 'A saved choice applies to the initial list on restart')
  await page.locator('#openFavorites').click()
  await page.locator('#favoritesPage [data-display=original]').click()
  await page.reload()
  await page.waitForFunction(() => typeof favoriteData !== 'undefined' && favoriteData.items.length === 3)
  assert.equal(await page.locator('#favoritesPage [data-display=original]').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await palettes('#favoriteList'), [], 'Respect explicit original mode across restarts')
  assert.deepEqual(errors, [])
  console.log(`PASS: explicit retry, preserved category/date, sorting/filter/queue/persistence, actual waveform/silence/seek/playback, generated audio, stable three-tab geometry; ${temp}`)
} finally { await app?.close() }
