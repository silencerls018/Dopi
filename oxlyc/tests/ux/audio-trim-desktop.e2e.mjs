// Real local protocol + production UI; separate user data and projects, no model calls.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-audio-trim-'))
const output = path.join(root, '.artifacts/audio-trim-desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('force-device-scale-factor','1');app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
try {
  page = await app.firstWindow(); page.setDefaultTimeout(25000)
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
  const projectRoot = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const node = { id: 'audio-in-shots', kind: 'audio', categoryId: 'shots', title: 'take.dialogue.v2', position: { x: 180, y: 180 },
      status: 'success', meta: { audioTag: 'voice' }, result: { id: 'a', type: 'audio',
        url: 'oxlyc-local://asset/audio-library-test/assets/voice.wav', createdAt: 200, model: 'fixture' } }
    const record = await window.oxlycDesktop.projects.create({ id: 'audio-library-test', name: '声音库隔离验收', version: 2,
      payload: { generationCanvas: { nodes: [node], edges: [], groups: [], selectedNodeIds: [] } } })
    return record.lastKnownRootPath
  })
  const rate = 16000, seconds = 8, wav = Buffer.alloc(44 + rate * seconds * 2)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  for (let i = 0; i < rate * seconds; i++) {
    const t = i / rate, envelope = .15 + .85 * Math.abs(Math.sin(t * 7.2) * Math.cos(t * 1.9))
    wav.writeInt16LE(Math.round(Math.sin(t * 2 * Math.PI * 220) * envelope * (t < 4 ? 2200 : 24000)), 44 + i * 2)
  }
  fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
  const audioFile = path.join(projectRoot, 'assets/voice.wav')
  fs.writeFileSync(audioFile, wav)
  await page.evaluate(() => { location.hash = '/studio?projectId=audio-library-test' }); await page.reload()
  await page.locator('.canvas-category-strip').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  const nav = page.locator('.canvas-category-strip')
  const dialog = page.getByRole('dialog', { name: '裁剪音频' })
  const start = dialog.getByRole('textbox', { name: '起点（秒）', exact: true })
  const end = dialog.getByRole('textbox', { name: '终点（秒）', exact: true })
  const sourceNode = page.locator('[data-node-id="audio-in-shots"]')
  await sourceNode.click({ position: { x: 12, y: 6 } })
  const nodeToolbar = page.getByRole('toolbar', { name: '音频工具', exact: true })
  await nodeToolbar.waitFor()
  await page.screenshot({ path: path.join(output, 'node-audio-toolbar.png') })
  await nodeToolbar.getByRole('button', { name: '裁剪音频', exact: true }).click()
  await dialog.locator('[data-waveform-status=ready]').waitFor()
  await start.fill('2'); await end.fill('6')
  const trimMedia = dialog.locator('audio')
  const waitTrimPlaying = () => page.waitForFunction(() => {
    const a = document.querySelector('[data-audio-trim-dialog] audio')
    return a && !a.paused && a.currentTime > 2.05
  })
  // Modal Space owns the key sequence even while Close/Save/handles have focus.
  await dialog.locator('.oxlyc-feedback__close').focus()
  await page.keyboard.press('Space'); await waitTrimPlaying()
  assert.equal(await dialog.isVisible(), true, 'Space on the focused close button plays instead of closing')
  await page.keyboard.press('Space')
  assert.equal(await trimMedia.evaluate(a => a.paused), true)
  const pausedTime = await trimMedia.evaluate(a => a.currentTime)
  await page.keyboard.press('Space')
  await page.waitForFunction(pausedTime => {
    const a = document.querySelector('[data-audio-trim-dialog] audio')
    return a && !a.paused && a.currentTime > pausedTime + .05
  }, pausedTime)
  assert.ok(await trimMedia.evaluate(a => a.currentTime) >= pausedTime, 'Space resumes from the paused position')
  await page.keyboard.down('Space'); await page.keyboard.down('Space')
  assert.equal(await trimMedia.evaluate(a => a.paused), true, 'auto-repeat does not toggle repeatedly')
  await page.keyboard.up('Space')
  assert.equal(await trimMedia.evaluate(a => a.paused), true, 'keyup does not toggle a second time')
  await dialog.getByRole('button', { name: '另存为新音频', exact: true }).focus()
  await page.keyboard.press('Space'); await waitTrimPlaying()
  await page.keyboard.press('Space')
  assert.equal(await dialog.isVisible(), true, 'Space does not activate the focused save button')
  assert.equal(await page.locator('[data-space-pan="true"]').count(), 0, 'modal playback does not activate canvas pan')
  assert.equal(await sourceNode.locator('audio').evaluate(a => a.paused), true, 'underlying node audio stays paused')
  const nameInput = dialog.getByRole('textbox', { name: '新音频名称' })
  const originalName = await nameInput.inputValue()
  await nameInput.focus(); await page.keyboard.press('End'); await page.keyboard.press('Space')
  assert.equal(await nameInput.inputValue(), originalName + ' ', 'Space remains text input in the name field')
  assert.equal(await trimMedia.evaluate(a => a.paused), true)
  await nameInput.fill(originalName)
  await end.focus(); await page.keyboard.press('Space')
  assert.equal(await trimMedia.evaluate(a => a.paused), true, 'editing a time does not trigger playback')
  await end.fill('6')
  await dialog.getByRole('slider', { name: '起点（秒）', exact: true }).focus()
  await page.keyboard.press('Space'); await waitTrimPlaying()
  await page.keyboard.press('Space')
  assert.equal(await trimMedia.evaluate(a => a.paused), true, 'Space works while a trim handle has focus')
  const waveformBox = await dialog.locator('.audio-trim-track').boundingBox()
  assert.ok(waveformBox.height >= 128, 'editor uses a full-size waveform')
  const selectionHandle = await dialog.getByRole('slider', { name: '起点（秒）', exact: true }).boundingBox()
  assert.ok(Math.abs(selectionHandle.x + selectionHandle.width / 2 - waveformBox.x - waveformBox.width / 4) < 2, 'handle aligns exactly with waveform time')
  await dialog.screenshot({ path: path.join(output, 'trim-editor-dark.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await dialog.screenshot({ path: path.join(output, 'trim-editor-light.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'dark'))
  await dialog.getByRole('button', { name: '重置选段', exact: true }).click()
  assert.equal(Number(await start.inputValue()), 0)
  assert.equal(Number(await end.inputValue()), 8)
  await start.fill('.5'); await end.fill('1.5')
  await dialog.getByRole('textbox', { name: '新音频名称' }).fill('来自节点的选段')
  await dialog.getByRole('button', { name: '另存为新音频', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await sourceNode.click({ button: 'right', position: { x: 12, y: 6 } })
  await page.getByRole('menuitem', { name: '裁剪音频', exact: true }).click()
  await dialog.waitFor()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  const library = page.locator('[data-canvas-orb-board=audio]')
  await library.waitFor()
  const cards = library.locator('[data-orb-node][data-kind=audio]')
  await cards.first().waitFor()
  await page.getByRole('tab', { name: /^人声/ }).click()
  const sourceCard = cards.filter({ hasText: 'take.dialogue.v2' })
  const save = dialog.getByRole('button', { name: '另存为新音频', exact: true })
  const open = async card => {
    await card.locator('.audio-waveform-name').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '裁剪音频', exact: true }).click()
    await dialog.waitFor()
    await dialog.locator('[data-waveform-status=ready]').waitFor()
    await page.waitForFunction(() => document.querySelector('[data-audio-trim-dialog] audio')?.duration > 0)
  }
  const projectJson = path.join(projectRoot, '.oxlyc/project.json')
  const before = JSON.parse(fs.readFileSync(projectJson, 'utf8')).payload.generationCanvas
  await open(sourceCard)
  assert.equal(await dialog.getByRole('textbox', { name: '新音频名称' }).inputValue(), 'take.dialogue.v2（裁剪）')
  await start.fill('5'); await end.fill('2')
  assert.equal(await save.isDisabled(), true, 'reversed range is rejected')
  await start.fill('0'); await end.fill('9')
  assert.equal(await save.isDisabled(), true, 'out-of-bounds range is rejected')
  await start.fill('1.25'); await end.fill('2.75')
  const fromHandle = dialog.getByRole('slider', { name: '起点（秒）', exact: true })
  await fromHandle.focus(); await page.keyboard.press('ArrowRight')
  assert.ok(Number(await start.inputValue()) > 1.25, 'slider updates the time field')
  const handleBox = await fromHandle.boundingBox()
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 24, handleBox.y + handleBox.height / 2, { steps: 5 })
  await page.mouse.up()
  assert.ok(Number(await start.inputValue()) > 1.4, 'dragging a trim boundary updates the time field')
  await start.fill('1.25')
  await dialog.getByRole('button', { name: '试听选段', exact: true }).click()
  await page.waitForFunction(() => { const a = document.querySelector('[data-audio-trim-dialog] audio'); return a && !a.paused && a.currentTime >= 1.25 && a.currentTime < 2.75 })
  await page.waitForFunction(() => { const a = document.querySelector('[data-audio-trim-dialog] audio'); return a && a.paused && Math.abs(a.currentTime - 2.75) < .05 })
  await page.screenshot({ path: path.join(output, 'trim-selection.png') })
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await cards.count(), 2, 'cancel does not add an audio asset; the node-saved clip remains')
  assert.deepEqual(fs.readFileSync(audioFile), wav)
  await open(sourceCard)
  await start.fill('1.25'); await end.fill('2.75')
  await save.click()
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.querySelectorAll('[data-canvas-orb-board=audio] [data-orb-node][data-kind=audio]').length === 3)
  const trimmed = cards.filter({ hasText: '（裁剪）' })
  await trimmed.locator('[data-waveform-status=ready]').waitFor()
  const trimmedMedia = trimmed.locator('audio')
  const url = await trimmedMedia.getAttribute('src')
  assert.ok(Math.abs(await trimmedMedia.evaluate(a => a.duration) - 1.5) < .01)
  await trimmed.getByRole('button', { name: /^播放 / }).click()
  await page.waitForFunction(url => { const a = [...document.querySelectorAll('[data-orb-node] audio')].find(a => a.src === url); return a && !a.paused && a.currentTime > .1 }, url)
  await trimmedMedia.evaluate(a => a.pause())
  assert.deepEqual(fs.readFileSync(audioFile), wav, 'trimming retains every byte of the source')
  const after = JSON.parse(fs.readFileSync(projectJson, 'utf8')).payload.generationCanvas
  assert.deepEqual(after.nodes, before.nodes, 'trimming does not modify or add canvas nodes')
  assert.deepEqual(after.edges, before.edges, 'trimming does not alter existing connections')
  const tags = JSON.parse(fs.readFileSync(path.join(projectRoot, '.oxlyc/audio-classifications.json'), 'utf8'))
  const relative = new URL(url).pathname.split('/').slice(2).map(decodeURIComponent).join('/')
  assert.equal(tags[relative], 'voice', 'trimmed audio inherits its sound classification')
  const saved = path.join(projectRoot, relative)
  assert.ok(fs.existsSync(saved))
  await page.reload()
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  await page.getByRole('tab', { name: /^人声/ }).click()
  await trimmed.waitFor()
  assert.equal(await cards.count(), 3, 'original and both node/library trims remain after reload')
  await cards.filter({ hasText: '来自节点的选段' }).locator('[data-waveform-status=ready]').waitFor()
  const nodeSavedCard = cards.filter({ hasText: '来自节点的选段' })
  await nodeSavedCard.getByRole('button', { name: /^播放 / }).click()
  const nodeSavedUrl = await nodeSavedCard.locator('audio').getAttribute('src')
  await page.waitForFunction(url => { const a = [...document.querySelectorAll('[data-orb-node] audio')].find(a => a.src === url); return a && !a.paused && a.currentTime > .1 }, nodeSavedUrl)
  assert.equal(await nodeSavedCard.locator('audio').evaluate(a => a.duration), 1)
  await nodeSavedCard.locator('audio').evaluate(a => a.pause())
  await open(trimmed)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await library.isVisible(), true, 'Escape only closes the trim dialog')
  await page.screenshot({ path: path.join(output, 'saved-audio.png') })
  await trimmed.getByRole('button', { name: /^重命名声音/ }).click()
  const titleInput = library.getByRole('textbox', { name: /^重命名声音/ })
  await titleInput.fill('片头对白')
  await titleInput.press('Enter')
  const renamed = cards.filter({ hasText: '片头对白' })
  await renamed.waitFor()
  await page.waitForFunction(async url => {
    const project = await window.oxlycDesktop.projects.read('audio-library-test')
    return project.payload.audioAssetNames?.[url] === '片头对白'
  }, url)
  await page.reload()
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  await renamed.locator('[data-waveform-status=ready]').waitFor()
  assert.equal(await renamed.locator('audio').getAttribute('src'), url)
  const loadedDuration = locator => locator.locator('audio').evaluate(async audio => {
    if (!Number.isFinite(audio.duration)) {
      await new Promise((resolve, reject) => {
        audio.addEventListener('loadedmetadata', resolve, { once: true })
        audio.addEventListener('error', reject, { once: true })
        audio.preload = 'metadata'
        audio.load()
      })
    }
    return audio.duration
  })
  assert.ok(Math.abs(await loadedDuration(renamed) - 1.5) < .01)
  await renamed.click({ modifiers: ['Control'], position: { x: 8, y: 8 } })
  await nodeSavedCard.click({ modifiers: ['Control'], position: { x: 8, y: 8 } })
  await nodeSavedCard.click({ button: 'right' })
  const join = page.getByRole('menuitem', { name: '拼接音频（2 段）' })
  assert.match(await join.getAttribute('title'), /^片头对白 → /)
  await join.click()
  const joined = cards.filter({ hasText: '片头对白（拼接）' })
  await joined.locator('[data-waveform-status=ready]').waitFor()
  assert.ok(Math.abs(await loadedDuration(joined) - 2.5) < .01)
  assert.deepEqual(fs.readFileSync(audioFile), wav)
  // The sidebar and main canvas use the same join action as the audio board.
  const assetRail = page.getByRole('button', { name: '素材库', exact: true }).first()
  const sidebar = page.getByRole('region', { name: '浏览全部素材' })
  if (!await sidebar.isVisible()) await assetRail.click()
  await sidebar.waitFor()
  const rows = sidebar.locator('[data-audio-asset-row=true]')
  const voiceRow = rows.filter({ hasText: '来自节点的选段' })
  const titleRow = page.getByRole('group', { name: '片头对白', exact: true })
  await voiceRow.click({ modifiers: ['Control'], position: { x: 6, y: 6 } })
  await titleRow.click({ modifiers: ['Control'], position: { x: 6, y: 6 } })
  await voiceRow.click({ button: 'right' })
  const sidebarJoin = page.getByRole('menuitem', { name: '拼接音频（2 段）' })
  assert.match(await sidebarJoin.getAttribute('title'), /^来自节点的选段 → 片头对白$/)
  await sidebarJoin.click()
  // The context menu can extend beyond the auto-hiding panel. Return the
  // pointer to the rail before checking the joined file in the same library.
  await assetRail.hover()
  await sidebar.waitFor()
  await rows.filter({ hasText: '来自节点的选段（拼接）' }).waitFor()
  await page.locator('.canvas-category-strip').hover()
  if (await sidebar.isVisible()) await sidebar.waitFor({ state: 'hidden', timeout: 1500 }).catch(() => assetRail.click())
  await nav.getByRole('button', { name: '分镜', exact: true }).click()
  await sourceNode.click({ button: 'right', position: { x: 12, y: 6 } })
  await page.getByRole('menuitem', { name: '复制节点', exact: true }).click()
  await sourceNode.click({ position: { x: 12, y: 6 } })
  await page.keyboard.press('Control+a')
  await page.locator('.generation-canvas-v2__selection-bounds').waitFor()
  await sourceNode.click({ button: 'right', position: { x: 12, y: 6 } })
  await page.getByRole('menuitem', { name: '拼接音频（2 段）' }).click()
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  const fromCanvas = cards.filter({ hasText: 'take.dialogue.v2（拼接）' })
  await fromCanvas.waitFor()
  assert.ok(Math.abs(await loadedDuration(fromCanvas) - 16) < .01)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ projectRoot, source: audioFile, saved,
    trimmedDuration: 1.5, segmentPreview: true, invalidRangeRejected: true, sliderKeyboard: true, sliderDrag: true,
    nodeToolbar: true, nodeContextMenu: true, nodeSaveDuration: 1, waveformAlignedHandles: true, resetSelection: true, themes: ['dark', 'light'],
    spacePlayPauseResume: true, spaceRepeatIgnored: true, spaceInputsPreserved: true, spaceDoesNotSaveCloseOrPan: true,
    cancellationPreservesSource: true, sourceBytesUnchanged: true, canvasUnchanged: true, classification: 'voice',
    persistedAfterReload: true, fileOnlyEntry: true, errors }, null, 2))
  console.log('PASS: trimming, inline rename, multi-select join from the audio board, sidebar and canvas, duration and source preservation')
} catch (error) {
  if (page) {
    console.error((await page.locator('body').innerText()).slice(-3000))
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  }
  throw error
} finally { await app.close() }
