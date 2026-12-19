import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const root = path.resolve('resources/music-workbench/src')
const output = path.resolve('.artifacts/music-workbench-layout')
mkdirSync(output, { recursive: true })
const wav = Buffer.alloc(44 + 16000 * 20)
wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
for (let i = 0; i < (wav.length - 44) / 2; i++) {
  const second = i / 8000
  const hz = Math.floor(second * 2) % 2 ? 1200 : 150
  const volume = second >= 4 && second < 6 ? 0 : 0.35
  wav.writeInt16LE(Math.round(Math.sin(i / 8000 * Math.PI * 2 * hz) * 32767 * volume), 44 + i * 2)
}
const server = createServer((req, res) => {
  if (req.url.startsWith('/fixture.wav')) {
    res.setHeader('Content-Type', 'audio/wav')
    res.setHeader('Accept-Ranges', 'bytes')
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Math.min(Number(range[2]), wav.length - 1) : wav.length - 1
    if (range) { res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${wav.length}`) }
    res.setHeader('Content-Length', end - start + 1)
    res.end(wav.subarray(start, end + 1)); return
  }
  const filename = req.url === '/' ? 'index.html' : req.url.slice(1)
  const shared = ['local-player/ui/lightTide.mjs', 'local-player/ui/strip.mjs', 'local-player/player-icon.svg']
  if (shared.includes(filename) || ['tideStudio.css', 'music-glass.css', 'music-glass.js'].includes(filename)) {
    res.setHeader('Content-Type', filename.endsWith('.svg') ? 'image/svg+xml' : filename.endsWith('.css') ? 'text/css' : 'text/javascript')
    res.end(readFileSync(path.join(root, shared.includes(filename) ? '..' : '.', filename)))
    return
  }
  if (!['index.html', 'styles.css', 'workspace-layout.css', 'model-selection.js', 'waveform.js', 'music-sort.js', 'app.js', 'listening.js', 'search-results.js', 'search-history.js', 'music-plans.js', 'favorites.js', 'creative-favorites.js', 'favorite-sync-access.js', 'favorite-link-sync.js', 'integration.js', 'brief.js', 'matrix.js', 'query-notes.js', 'spectrum.js', 'workflow-ui.js', 'player-dock.js', 'local-player.js'].includes(filename)) { res.writeHead(404).end(); return }
  res.setHeader('Content-Type', filename.endsWith('.js') ? 'text/javascript' : filename.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8')
  res.end(readFileSync(path.join(root, filename)))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    const analysis = {
      title: '雨后的车站', story_summary: '一次迟来的重逢，从陌生的距离，走向平静的理解。', subtext: '那些没有说出口的话，在停顿里慢慢得到回应。',
      target_duration_seconds: 60, emotional_arc: ['克制', '试探', '释然'],
      beat_map: [{ start_second: 0, end_second: 20, plot_truth: '情绪从安静开始。', music_requirement: '稀疏的音符，让对白保持清晰。' }],
      concept_options: ['留白的钢琴', '缓慢的弦乐', '雨中的微光'].map((name, index) => ({
        name, emotional_hook: ['把迟疑留在音符之间', '让情绪在暗处慢慢生长', '给重逢一束温柔的光'][index], fit_reason: '从克制到释然，用轻柔而有呼吸感的旋律承接情绪，不抢走人物的声音。',
        audio_direction: { genre_style: ['极简钢琴', '室内弦乐', '氛围电子'][index], mood: '温柔 · 克制', bpm: 72 + index * 6, key: 'D minor', instruments: ['钢琴', '柔和铺底'], energy_arc: '从安静到舒展' },
        search_queries: ['minimal emotional piano', 'gentle cinematic ambient', 'quiet reunion'], search_query_notes: ['极简、抒情的钢琴配乐', '轻柔而有电影感的氛围音乐', '安静的重逢氛围'], generation_prompt: 'A restrained cinematic instrumental. Sparse piano notes and warm textures, growing gently toward a quiet resolution. Leave room for dialogue.', force_instrumental: true,
      })),
    }
    let index = 0
    const track = () => ({ filePath: `/fixture-${index}.wav`, fileUrl: `/fixture.wav?index=${index}`, title: index ? 'After the Rain' : 'A Quiet Return', artist: 'Studio Library', duration: 20, bytes: 2400000, license: '测试素材 · 来源及授权说明随音乐保留', sourceUrl: 'https://freesound.org/s/1/' })
    const candidate = () => ({ ok: true, sessionId: 'session', index, total: 6, track: track() })
    window.audit = { imports: [], queued: false, prefetches: [], nextCalls: 0, listened: [] }
    const canvas = () => window.audit.queued ? { imported: false, queued: true } : { imported: true, queued: false, canvasName: '第一场 · 车站' }
    window.musicApp = {
      listeningHistory: async () => ({ ok: true, entries: {} }),
      markListened: async input => { window.audit.listened.push(input); return { ok: true, id: input.favoriteId || `candidate-${input.index}`, listenedAt: new Date().toISOString() } },
      getStorage: async () => ({ root: window.audit.storage || 'C:\\Music\\OXLYC' }),
      chooseStorage: async () => {
        if (window.audit.cancelStorage) return { ok: false, canceled: true }
        if (window.audit.failStorage) return { ok: false, error: '测试目录不可写' }
        window.audit.storage = 'D:\\我的音乐'
        return { ok: true, storage: { root: window.audit.storage } }
      },
      openStorage: async () => { window.audit.openedStorage = true; return { ok: true } },
      canvasContext: async () => ({ colorScheme: window.audit.theme || 'light' }),
      sharedSettings: async () => ({ settings: { analysisApiMode: 'general' }, generalApi: { model: 'deepseek-chat' }, hasElevenLabsApiKey: window.audit.musicKey !== false }),
      onCanvasStatus: () => () => {},
      onAnalysisProgress: callback => { window.audit.analysisProgress = callback; return () => {} },
      cancelSearch: async () => { window.audit.cancelCalls = (window.audit.cancelCalls || 0) + 1; return { ok: true } },
      listSkills: async () => ({ ok: true, skills: [{ name: '音乐分析依据', content: '测试用分析依据。' }] }),
      analyzeScript: async (input) => {
        window.audit.lastInput = input
        if (window.audit.failAnalysis) throw new Error('测试连接失败')
        if (input.script === '英雄登场') return { ok: true, analysis: { ...analysis, title: '英雄登场', input_kind: 'brief', subtext: '用清晰主题和逐渐增强的节奏建立力量感。', emotional_arc: ['蓄势', '登场', '昂扬'], concept_options: analysis.concept_options.map((item, index) => ({ ...item, name: ['庄重的英雄主题', '热血的节奏推进', '克制的力量感'][index], emotional_hook: '让音乐的能量从蓄势走向展开', fit_reason: '以主题、节奏和配器层次回应英雄登场的需求。', audio_direction: { ...item.audio_direction, genre_style: '管弦乐', mood: '昂扬', bpm: 110, instruments: ['铜管', '弦乐', '打击乐'] } })), story_summary: '为英雄的出现建立庄重、有力量的音乐氛围。', assumptions: ['未提供剧情，以下时间结构为配乐建议。'], constraint_notes: [], research: { status: 'found', sources: [{ id: 'recording-1', title: 'Main Title', artist: 'Fixture composer', album: 'Hero score', url: 'https://music.apple.com/us/album/fixture/1', application: '可借鉴主题逐步展开的能量结构。' }] } } }
        return { ok: true, analysis }
      }, autoSearch: async input => { window.audit.searchInput = input; index = 0; return candidate() },
      prefetchNext: async input => { window.audit.prefetches.push(input); return { ok: true, index: input.index + 1 } },
      previousCandidate: async () => { index = 0; return candidate() }, nextCandidate: async () => {
        window.audit.nextCalls++
        if (window.audit.delayNext) await new Promise(resolve => { window.audit.finishNext = resolve })
        index++; return candidate()
      },
      adoptCandidate: async () => { window.audit.imports.push(track()); return { ok: true, track: track(), canvas: canvas() } },
      adoptFile: async (track) => { window.audit.imports.push(track); return { ok: true, canvas: canvas() } },
      chooseLibrary: async () => ({ ok: true, tracks: [
        { name: '本地配乐.wav', filePath: '/local.wav', fileUrl: '/fixture.wav' },
        { name: '雨后的车站.wav', filePath: '/local2.wav', fileUrl: '/fixture.wav?library=2' },
      ] }),
      generate: async input => { window.audit.generationInput = input; if (window.audit.delayGeneration) await new Promise(resolve => { window.audit.finishGeneration = resolve }); return { ok: true, filePath: '/generated.wav', fileUrl: '/fixture.wav', bytes: 1500000, favoriteId: '111111111111111111111111' } },
      openSource: async () => {}, openSearch: async () => {}, canvasMenu: async () => {}, saveAs: async () => ({ canceled: true }), showFile: async () => {},
    }
  })
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  // At this width the direct-search label wraps inside the scrollable ideas pane.
  await page.setViewportSize({ width: 533, height: 373 })
  const directSearch = page.getByRole('button', { name: /用输入的关键词直接找音乐/ })
  await directSearch.scrollIntoViewIfNeeded()
  assert.ok(await directSearch.evaluate(button => {
    const rect = button.getBoundingClientRect()
    const label = document.createRange()
    label.selectNodeContents(button)
    return Array.from(label.getClientRects()).every(line => line.top >= rect.top && line.bottom <= rect.bottom) &&
      button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }), 'All lines of the direct search button must fit and the button must be reachable')
  await page.setViewportSize({ width: 1280, height: 820 })
  const shot = async name => {
    // Chromium may still be rasterizing the previous viewport after a window resize.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    return page.screenshot({ path: path.join(output, `${name}.png`) })
  }
  const assertSearchDialogFits = async () => {
    const bounds = await page.evaluate(() => {
      const dialog = document.getElementById('searchDialog').getBoundingClientRect()
      const actions = ['startAutoSearch', 'closeSearchDialog'].map(id => {
        const element = document.getElementById(id), r = element.getBoundingClientRect()
        return { id, top: r.top, bottom: r.bottom, left: r.left, right: r.right,
          reachable: element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }
      })
      return { width: innerWidth, height: innerHeight, dialog: { top: dialog.top, bottom: dialog.bottom, left: dialog.left, right: dialog.right }, actions }
    })
    assert.ok(bounds.dialog.top >= 0 && bounds.dialog.bottom <= bounds.height && bounds.dialog.left >= 0 && bounds.dialog.right <= bounds.width, JSON.stringify(bounds))
    assert.ok(bounds.actions.every(action => action.top >= 0 && action.bottom <= bounds.height && action.left >= 0 && action.right <= bounds.width && action.reachable), `Dialog actions must stay visible and clickable: ${JSON.stringify(bounds)}`)
  }
  const assertSpacePlayback = async (playerId, buttonId) => {
    const player = page.locator(`#${playerId}`)
    await player.evaluate(audio => { audio.pause(); audio.currentTime = 0 })
    await page.locator(`#${buttonId}`).evaluate(button => {
      window.audit.spaceButtonClicks = 0
      button.addEventListener('click', () => { window.audit.spaceButtonClicks++ })
      button.focus()
    })
    await page.keyboard.down('Space')
    await page.waitForFunction(id => !document.getElementById(id).paused, playerId)
    await page.keyboard.down('Space')
    await page.keyboard.up('Space')
    assert.equal(await player.evaluate(audio => audio.paused), false, 'Holding Space toggles playback only once')
    assert.equal(await page.evaluate(() => window.audit.spaceButtonClicks), 0, 'Space must not click the focused favorite/save button')
    await page.keyboard.press('Space')
    assert.equal(await player.evaluate(audio => audio.paused), true, 'Space pauses the visible player')
    await player.focus()
    await page.keyboard.press('Space')
    await page.waitForFunction(id => !document.getElementById(id).paused, playerId)
    await page.keyboard.press('Space')
    assert.equal(await player.evaluate(audio => audio.paused), true, 'Native audio controls must not toggle a second time')
  }
  const assertFit = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && (innerWidth < 760 || document.documentElement.scrollHeight <= innerHeight)), true, 'Workspace should stay inside its viewport')
  for (const id of ['duration', 'analyze', 'directSearch', 'openSkills']) {
    assert.ok(await page.locator(`#${id}`).evaluate(control => {
      const r = control.getBoundingClientRect()
      return control.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    }), `${id} must be exposed at desktop width`)
  }
  await shot('empty')
  // Icon-only tools at narrow widths must remain reachable and expose their names.
  for (const width of [320, 480, 760, 960, 1440]) {
    await page.setViewportSize({ width, height: 720 })
    const clipped = await page.locator('.header-tools > button, .workspace-tabs > button').evaluateAll(buttons =>
      buttons.filter(button => {
        const box = button.getBoundingClientRect()
        return box.left < 0 || box.right > innerWidth || !button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }).map(button => button.id))
    assert.deepEqual(clipped, [], `All top-level music controls should fit at ${width}px`)
    assert.equal(await page.getByRole('button', { name: '搜索历史', exact: true }).count(), 1)
  }
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.evaluate(() => { window.audit.theme = 'dark'; window.dispatchEvent(new Event('focus')) })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await shot('empty-dark')
  await page.locator('#searchTab').click()
  await page.locator('#searchStarterInput').waitFor()
  assert.ok(await page.locator('#browseLocalFromEmpty').isVisible())
  const phrase = page.locator('#searchStarterInput')
  await phrase.fill('ambient')
  for (const word of ['gentle', 'piano', 'rainy night']) {
    await page.locator('#musicInspiration button[data-keyword="' + word + '"]').click()
  }
  assert.equal(await phrase.inputValue(), 'ambient gentle piano rainy night')
  assert.equal(await page.evaluate(() => window.audit.searchInput), undefined)
  await shot('discover-dark')
  for (const [width, height] of [[320, 540], [480, 440], [760, 600]]) {
    await page.setViewportSize({ width, height })
    for (const control of [phrase, page.locator('#searchStarterForm .primary'), page.locator('#browseLocalFromEmpty'), page.locator('#musicInspiration button').last()]) {
      await control.scrollIntoViewIfNeeded()
      assert.ok(await control.evaluate(el => {
        const box = el.getBoundingClientRect()
        return box.x >= 0 && box.right <= innerWidth && el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }), 'Search and category controls must be reachable at ' + width + 'px: ' + control)
    }
  }
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.locator('#musicInspiration button[data-keyword="rainy night"]').click()
  assert.equal(await phrase.inputValue(), 'ambient gentle piano')
  await phrase.fill('')
  await page.locator('#openFavorites').click()
  await page.locator('#favoritesPage').waitFor()
  await page.locator('#backToSearchResults').click()
  await page.locator('#searchStarterInput').waitFor()
  assert.equal(await page.locator('#openFavorites').getAttribute('aria-current'), null)
  await page.locator('#directionsTab').click()
  await page.evaluate(() => { window.audit.theme = 'light'; window.dispatchEvent(new Event('focus')) })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.getByRole('button', { name: '填写配乐需求' }).click()
  assert.equal(await page.locator('#script').evaluate(node => node === document.activeElement), true)
  assert.equal(await page.evaluate(() => window.audit.lastInput), undefined)

  await page.locator('#openFavorites').click()
  assert.equal(await page.locator('#favoritesPage').isVisible(), true, 'Favorites can open before any search or analysis')
  assert.equal(await page.locator('.input-panel').isVisible(), false)
  await page.locator('#backToSearchResults').click()
  await page.locator('#directionsTab').click()
  await page.locator('#generateTab').click()
  assert.equal(await page.locator('#aiGeneration').isVisible(), true)
  assert.equal(await page.locator('#generate').isEnabled(), false)
  assert.equal(await page.locator('#generationPrompt').isEditable(), true, 'An independent composition can be drafted before planning music')
  assert.equal(await page.locator('#enableAiGeneration, #aiMusicEnabled').count(), 0, 'Composition needs no extra enable switch')
  assert.equal(await page.evaluate(() => window.audit.generationInput), undefined, 'Configured credentials must not automatically send a generation request')
  await page.locator('#directionsTab').click()
  assert.equal(await page.locator('#emptyState').isVisible(), true)
  assert.equal(await page.locator('.input-panel textarea').count(), 1)
  assert.equal(await page.locator('#storagePopover').isVisible(), false)
  assert.equal(await page.locator('.storage-bar').count(), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const matrix = await page.locator('#ambientMatrix').evaluate(canvas => canvas.toDataURL())
  await page.waitForFunction(previous => document.getElementById('ambientMatrix').toDataURL() !== previous, matrix)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('#script').fill('英雄登场')
  assert.equal((await page.locator('#planFromDirections').innerText()).trim(), '规划配乐')
  await page.locator('#analyze').click()
  await page.locator('#analysisTitle').filter({ hasText: '英雄登场' }).waitFor({ state: 'attached' })
  assert.equal(await page.evaluate(() => window.audit.lastInput.inputMode), 'auto')
  assert.equal(await page.locator('#summaryLabel').innerText(), '需求理解')
  await page.locator('#referenceSummary').click()
  assert.match(await page.locator('#referenceSources').innerText(), /借鉴思路/)
  await shot('brief')
  await page.locator('#storageMenuButton').click()
  assert.equal(await page.locator('#storagePath').innerText(), 'C:\\Music\\OXLYC')
  await page.evaluate(() => { window.audit.cancelStorage = true })
  await page.locator('#chooseStorage').click()
  assert.equal(await page.locator('#storagePath').innerText(), 'C:\\Music\\OXLYC')
  await page.evaluate(() => { window.audit.cancelStorage = false; window.audit.failStorage = true })
  await page.locator('#chooseStorage').click()
  assert.match(await page.locator('#status').innerText(), /不可写/)
  await page.evaluate(() => { window.audit.failStorage = false })
  await page.locator('#chooseStorage').click()
  assert.equal(await page.locator('#storagePath').innerText(), 'D:\\我的音乐')
  await page.locator('#openStorage').click()
  assert.equal(await page.evaluate(() => window.audit.openedStorage), true)
  await shot('storage')
  await page.locator('#storageMenuButton').click()
  assert.equal(await page.locator('#storagePopover').isVisible(), false)
  await page.locator('#script').fill('雨后的车站。两个人在短暂的沉默后重逢。')
  await page.evaluate(() => { window.audit.failAnalysis = true })
  await page.locator('#analyze').click()
  assert.match(await page.locator('#status').innerText(), /测试连接失败/)
  assert.equal(await page.locator('#analyze').isEnabled(), true)
  await page.evaluate(() => { window.audit.failAnalysis = false })
  await page.locator('#analyze').click()
  await page.locator('.concept-card').first().waitFor()
  assert.deepEqual(await page.locator('.concept-tempo').allTextContents(), ['72 BPM', '78 BPM', '84 BPM'])
  await shot('directions')
  await assertFit()
  await page.locator('.approve-concept').first().click()
  assert.equal(await page.locator('.concept-card.approved .approve-concept[aria-current="true"]').count(), 1)
  assert.equal(await page.locator('.query-note').first().innerText(), '极简、抒情的钢琴配乐')
  await page.locator('.query-chip').nth(1).click()
  assert.equal(await page.locator('#directionsPanel').isVisible(), false)
  assert.equal(await page.locator('#aiGeneration').isVisible(), false)
  await shot('search')
  await page.locator('#openAutoSearch').click()
  assert.equal(await page.locator('#autoSearchQuery').inputValue(), 'gentle cinematic ambient', 'The search must use English only, without its Chinese annotation')
  assert.equal(await page.locator('#searchAdvancedOptions').evaluate(details => details.open), false, 'Optional search controls start folded')
  assert.equal(await page.locator('#smartSearchEnabled').isChecked(), true, 'Folding controls must preserve the smart-search default')
  const dialog = await page.locator('#searchDialog').boundingBox()
  await page.locator('[value="freesound"]').check()
  assert.deepEqual(await page.locator('#searchDialog').boundingBox(), dialog, 'Changing providers must not expand the dialog')
  await shot('search-dialog')

  // Hold requests in memory so closure, validation and cancellation are checked
  // before a response arrives. No model or website request leaves this fixture.
  await page.evaluate(() => {
    window.audit.normalSearch = window.musicApp.autoSearch
    window.audit.searchRequests = []
    window.musicApp.autoSearch = input => new Promise((resolve, reject) => window.audit.searchRequests.push({ input, resolve, reject }))
  })
  await page.locator('#autoSearchQuery').fill('   ')
  await page.locator('#startAutoSearch').click()
  assert.equal(await page.locator('#searchDialog').isVisible(), true, 'Whitespace-only queries must keep the form open')
  assert.equal(await page.evaluate(() => window.audit.searchRequests.length), 0)
  await page.locator('#autoSearchQuery').fill('gentle cinematic ambient')
  await page.locator('#searchAdvancedOptions > summary').click()
  await page.locator('#searchMinDuration').fill('150')
  await page.locator('#searchMaxDuration').fill('60')
  await page.locator('#startAutoSearch').click()
  assert.equal(await page.locator('#searchDialog').isVisible(), true, 'Reversed duration bounds must keep the form open')
  assert.equal(await page.evaluate(() => window.audit.searchRequests.length), 0)
  await page.locator('#searchMinDuration').fill('45')
  await page.locator('#searchMaxDuration').fill('120')
  await page.locator('#searchBpmMin').fill('150')
  await page.locator('#searchBpmMax').fill('90')
  await page.locator('#startAutoSearch').click()
  assert.equal(await page.locator('#searchDialog').isVisible(), true, 'Reversed BPM bounds must keep the form open')
  assert.equal(await page.evaluate(() => window.audit.searchRequests.length), 0)
  await page.locator('#searchBpmMin').fill('')
  await page.locator('#searchBpmMax').fill('')
  await page.locator('#searchMinDuration').fill('0')
  await page.locator('#searchAdvancedOptions > summary').click()
  await page.locator('#startAutoSearch').click()
  assert.equal(await page.locator('#searchAdvancedOptions').evaluate(details => details.open), true, 'Invalid folded fields must be exposed for correction')
  assert.equal(await page.evaluate(() => window.audit.searchRequests.length), 0)
  await page.locator('#searchMinDuration').fill('45')
  await page.locator('#searchAdvancedOptions > summary').click()
  for (const [width, height] of [[1280, 820], [480, 640], [320, 540], [480, 440]]) {
    await page.setViewportSize({ width, height })
    await assertSearchDialogFits()
    await shot(`search-dialog-${width}x${height}-folded`)
    await page.locator('#searchAdvancedOptions > summary').click()
    await assertSearchDialogFits()
    await page.locator('#searchBpmMax').scrollIntoViewIfNeeded()
    await assertSearchDialogFits()
    await shot(`search-dialog-${width}x${height}-expanded`)
    await page.locator('#searchAdvancedOptions > summary').click()
  }
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.locator('#startAutoSearch').click()
  assert.equal(await page.locator('#searchDialog').isVisible(), false, 'Valid submission closes immediately, before search completion')
  assert.equal(await page.locator('#backgroundSearch').isVisible(), true)
  assert.equal(await page.locator('#cancelBackgroundSearch').isVisible(), true)
  assert.equal(await page.locator('#startAutoSearch').isDisabled(), true)
  await page.evaluate(() => window.audit.analysisProgress({ message: '测试搜索进行中' }))
  assert.equal(await page.locator('#backgroundSearchText').innerText(), '测试搜索进行中')
  await page.evaluate(async () => {
    const request = window.audit.searchRequests[0]
    request.resolve(await window.audit.normalSearch(request.input))
  })
  await page.locator('#candidateCard').waitFor()
  await page.waitForFunction(() => !document.getElementById('startAutoSearch').disabled)
  assert.equal(await page.locator('#backgroundSearch').isVisible(), false)
  await page.locator('#openAutoSearch').click()
  await page.locator('#startAutoSearch').click()
  await page.evaluate(() => window.audit.searchRequests[1].reject(new Error('模拟搜索连接失败')))
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('模拟搜索连接失败'))
  assert.equal(await page.locator('#status').isVisible(), true, 'Errors remain visible after the form closes')
  assert.equal(await page.locator('#backgroundSearch').isVisible(), false)
  assert.equal(await page.locator('#startAutoSearch').isEnabled(), true)
  await page.locator('#openAutoSearch').click()
  await page.locator('#startAutoSearch').click()
  await page.locator('#cancelBackgroundSearch').click()
  assert.equal(await page.evaluate(() => window.audit.cancelCalls), 1)
  assert.equal(await page.locator('#startAutoSearch').isEnabled(), true, 'Cancellation permits retry before the canceled promise settles')
  assert.equal(await page.locator('#backgroundSearch').isVisible(), false)
  await page.locator('#openAutoSearch').click()
  await page.locator('#startAutoSearch').click()
  await page.evaluate(async () => {
    const request = window.audit.searchRequests[2]
    const result = await window.audit.normalSearch(request.input)
    request.resolve({ ...result, track: { ...result.track, title: '过期搜索结果' } })
    await new Promise(resolve => requestAnimationFrame(resolve))
  })
  assert.equal(await page.locator('#backgroundSearch').isVisible(), true, 'A canceled response cannot hide a newer search')
  assert.equal(await page.locator('#startAutoSearch').isDisabled(), true, 'A canceled response cannot unlock a newer search')
  assert.notEqual(await page.locator('#candidateTitle').innerText(), '过期搜索结果')
  await page.locator('#openAutoSearch').click()
  await page.evaluate(async () => {
    const request = window.audit.searchRequests[3]
    request.resolve(await window.audit.normalSearch(request.input))
  })
  await page.waitForFunction(() => !document.getElementById('startAutoSearch').disabled)
  assert.equal(await page.locator('#searchDialog').isVisible(), true, 'Completion must not close a form the user reopened')
  await page.locator('#closeSearchDialog').click()
  await page.evaluate(() => { window.musicApp.autoSearch = window.audit.normalSearch })
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.paused), true, 'Searching lists music without automatically starting playback')
  await page.locator('#candidatePlayer').evaluate(async player => {
    player.preload = 'auto'; player.load()
    if (player.readyState < 2) await new Promise(resolve => player.addEventListener('loadeddata', resolve, { once: true }))
    player.currentTime = 5
    await new Promise(resolve => player.addEventListener('seeked', resolve, { once: true }))
  })
  assert.equal(await page.evaluate(() => window.audit.listened.length), 0, 'Loading and seeking while paused do not count as hearing music')
  await assertSpacePlayback('candidatePlayer', 'favoriteCandidate')
  await page.locator('#openAutoSearch').click()
  await page.locator('#autoSearchQuery').fill('ambient')
  await page.keyboard.press('End')
  await page.keyboard.press('Space')
  assert.equal(await page.locator('#autoSearchQuery').inputValue(), 'ambient ', 'Space remains a character while entering a search')
  if (!await page.locator('#searchAdvancedOptions').evaluate(details => details.open)) await page.locator('#searchAdvancedOptions > summary').click()
  await page.locator('#searchInstrumental').focus()
  const wasInstrumental = await page.locator('#searchInstrumental').isChecked()
  await page.keyboard.press('Space')
  assert.equal(await page.locator('#searchInstrumental').isChecked(), !wasInstrumental, 'Dialogs retain normal keyboard controls')
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.paused), true)
  await page.locator('#closeSearchDialog').click()
  await page.locator('#candidatePlayer').evaluate(player => player.play())
  await page.waitForFunction(() => window.audit.prefetches.length === 1)
  await page.waitForFunction(() => window.audit.listened.some(item => item.sessionId === 'session' && item.index === 0))
  assert.equal(await page.locator('#continuousPlayback').isChecked(), true)
  await page.locator('#candidateDetails > summary').click()
  await page.locator('#candidateSpectrum').scrollIntoViewIfNeeded()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const spectrum = await page.locator('#candidateSpectrum').evaluate(canvas => canvas.toDataURL())
  await page.waitForFunction(previous => document.getElementById('candidateSpectrum').toDataURL() !== previous, spectrum)
  await page.locator('#candidatePlayer').evaluate(player => player.pause())
  await page.waitForTimeout(120)
  const pausedSpectrum = await page.locator('#candidateSpectrum').evaluate(canvas => canvas.toDataURL())
  await page.waitForTimeout(160)
  assert.equal(await page.locator('#candidateSpectrum').evaluate((canvas, previous) => canvas.toDataURL() === previous, pausedSpectrum), true, 'Paused audio has no synthetic animation')
  await page.locator('#candidatePlayer').evaluate(async player => { player.currentTime = 4.1; await player.play() })
  await page.waitForTimeout(650)
  assert.equal(await page.locator('#candidateSpectrum').evaluate((canvas, previous) => canvas.toDataURL() === previous, pausedSpectrum), true, 'Silent samples produce an idle dot grid, not a fake waveform')
  await page.locator('#candidatePlayer').evaluate(player => { player.currentTime = 0.1 })
  await page.waitForFunction(previous => document.getElementById('candidateSpectrum').toDataURL() !== previous, pausedSpectrum)
  await page.locator('#candidatePlayer').evaluate(player => { player.currentTime = player.duration - 0.08 })
  await page.waitForFunction(() => document.getElementById('candidatePosition').textContent === '候选 2 / 6')
  await page.waitForFunction(() => window.audit.prefetches.some(item => item.index === 1))
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.paused), false, 'Second candidate starts automatically')
  await page.locator('#candidatePlayer').evaluate(player => { player.currentTime = player.duration - 0.08 })
  await page.waitForFunction(() => document.getElementById('candidatePosition').textContent === '候选 3 / 6')
  await page.waitForFunction(() => window.audit.prefetches.some(item => item.index === 2))
  await page.locator('#musicVolumeButton').click()
  await page.locator('#continuousPlayback').uncheck()
  await page.locator('#musicVolumeButton').click()
  const calls = await page.evaluate(() => window.audit.nextCalls)
  await page.locator('#candidatePlayer').evaluate(player => { player.currentTime = player.duration - 0.08 })
  await page.waitForFunction(() => document.getElementById('candidatePlayer').ended)
  assert.equal(await page.evaluate(() => window.audit.nextCalls), calls, 'Turning continuous playback off prevents automatic advance')
  await page.locator('#musicVolumeButton').click()
  await page.locator('#continuousPlayback').check()
  await page.locator('#musicVolumeButton').click()
  await page.evaluate(() => {
    renderCandidate({ ok: true, sessionId: 'session', index: 5, total: 6, track: { ...currentCandidate, fileUrl: '/fixture.wav?last' } }, 'freesound')
  })
  await page.waitForFunction(() => !document.getElementById('candidatePlayer').paused && document.getElementById('candidatePlayer').duration > 0)
  const prefetches = await page.evaluate(() => window.audit.prefetches.length)
  await page.locator('#candidatePlayer').evaluate(player => { player.currentTime = player.duration - 0.08 })
  await page.waitForFunction(() => document.getElementById('candidatePlayer').ended)
  assert.equal(await page.evaluate(() => window.audit.nextCalls), calls, 'Last candidate stops without looping forever')
  assert.equal(await page.evaluate(() => window.audit.prefetches.length), prefetches, 'Last track never prefetches the first track')
  await page.locator('#previousCandidate').click()
  await page.locator('#candidatePlayer').evaluate(player => player.pause())
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await shot('candidate')
  await page.setViewportSize({ width: 480, height: 640 })
  await assertFit()
  await shot('candidate-480')
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.locator('#adoptCandidate').click()
  await page.waitForFunction(() => document.getElementById('adoptionNote').textContent.includes('声音组'))
  assert.match(await page.locator('#status').innerText(), /声音组/)
  assert.equal(await page.locator('.unified-transport:visible').count(), 1, 'Adoption keeps one shared transport')
  assert.equal(await page.locator('audio[controls]:visible').count(), 0, 'No duplicate native progress bar')
  assert.equal((await page.evaluate(() => window.audit.imports)).length, 1)
  await shot('adopted')
  await page.evaluate(() => { window.audit.theme = 'dark'; window.dispatchEvent(new Event('focus')) })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await shot('adopted-dark')
  await page.evaluate(() => { window.audit.theme = 'light'; window.dispatchEvent(new Event('focus')) })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.locator('#nextCandidate').click()
  assert.equal(await page.locator('#adoptionNote').isVisible(), false)
  await page.evaluate(() => { window.audit.delayNext = true })
  await page.locator('#nextCandidate').click()
  assert.equal(await page.locator('#adoptCandidate').isEnabled(), false, 'Cannot adopt the old title while the backend is switching tracks')
  await page.locator('#changeDirection').click()
  await page.locator('.approve-concept').nth(1).click()
  await page.evaluate(() => window.audit.finishNext())
  await page.waitForFunction(() => !document.getElementById('nextCandidate').disabled)
  assert.equal(await page.locator('#candidateCard').isVisible(), false, 'Late candidates must not populate a different direction')
  await page.locator('#chooseLibrary').click()
  assert.equal(await page.locator('#candidateCard').isVisible(), false)
  const libraryRows = page.locator('.library-track'), firstTrack = libraryRows.first()
  const views = page.locator('#libraryHeading .list-display')
  const classic = views.getByRole('button', { name: '原始' })
  const tideView = views.getByRole('button', { name: '流线' })
  const colors = views.getByRole('group', { name: '流线配色' })
  assert.equal(await tideView.getAttribute('aria-pressed'), 'true')
  assert.equal(await colors.getByRole('button', { name: '多彩' }).getAttribute('aria-pressed'), 'true')
  await firstTrack.locator('.music-waveform[data-state="ready"]').waitFor()
  await classic.click()
  assert.equal(await classic.getAttribute('aria-pressed'), 'true')
  assert.equal(await colors.isVisible(), false)
  assert.equal(await libraryRows.locator('audio[controls]:visible').count(), 2)
  assert.equal(await libraryRows.locator('canvas:visible').count(), 0, 'No duplicate waveforms in original mode')
  await page.locator('#chooseLibrary').click()
  assert.equal(await libraryRows.locator('canvas').count(), 0, 'No list decoder when opening a folder in original mode')
  await shot('library-original')
  await tideView.click()
  await colors.getByRole('button', { name: '默认' }).click()
  assert.equal(await colors.getByRole('button', { name: '默认' }).getAttribute('aria-pressed'), 'true')
  await firstTrack.locator('.music-waveform[data-state="ready"]').waitFor()
  assert.equal(await libraryRows.locator('audio[controls]').count(), 0)
  const localWave = firstTrack.getByRole('slider', { name: /音乐波形/ })
  await localWave.press('Home')
  await localWave.press('ArrowRight')
  await page.waitForFunction(() => Math.abs(document.querySelector('.library-track audio').currentTime - 5) < .1)
  await firstTrack.locator('.music-play-toggle').click()
  await page.waitForFunction(() => document.querySelector('.library-track audio').currentTime > 5.1)
  const firstGlass = await firstTrack.getAttribute('data-glass')
  assert.ok(['frost', 'silver', 'crystal'].includes(firstGlass))
  assert.equal(await firstTrack.getAttribute('data-playback'), 'playing')
  await shot('library-glass')
  await firstTrack.locator('.library-speaker').click()
  await firstTrack.locator('input[type=range]').fill('0.35')
  await firstTrack.locator('select').selectOption('1.5')
  assert.deepEqual(await firstTrack.locator('audio').evaluate(el => [el.volume, el.playbackRate]), [.35, 1.5])
  await firstTrack.locator('.library-speaker').click()
  const media = await firstTrack.locator('audio').elementHandle()
  const position = await media.evaluate(a => a.currentTime)
  await colors.getByRole('button', { name: '多彩' }).click()
  const palettes = () => libraryRows.locator('.library-transport').evaluateAll(nodes => nodes.map(node => node.dataset.palette))
  assert.deepEqual(await palettes(), ['glacier','amber'])
  assert.equal(await page.locator('#musicResults [data-colors="multi"]').getAttribute('aria-pressed'), 'true')
  await classic.click()
  assert.ok(await firstTrack.locator('audio[controls]').isVisible())
  assert.equal(await firstTrack.getAttribute('data-glass'), firstGlass)
  assert.equal(await colors.isVisible(), false)
  assert.ok(await media.evaluate((a, start) => a.isConnected && !a.paused && a.currentTime >= start, position))
  await tideView.click()
  assert.deepEqual(await palettes(), ['glacier','amber'])
  assert.deepEqual(await media.evaluate(a => [a.volume, a.playbackRate, a.paused]), [.35, 1.5, false])
  assert.equal(await firstTrack.getAttribute('data-glass'), firstGlass)
  await colors.getByRole('button', { name: '默认' }).click()
  assert.deepEqual(await palettes(), ['default','default'])
  await libraryRows.last().locator('.music-play-toggle').click()
  await page.waitForFunction(() => {
    const [first, second] = document.querySelectorAll('.library-track audio')
    return first.paused && !second.paused && second.currentTime > 0
  })
  assert.equal(await firstTrack.getAttribute('data-glass'), null)
  const secondGlass = await libraryRows.last().getAttribute('data-glass')
  assert.ok(secondGlass && secondGlass !== firstGlass)
  await libraryRows.last().locator('.music-play-toggle').click()
  await page.locator('.library-track[data-playback="paused"]').waitFor()
  assert.equal(await libraryRows.last().getAttribute('data-glass'), secondGlass)
  await shot('library-tide')
  await firstTrack.getByRole('button', { name: '采用音乐' }).click()
  assert.equal((await page.evaluate(() => window.audit.imports)).at(-1).filePath, '/local.wav')
  await page.locator('#generateTab').click()
  assert.equal(await page.locator('#acquisitionSection').isVisible(), false)
  await page.evaluate(() => { window.audit.musicKey = false; window.dispatchEvent(new Event('focus')) })
  await page.waitForFunction(() => document.getElementById('generationPrerequisites').textContent.includes('尚未配置 ElevenLabs'))
  assert.equal(await page.locator('#generate').isEnabled(), false)
  await page.evaluate(() => { window.audit.musicKey = true; window.dispatchEvent(new Event('focus')) })
  await page.waitForFunction(() => !document.getElementById('generate').disabled)
  assert.equal(await page.evaluate(() => window.audit.generationInput), undefined, 'Adding credentials only enables the button')
  for (const invalid of ['', '2', '601', '15.5']) {
    await page.locator('#generationDuration').fill(invalid)
    assert.equal(await page.locator('#generate').isEnabled(), false)
    assert.equal(await page.locator('#generationDurationError').isVisible(), true)
  }
  await page.locator('#generationDuration').fill('15')
  assert.equal(await page.locator('#generate').isEnabled(), true)
  await shot('generation-duration')
  await page.evaluate(() => { window.audit.delayGeneration = true })
  await page.locator('#generate').click()
  assert.equal(await page.locator('#generationDuration').isEnabled(), false, 'Lock the duration for the pending request')
  assert.equal(await page.locator('#generate').isEnabled(), false)
  assert.equal(await page.evaluate(() => window.audit.generationInput.durationSeconds), 15)
  await page.evaluate(() => { window.audit.delayGeneration = false; window.audit.finishGeneration() })
  await page.waitForFunction(() => !document.getElementById('generate').disabled)
  assert.match(await page.locator('#resultMeta').innerText(), /^15 秒/)
  assert.equal(await page.locator('#duration').inputValue(), '60', 'Generation duration is independent of planning')
  await page.locator('#generationDuration').fill('60')
  await page.locator('#generate').click()
  assert.equal(await page.evaluate(() => window.audit.generationInput.durationSeconds), 60)
  assert.match(await page.locator('#resultMeta').innerText(), /^60 秒/)
  assert.equal(await page.evaluate(() => window.audit.generationInput.prompt === approvedConcept.generation_prompt), true)
  assert.notEqual(await page.evaluate(() => window.audit.generationInput.prompt), await page.evaluate(() => window.audit.searchInput.query))
  assert.equal(await page.evaluate(() => window.audit.listened.some(item => item.favoriteId)), false, 'Generating audio alone does not count as listening')
  await page.locator('#player').evaluate(audio => audio.play())
  await page.waitForFunction(() => document.getElementById('player').currentTime > 0.1)
  await page.locator('#player').evaluate(audio => audio.pause())
  await page.waitForFunction(() => window.audit.listened.some(item => item.favoriteId === '111111111111111111111111'))
  await assertSpacePlayback('player', 'saveAs')
  assert.equal(await page.locator('#candidatePlayer').evaluate(player => player.paused), true, 'Generated-mode Space must not start the hidden candidate player')
  await page.locator('#script').focus()
  await page.keyboard.press('End')
  const scriptBeforeSpace = await page.locator('#script').inputValue()
  await page.keyboard.press('Space')
  assert.equal(await page.locator('#script').inputValue(), `${scriptBeforeSpace} `)
  assert.equal(await page.locator('#player').evaluate(player => player.paused), true)
  await page.evaluate(() => { window.audit.queued = true })
  await page.locator('#adoptGenerated').click()
  assert.match(await page.locator('#adoptGenerated').innerText(), /待导入/)
  assert.equal((await page.evaluate(() => window.audit.imports)).at(-1).filePath, '/generated.wav')
  await shot('generated')
  assert.equal(await page.locator('#aiGeneration').isVisible(), true)
  assert.equal(await page.locator('#generate').isEnabled(), true)
  assert.equal(await page.locator('#generationGuide').isVisible(), false)
  await page.locator('#searchTab').click()
  await page.locator('#changeDirection').click()
  await page.locator('.approve-concept').nth(2).click()
  assert.equal(await page.locator('#searchEmpty').isVisible(), true)
  await page.locator('#directionsTab').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('#searchTab').getAttribute('aria-selected'), 'true')
  await page.evaluate(() => { window.audit.theme = 'dark'; window.dispatchEvent(new Event('focus')) })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await shot('dark')
  for (const [width, height] of [[1440, 900], [960, 600], [640, 780], [480, 640]]) {
    await page.setViewportSize({ width, height })
    await page.locator('#directionsTab').click()
    await assertFit()
    await shot(`directions-${width}`)
    await page.locator('#storageMenuButton').click()
    await assertFit()
    await page.locator('#storageMenuButton').click()
    await page.locator('#generateTab').click()
    assert.equal(await page.locator('#generationDuration').isVisible(), true)
    await assertFit()
    await shot(`generation-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.evaluate(() => {
    window.audit.beforeDirectInput = window.audit.lastInput
    const plan = { intent: '克制钢琴', queries: ['gentle piano', 'minimal piano'], queryNotes: ['轻柔钢琴', '极简钢琴'], exclude: ['drums'], minDuration: 30, maxDuration: 90, instrumental: true, provider: 'mixkit' }
    const trace = [{ stage: '网站检索', status: 'completed', provider: 'mixkit', query: 'gentle piano', found: 8 }, { stage: '候选匹配评估', status: 'ranked', total: 2 }]
    const result = () => ({ ok: true, sessionId: 'smart-session', index: 0, total: 2, plan, trace, rounds: 1, track: { title: 'Soft Piano', artist: 'Fixture', provider: 'mixkit', duration: 60, bytes: 1000, filePath: '/fixture.wav', fileUrl: '/fixture.wav', license: '测试素材', fit: { score: 85, reason: '曲库标签匹配钢琴与克制情绪', cautions: ['试听确认没有人声'] }, audioEvidence: { status: 'measured', duration: 60, sections: [{ db: -22 }, { db: -16 }], clippedPercent: 0 } } })
    window.musicApp.autoSearch = async input => { window.audit.directSearchInput = input; return result() }
    window.musicApp.workflowTrace = async () => ({ ok: true, trace })
    window.musicApp.refineSearch = async input => {
      window.audit.feedback = input
      return { ...result(), sessionId: 'refined-session', rounds: 2, plan: { ...plan, queries: ['sparse soft piano'] }, track: { ...result().track, title: 'Quieter Piano' } }
    }
  })
  await page.locator('#script').fill('克制的钢琴，不要鼓，不要人声')
  await page.locator('#directSearch').click()
  assert.equal(await page.locator('#searchDialog').isVisible(), true)
  await page.locator('input[name="searchProvider"][value="mixkit"]').check()
  await page.locator('#startAutoSearch').click()
  await page.locator('#candidateCard').waitFor()
  if (!await page.locator('#candidateDetails').evaluate(details => details.open)) await page.locator('#candidateDetails > summary').click()
  await page.locator('#candidateFit').waitFor({ state: 'visible' })
  assert.equal(await page.evaluate(() => window.audit.directSearchInput.smart), true)
  assert.equal(await page.evaluate(() => window.audit.directSearchInput.workflowId), undefined, 'A direct search must not inherit the previous direction workflow')
  await page.locator('#directionsTab').click()
  assert.equal(await page.locator('.concept-card').count(), 3, 'Direct searches preserve the planned directions')
  assert.equal(await page.locator('#directionContent').isVisible(), true)
  await page.locator('#generateTab').click()
  assert.match(await page.locator('#generationPrompt').inputValue(), /restrained cinematic/)
  await page.locator('#searchTab').click()
  await page.locator('#candidateDetails > summary').click()
  assert.equal(await page.evaluate(() => JSON.stringify(window.audit.lastInput) === JSON.stringify(window.audit.beforeDirectInput)), true, 'Direct keyword search must not invoke script analysis')
  assert.match(await page.locator('#candidateFit').innerText(), /元数据排序分/)
  await shot('smart-keyword-search')
  await page.locator('#musicFeedback').fill('再安静一点')
  await page.locator('#refineSearch').click()
  await page.locator('#candidateTitle').filter({ hasText: 'Quieter Piano' }).waitFor()
  assert.equal(await page.evaluate(() => window.audit.feedback.sessionId), 'smart-session')
  await page.locator('#searchPlan').click()
  assert.match(await page.locator('#searchPlanBody').innerText(), /sparse soft piano/)
  await page.locator('#openSkills').click()
  assert.match(await page.locator('#workflowTrace').innerText(), /网站检索/)
  await shot('workflow-evidence')
  await page.locator('#closeSkills').click()
  await page.evaluate(async () => {
    const saved = { ...currentCandidateResult, input: { query: 'Historical ambient', provider: 'mixkit' } }
    window.musicApp.restoreSearch = async () => ({ ok: true, ...saved })
    await restoreSearchHistory('history-fixture')
  })
  await page.locator('#directionsTab').click()
  assert.equal(await page.locator('.concept-card').count(), 3, 'Opening search history must preserve the planned directions')
  assert.equal(await page.locator('#directionContent').isVisible(), true)
  await page.locator('#searchTab').click()
  assert.equal(await page.locator('#candidateCard').isVisible(), true)
  await page.setViewportSize({ width: 480, height: 720 })
  await assertFit()
  await shot('smart-search-480')
  await page.locator('#generateTab').click()
  await page.locator('#generationDuration').fill('15')
  await page.reload()
  await page.locator('#generateTab').click()
  assert.equal(await page.locator('#generationDuration').inputValue(), '15', 'The chosen duration survives reopening')
  assert.equal(await page.evaluate(() => window.audit.generationInput), undefined, 'Restoring the duration must never auto-generate')
  assert.deepEqual(errors, [])
  console.log('PASS: compact search validation/layout, immediate background search, cancellation/retry isolation, Chinese query annotations, real-signal spectrum/silence/pause, sequential autoplay/prefetch/stop, responsive layout and canvas adoption;', output)
} finally { await browser.close(); server.close() }
