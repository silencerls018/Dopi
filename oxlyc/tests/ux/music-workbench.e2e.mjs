import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import net from 'node:net'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-e2e-'))
const settings = path.join(temp, 'settings')
mkdirSync(settings)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_SMOKE: '1', OXLYC_SETTINGS_DIR: settings, OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), OXLYC_DISABLE_CAPABILITY_CORE: '1' }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
delete env.OXLYC_RENDERER_URL
async function rpc(kind, payload) {
  const hash = createHash('sha256').update(path.resolve(settings)).digest('hex').slice(0, 24)
  const name = `oxlyc-music-${hash}-${kind}`
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), name + '.sock')
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(address); let text = ''
    socket.setEncoding('utf8'); socket.setTimeout(15000, () => socket.destroy(new Error('timeout')))
    socket.on('error', reject)
    socket.on('connect', () => socket.write(JSON.stringify({ token: readFileSync(path.join(settings, 'music-bridge-token'), 'utf8'), payload }) + '\n'))
    socket.on('data', chunk => { text += chunk; if (text.includes('\n')) { socket.end(); const result = JSON.parse(text.split('\n')[0]); result.ok ? resolve(result.value) : reject(new Error(result.error)) } })
  })
}
let music, host, spawnedPid
try {
  host = await _electron.launch({ executablePath: require('electron'), args: ['.'], cwd: root, env })
  const page = await host.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  if (process.platform === 'win32') {
    const cryptoState = path.join(settings, 'Local State')
    for (let attempt = 0; attempt < 200; attempt++) {
      try { if (JSON.parse(readFileSync(cryptoState, 'utf8')).os_crypt?.encrypted_key) break } catch {}
      await page.waitForTimeout(100)
    }
    assert.ok(JSON.parse(readFileSync(cryptoState, 'utf8')).os_crypt?.encrypted_key)
  }
  music = await _electron.launch({ executablePath: require('electron'), args: ['.'], cwd: root, env: { ...env, OXLYC_MUSIC_PROCESS: '1' } })
  const musicPage = await music.firstWindow()
  await musicPage.waitForLoadState('load')
  assert.deepEqual(await music.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMinimumSize()), [480, 440])
  await music.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(640, 600))
  assert.equal(await musicPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await music.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820))
  assert.equal(await musicPage.locator('#deepseekApiKey').isVisible(), false)
  assert.match(await musicPage.locator('.provider-pill').innerText(), /共享/)
  const musicPid = await music.evaluate(() => process.pid)
  await page.waitForTimeout(2000)
  const skip = page.getByRole('button', { name: '跳过', exact: true }).first()
  if (await skip.isVisible()) await skip.click()
  else await page.getByText('新建空白项目', { exact: false }).first().click()
  const button = page.getByRole('button', { name: '打开或唤起音乐工作台' })
  await button.waitFor({ timeout: 15000 })
  const settingsView = await page.evaluate(() => window.oxlycDesktop.music.getSettings())
  assert.equal(settingsView.settings.analysisApiMode, 'general')
  await page.evaluate(settings => window.oxlycDesktop.music.setSettings({
    ...settings, analysisApiMode: 'custom', analysisBaseUrl: 'https://analysis.example/v1', analysisModel: 'fixture-analysis',
    analysisApiKey: 'fixture-analysis-key', elevenLabsApiKey: 'fixture-eleven-key', freesoundApiKey: 'fixture-freesound-key',
  }), settingsView.settings)
  const companionView = await musicPage.evaluate(() => window.musicApp.sharedSettings())
  assert.equal(companionView.hasElevenLabsApiKey, true)
  assert.equal(companionView.hasFreesoundApiKey, true)
  assert.equal(JSON.stringify(companionView).includes('fixture-eleven-key'), false)
  assert.equal(await music.evaluate(() => {
    const credentials = globalThis.oxlycMusicIntegration.credentials
    return credentials('analysis').apiKey === 'fixture-analysis-key'
      && credentials('music').apiKey === 'fixture-eleven-key'
      && new URL(credentials('music').endpoint).hostname === 'api.elevenlabs.io'
      && credentials('freesound').apiKey === 'fixture-freesound-key'
  }), true)
  await page.evaluate(settings => window.oxlycDesktop.music.setSettings({ ...settings, analysisApiMode: 'general', elevenLabsApiKey: '' }), companionView.settings)
  const refreshedView = await musicPage.evaluate(() => window.musicApp.sharedSettings())
  assert.equal(refreshedView.settings.analysisApiMode, 'general')
  assert.equal(refreshedView.hasElevenLabsApiKey, false)
  assert.equal(refreshedView.hasFreesoundApiKey, true)
  console.log('PASS: real host/companion IPC saves independent encrypted keys, keeps them out of settings views, and reads changes without restart')
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await music.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
  await button.click()
  await page.waitForTimeout(500)
  assert.equal(await music.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()), false)
  assert.equal((await rpc('window', { action: 'focus' })).pid, musicPid)
  await Promise.all([page.evaluate(() => window.oxlycDesktop.music.open()), page.evaluate(() => window.oxlycDesktop.music.open())])
  assert.equal((await rpc('window', { action: 'focus' })).pid, musicPid)
  assert.equal(await music.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
  console.log('PASS: repeated/rapid clicks restore and focus one existing music process')
  await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
  assert.equal(await music.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()), false)
  await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore())
  const target = await rpc('host', { action: 'target' })
  const context = await musicPage.evaluate(() => window.musicApp.canvasContext())
  assert.equal(context.colorScheme, await page.locator('html').getAttribute('data-mantine-color-scheme'))
  await musicPage.evaluate(() => window.dispatchEvent(new Event('focus')))
  await musicPage.waitForFunction(theme => document.documentElement.dataset.theme === theme, context.colorScheme)
  const wav = Buffer.alloc(44 + 16000 * 20)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  for (let i = 0; i < (wav.length - 44) / 2; i++) wav.writeInt16LE(Math.round(Math.sin(i / 8000 * Math.PI * 2 * (Math.floor(i / 4000) % 2 ? 1200 : 150)) * 9000), 44 + i * 2)
  const filePath = path.join(temp, 'test-music.wav'); writeFileSync(filePath, wav)
  const result = await rpc('host', { action: 'import', item: { id: 'e2e-track', filePath, title: '音乐集成测试', target } })
  assert.equal(result.imported, true)
  // Exercise the real renderer contextmenu -> preload -> native menu -> queue path.
  await music.evaluate(({ Menu }) => {
    const build = Menu.buildFromTemplate
    Menu.buildFromTemplate = template => {
      const menu = build.call(Menu, template)
      if (template[0]?.label === '添加到当前画布') menu.popup = () => template[0].click()
      return menu
    }
  })
  await musicPage.evaluate(filePath => {
    generatedFilePath = filePath
    currentAnalysis = { title: '右键音乐测试' }
    document.getElementById('player').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
  }, filePath)
  await musicPage.waitForFunction(() => document.getElementById('status').textContent.includes('已添加到画布'))
  console.log('PASS: right-click menu imports music through its preload and queue')
  // Use synthetic network responses in the isolated companion to exercise adoption.
  const customMusicRoot = path.join(temp, 'chosen-music-folder')
  await music.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, customMusicRoot)
  await musicPage.locator('#storageMenuButton').click()
  await musicPage.locator('#chooseStorage').click()
  await musicPage.waitForFunction(folder => document.getElementById('storagePath').textContent === folder, customMusicRoot)
  assert.equal((await musicPage.evaluate(() => window.musicApp.getStorage())).root, customMusicRoot)
  await musicPage.locator('#storageMenuButton').click()
  await music.evaluate((_electron, audioBase64) => {
    let analysisCalls = 0
    const audio = Buffer.from(audioBase64, 'base64')
    globalThis.musicNetworkAudit = []
    globalThis.fetch = async (url) => {
      if (String(url).startsWith('https://analysis.example/')) {
        const payload = analysisCalls++ === 0
          ? { input_kind: 'brief', intent: '英雄登场', assumptions: ['音乐建议'], reference_queries: [{ work: 'Superman', track: 'Main Title', artist: 'John Williams' }] }
          : { title: '英雄登场', story_summary: '英雄感配乐需求', emotional_arc: ['蓄势', '展开'], beat_map: [{ start_second: 0, end_second: 60, plot_truth: '音乐阶段建议', music_requirement: '逐步增强' }], concept_options: ['庄重', '热血', '神秘'].map(name => ({ name, fit_reason: '配乐方向建议', search_queries: ['heroic orchestral'], generation_prompt: 'Heroic instrumental orchestral music.' })) }
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) }
      }
      if (String(url).startsWith('https://itunes.apple.com/search?')) return { ok: true, json: async () => ({ results: [{ kind: 'song', trackId: 1, trackName: 'Superman Main Title', artistName: 'John Williams', collectionName: 'Superman', trackViewUrl: 'https://music.apple.com/us/album/score/1' }] }) }
      if (String(url).startsWith('https://freesound.org/apiv2/search/text/')) return {
        ok: true,
        json: async () => ({ results: [1, 2, 3].map(index => ({ id: 100 + index, name: index === 1 ? '直接采用测试' : `接续试听测试 ${index}`, username: 'Fixture', duration: 20, license: 'CC0', url: `https://freesound.org/s/${100 + index}/`, previews: { 'preview-hq-mp3': `https://fixture.invalid/music-${index}.mp3` } })) }),
      }
      if (String(url).startsWith('https://fixture.invalid/music-')) {
        globalThis.musicNetworkAudit.push(url)
        return { ok: true, arrayBuffer: async () => audio.buffer.slice(audio.byteOffset, audio.byteOffset + audio.byteLength) }
      }
      throw new Error('Unexpected network request in music adoption test')
    }
  }, wav.toString('base64'))
  await page.evaluate(async () => {
    const current = await window.oxlycDesktop.music.getSettings()
    await window.oxlycDesktop.music.setSettings({ ...current.settings, analysisApiMode: 'custom' })
  })
  await musicPage.locator('#script').fill('英雄登场')
  await musicPage.locator('#analyze').click()
  await musicPage.waitForFunction(() => document.getElementById('analysisTitle').textContent === '英雄登场')
  assert.equal(await musicPage.locator('#summaryLabel').innerText(), '需求理解')
  assert.equal(await musicPage.locator('#referenceSources article').count(), 1)
  await musicPage.locator('.approve-concept').first().click()
  console.log('PASS: real single-input IPC accepts a four-character brief, retrieves reference metadata and produces three music directions')
  await page.evaluate(() => { window.musicDeliveries = []; window.oxlycDesktop.music.onDelivery(({ delivery }) => window.musicDeliveries.push(delivery)) })
  await musicPage.evaluate(async () => {
    const result = await window.musicApp.autoSearch({ provider: 'freesound', query: 'fixture', minDuration: 3, maxDuration: 20 })
    if (!result.ok) throw new Error(result.error)
    document.getElementById('emptyState').classList.add('hidden')
    document.getElementById('analysisResult').classList.remove('hidden')
    document.getElementById('directionsPanel').classList.add('hidden')
    document.getElementById('acquisitionSection').classList.remove('hidden')
    renderCandidate(result, 'freesound')
  })
  await musicPage.emulateMedia({ reducedMotion: 'no-preference' })
  await musicPage.locator('#candidateSpectrum').scrollIntoViewIfNeeded()
  await musicPage.waitForFunction(() => document.getElementById('candidatePlayer').duration === 20 && !document.getElementById('candidatePlayer').paused)
  await musicPage.waitForFunction(() => document.getElementById('prefetchStatus').textContent.includes('已就绪'))
  assert.deepEqual(await music.evaluate(() => globalThis.musicNetworkAudit), ['https://fixture.invalid/music-1.mp3', 'https://fixture.invalid/music-2.mp3'])
  await musicPage.waitForFunction(() => {
    const canvas = document.getElementById('candidateSpectrum')
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    return pixels.some((value, i) => i % 4 === 3 && value > 100)
  })
  await musicPage.locator('#adoptCandidate').click()
  await musicPage.waitForFunction(() => document.getElementById('adoptCandidate').textContent === '已加入声音组')
  const deliveries = await page.evaluate(() => window.musicDeliveries)
  const adoptedPath = await musicPage.evaluate(() => currentCandidate.filePath)
  assert.equal(path.dirname(adoptedPath), path.join(customMusicRoot, 'adopted-music'))
  assert.equal(readFileSync(adoptedPath).length, wav.length)
  assert.ok(readFileSync(path.join(settings, 'music-workbench', 'music-storage.json'), 'utf8').includes('chosen-music-folder'))
  assert.equal(deliveries.length, 1)
  assert.equal(deliveries[0].asset.name, '直接采用测试')
  assert.equal(deliveries[0].license, 'CC0')
  assert.equal(deliveries[0].target.canvasId, target.canvasId)
  await musicPage.locator('#adoptCandidate').click()
  assert.equal((await page.evaluate(() => window.musicDeliveries)).length, 1, 'Repeated adoption must not deliver another node')
  await musicPage.locator('#candidatePlayer').evaluate(player => { player.currentTime = player.duration - 0.08 })
  await musicPage.waitForFunction(() => document.getElementById('candidatePosition').textContent === '候选 2 / 3' && !document.getElementById('candidatePlayer').paused)
  await musicPage.waitForFunction(() => document.getElementById('prefetchStatus').textContent.includes('已就绪'))
  assert.deepEqual(await music.evaluate(() => globalThis.musicNetworkAudit), ['https://fixture.invalid/music-1.mp3', 'https://fixture.invalid/music-2.mp3', 'https://fixture.invalid/music-3.mp3'])
  await musicPage.locator('#candidatePlayer').evaluate(player => { player.currentTime = player.duration - 0.08 })
  await musicPage.waitForFunction(() => document.getElementById('candidatePosition').textContent === '候选 3 / 3' && !document.getElementById('candidatePlayer').paused)
  await musicPage.locator('#candidatePlayer').evaluate(player => { player.currentTime = player.duration - 0.08 })
  await musicPage.waitForFunction(() => document.getElementById('candidatePlayer').ended)
  assert.match(await musicPage.locator('#prefetchStatus').innerText(), /已试听完/)
  assert.equal((await music.evaluate(() => globalThis.musicNetworkAudit)).length, 3)
  console.log('PASS: real local-file frequency visualization, next-file prefetch and sequential 1 → 2 → 3 playback without duplicate downloads')
  const direct = await musicPage.evaluate(filePath => window.musicApp.adoptFile({ filePath, title: '本地配乐采用' }), filePath)
  assert.equal(direct.ok, true)
  assert.equal(direct.canvas.imported, true)
  console.log('PASS: actual adopt button saves music/license, imports into current canvas and deduplicates clicks; local adoption also succeeds')
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(temp, 'canvas.png') })
  assert.ok((await page.locator('body').innerText()).includes('音乐集成测试') || await page.locator('input').evaluateAll(inputs => inputs.some(input => input.value === '音乐集成测试')))
  await musicPage.screenshot({ path: path.join(temp, 'music.png') })
  console.log('PASS: music copied into project and delivered to canvas; screenshots:', temp)
  await music.close(); music = null
  await button.click()
  for (let n = 0; n < 60; n++) { try { spawnedPid = (await rpc('window', { action: 'focus' })).pid; break } catch { await page.waitForTimeout(200) } }
  assert.ok(spawnedPid && spawnedPid !== musicPid)
  console.log('PASS: first click starts music PID', spawnedPid)
  // Playwright close() kills the entire process tree; exit the application itself.
  await host.evaluate(({ app }) => { setTimeout(() => app.exit(0), 50) })
  await new Promise(resolve => setTimeout(resolve, 1500))
  host = null
  assert.equal((await rpc('window', { action: 'focus' })).pid, spawnedPid)
  console.log('PASS: first click launches a detached process that survives host exit')
} finally {
  if (host) await host.close().catch(() => {})
  if (music) await music.close().catch(() => {})
  if (spawnedPid) { try { process.kill(spawnedPid) } catch {} }
}
