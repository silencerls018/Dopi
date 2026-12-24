// Real local protocol + production UI; separate user data and projects, no model calls.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-audio-library-'))
const output = path.join(root, '.artifacts/audio-library-deletion')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('force-device-scale-factor','1');app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "const originalFetch=global.fetch;global.fetch=async(url,init={})=>{if(!String(url).startsWith('https://api.elevenlabs.io/'))return originalFetch(url,init);",
  "if(init.method==='POST')throw new Error('Unexpected upload');",
  "if(String(url).endsWith('/v1/models'))return Response.json([{model_id:'voice-conversion',name:'Fixture',can_do_voice_conversion:true}]);",
  "if(String(url).includes('/v2/voices?'))return Response.json({voices:[],has_more:false});return Response.json({});};",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:workspace:delete-files')globalThis.audioDeleteBatches?.push(args[1].relativePaths);",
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
async function runChecks() {
  page = await app.firstWindow(); page.setDefaultTimeout(25000)
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
  const multiDelete = process.argv.includes('--multi-delete')
  const projectRoot = await page.evaluate(async multiDelete => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    if (multiDelete) return
    const node = { id: 'audio-in-shots', kind: 'audio', categoryId: 'shots', title: '音量起伏验收', position: { x: 180, y: 180 },
      status: 'success', meta: { audioTag: 'voice' }, result: { id: 'a', type: 'audio',
        url: 'oxlyc-local://asset/audio-library-test/assets/voice.wav', createdAt: 200, model: 'fixture' } }
    const record = await window.oxlycDesktop.projects.create({ id: 'audio-library-test', name: '声音库隔离验收', version: 2,
      payload: { generationCanvas: { nodes: [node], edges: [], groups: [], selectedNodeIds: [] } } })
    return record.lastKnownRootPath
  }, multiDelete)
  const rate = 16000, seconds = 8, wav = Buffer.alloc(44 + rate * seconds * 2)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  for (let i = 0; i < rate * seconds; i++) {
    const t = i / rate, envelope = .15 + .85 * Math.abs(Math.sin(t * 7.2) * Math.cos(t * 1.9))
    wav.writeInt16LE(Math.round(Math.sin(t * 2 * Math.PI * 220) * envelope * (t < 4 ? 2200 : 24000)), 44 + i * 2)
  }
  if (multiDelete) {
    const { verifyAudioMultiDelete } = await import('./audio-library-multi-delete.mjs')
    await verifyAudioMultiDelete({ app, page, temp, wav })
    return
  }
  fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
  const audioFile = path.join(projectRoot, 'assets/voice.wav')
  fs.writeFileSync(audioFile, wav)
  await page.evaluate(() => { location.hash = '/studio?projectId=audio-library-test' }); await page.reload()
  await page.locator('[data-node-id="audio-in-shots"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  const nav = page.locator('.canvas-category-strip')
  const nodeBox = await page.locator('[data-node-id="audio-in-shots"]').boundingBox()
  assert.ok(nodeBox.width / nodeBox.height > 4, 'canvas audio is a horizontal strip')
  await page.screenshot({ path: path.join(output, 'canvas-audio-strip.png') })
  await nav.getByRole('button', { name: '成果', exact: true }).click()
  await page.getByRole('tab', { name: /^声音/ }).click()
  const card = page.locator('[data-orb-node][data-kind=audio]')
  assert.equal(await card.count(), 1)
  await card.locator('[data-waveform-status=ready]').waitFor()
  assert.equal(await card.locator('audio').evaluate(a => a.paused), true, 'waveform loads without playing')
  await card.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '重命名声音' }).click()
  const rename = card.getByRole('textbox')
  await rename.fill('取消此名称')
  await rename.press('Escape')
  await card.getByRole('button', { name: /^重命名声音/ }).click()
  await rename.fill('旁白第二段')
  await rename.press('Enter')
  await card.getByRole('button', { name: '重命名声音 · 旁白第二段' }).waitFor()
  await page.waitForFunction(async () => {
    const project = await window.oxlycDesktop.projects.read('audio-library-test')
    return project.payload.generationCanvas.nodes.some(node => node.id === 'audio-in-shots' && node.title === '旁白第二段')
  })
  const media = card.locator('audio'), box = await card.boundingBox()
  assert.ok(box.width / box.height > 3, 'results use horizontal strips')
  await card.getByRole('button', { name: /^播放 / }).click()
  await page.waitForFunction(() => { const a = document.querySelector('[data-orb-node] audio'); return a && !a.paused && a.currentTime > 0.2 })
  await card.locator('[data-waveform-status=ready]').waitFor()
  const wave = card.locator('.audio-waveform-display')
  const waveBox = await wave.boundingBox()
  const worldBefore = await page.locator('[data-orb-board-world]').getAttribute('style')
  const cardBefore = await card.getAttribute('style')
  await page.mouse.move(waveBox.x + waveBox.width * .1, waveBox.y + waveBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(waveBox.x + waveBox.width * .75, waveBox.y + waveBox.height / 2, { steps: 16 })
  await page.mouse.up()
  await page.waitForFunction(() => { const a = document.querySelector('[data-orb-node] audio'); return a.currentTime > 5 && a.currentTime < 7.5 })
  assert.equal(await page.locator('[data-orb-board-world]').getAttribute('style'), worldBefore, 'seeking does not pan canvas')
  assert.equal(await card.getAttribute('style'), cardBefore, 'seeking does not drag the audio card')
  const pixels = await wave.locator('canvas').first().evaluate(canvas => {
    const ctx = canvas.getContext('2d'), pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const halves = [0, 0]
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) if (pixels[(y * canvas.width + x) * 4 + 3]) halves[x < canvas.width / 2 ? 0 : 1]++
    return halves
  })
  assert.ok(pixels[1] > pixels[0] * 2, `waveform reflects real amplitude changes: ${pixels}`)
  await media.evaluate(a => a.pause())
  await card.screenshot({ path: path.join(output, 'audio-strip-detail.png') })
  await page.screenshot({ path: path.join(output, 'results-waveform.png') })
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  await page.locator('[data-canvas-orb-board=audio]').waitFor()
  await card.locator('[data-waveform-status=ready]').waitFor()
  assert.equal(await card.count(), 1)
  await page.getByRole('tab', { name: /^人声/ }).click()
  await card.waitFor()
  await card.locator('.audio-waveform-name').click({ button: 'right' })
  await page.getByRole('menuitemradio', { name: '音乐', exact: true }).click()
  await card.waitFor({ state: 'hidden' })
  await page.getByRole('tab', { name: /^音乐/ }).click(); await card.waitFor()
  await nav.getByRole('button', { name: '分镜', exact: true }).click()
  // Delete only the canvas node through the normal canvas keyboard path.
  await page.locator('[data-node-id="audio-in-shots"]').click({ position: { x: 12, y: 12 } })
  await page.keyboard.press('Delete')
  await page.locator('[data-node-id="audio-in-shots"]').waitFor({ state: 'hidden' })
  await page.waitForFunction(async () => { const r = await window.oxlycDesktop.projects.read('audio-library-test'); return r.payload.generationCanvas.nodes.length === 0 })
  assert.ok(fs.existsSync(audioFile), 'deleting the node preserves the file')
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  await page.getByRole('tab', { name: /^音乐/ }).click(); await card.waitFor()
  await page.reload(); await nav.getByRole('button', { name: '声音', exact: true }).click()
  await page.getByRole('tab', { name: /^音乐/ }).click(); await card.waitFor()
  assert.equal(await card.count(), 1, 'one durable asset survives node deletion and reload')
  await card.locator('[data-waveform-status=ready]').waitFor()
  await page.screenshot({ path: path.join(output, 'audio-library-after-node-deletion.png') })
  const tags = JSON.parse(fs.readFileSync(path.join(projectRoot, '.oxlyc/audio-classifications.json'), 'utf8'))
  assert.equal(tags['assets/voice.wav'], 'music')
  // Waveform fetch failure must not reroute or mute native audio playback.
  await page.addInitScript(() => {
    const fetch = window.fetch
    window.__restoreAudioFetch = () => { window.fetch = fetch }
    window.fetch = (...args) => String(args[0]).includes('voice.wav') ? Promise.reject(new Error('fixture waveform fetch failure')) : fetch(...args)
  })
  await page.reload(); await nav.getByRole('button', { name: '声音', exact: true }).click()
  await page.getByRole('tab', { name: /^全部声音/ }).click()
  const fallbackMedia = card.locator('audio')
  await card.getByRole('button', { name: /^播放 / }).click()
  await card.locator('[data-waveform-status=error]').waitFor()
  await page.waitForFunction(() => { const a = document.querySelector('[data-orb-node] audio'); return a && !a.paused && !a.muted && a.currentTime > .2 })
  await fallbackMedia.evaluate(a => a.pause())
  await page.evaluate(() => window.__restoreAudioFetch())
  assert.equal(await card.getByRole('button', { name: /^预览/ }).count(), 0)
  await card.getByRole('button', { name: /^声音操作/ }).click()
  const actions = page.locator('.orb-asset-menu')
  assert.equal(await actions.getByRole('menuitem', { name: '预览' }).count(), 0)
  assert.equal(await actions.getByRole('menuitem', { name: '用声音模型处理' }).count(), 0)
  await actions.getByRole('menuitem', { name: '克隆声音' }).click()
  const clone = page.getByRole('dialog', { name: /克隆声音/ })
  await clone.getByRole('button', { name: '接入 ElevenLabs' }).click()
  await page.getByLabel('ElevenLabs API Key', { exact: true }).fill('isolated-audio-actions-fixture')
  const save = page.getByRole('button', { name: '保存音乐设置', exact: true })
  await save.click()
  await page.getByRole('button', { name: '清除 ElevenLabs API Key', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await clone.getByLabel('音色名称', { exact: true }).waitFor()
  assert.equal(await clone.getByLabel('音色名称', { exact: true }).inputValue(), await card.getAttribute('aria-label'))
  await page.keyboard.press('Escape')
  await clone.waitFor({ state: 'detached' })
  await card.getByRole('button', { name: /^声音操作/ }).click()
  await actions.getByRole('menuitem', { name: '用声音模型处理' }).click()
  await actions.getByRole('menuitem', { name: /音乐分轨/ }).first().waitFor()
  await page.keyboard.press('Escape')
  await actions.waitFor({ state: 'detached' })
  assert.ok(await fallbackMedia.evaluate(a => a.paused), 'opening audio actions never starts a second playback')
  // The visible audio library covers the generation canvas: its blank area must own creation too.
  const library = page.locator('[data-canvas-orb-board=audio]')
  const creationMenu = library.locator('[data-audio-creation-menu] [role=menu]')
  const blankPoint = async () => {
    const rect = await library.boundingBox()
    return { x: rect.x + rect.width - 40, y: rect.y + rect.height - 100 }
  }
  const openCreation = async () => {
    const point = await blankPoint()
    await page.mouse.click(point.x, point.y, { button: 'right' })
    await creationMenu.waitFor()
    assert.deepEqual(await creationMenu.getByRole('menuitem').allTextContents(), ['上传', '声音'])
    assert.equal(await creationMenu.getByRole('menuitem').evaluateAll(buttons => buttons.every(button => {
      const rect = button.getBoundingClientRect()
      return [.5, .95].every(fraction => button.contains(document.elementFromPoint(rect.left + rect.width * fraction, rect.top + rect.height / 2)))
    })), true, 'background controls must not cover either menu action at the viewport edge')
  }
  // Right-drag still pans and must not open a creation menu at release.
  const panPoint = await blankPoint()
  await page.mouse.move(panPoint.x, panPoint.y)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(panPoint.x - 100, panPoint.y - 60, { steps: 8 })
  await page.mouse.up({ button: 'right' })
  assert.equal(await creationMenu.count(), 0)
  await openCreation()
  await page.keyboard.press('Escape')
  assert.equal(await creationMenu.count(), 0)
  assert.ok(await library.isVisible(), 'Escape closes the menu without exiting the audio library')
  for (const activation of ['left', 'right', 'keyboard']) {
    await openCreation()
    if (activation === 'keyboard') {
      await creationMenu.locator('[data-node-kind=audio]').focus()
      await page.keyboard.press('Enter')
    } else await creationMenu.locator('[data-node-kind=audio]').click({ button: activation })
    await library.waitFor({ state: 'hidden' })
    const created = page.locator('.generation-canvas-v2-node[data-kind=audio]')
    await created.waitFor()
    assert.equal(await created.count(), 1, 'one menu activation creates exactly one node')
    const id = await created.getAttribute('data-node-id')
    await page.waitForFunction(async id => {
      const record = await window.oxlycDesktop.projects.read('audio-library-test')
      return record.payload.generationCanvas.nodes.some(node => node.id === id && node.kind === 'audio' && node.categoryId === 'audio')
    }, id)
    await page.keyboard.press('Delete')
    await created.waitFor({ state: 'hidden' })
    await nav.getByRole('button', { name: '声音', exact: true }).click()
    await library.waitFor()
  }
  await openCreation()
  const fileChooser = page.waitForEvent('filechooser')
  await creationMenu.getByRole('menuitem', { name: '上传', exact: true }).click()
  const originalAudio = path.join(temp, 'uploaded-sound.wav')
  fs.writeFileSync(originalAudio, wav)
  await (await fileChooser).setFiles(originalAudio)
  await page.waitForFunction(async () => {
    const record = await window.oxlycDesktop.projects.read('audio-library-test')
    return record.payload.generationCanvas.nodes.some(node => node.categoryId === 'audio' && node.result?.type === 'audio')
  })
  await page.getByRole('tab', { name: /^全部声音/ }).click()
  await page.waitForFunction(() => document.querySelectorAll('[data-canvas-orb-board=audio] [data-orb-node][data-kind=audio]').length === 2)
  await openCreation()
  await page.screenshot({ path: path.join(output, 'audio-library-create-menu.png') })
  await page.keyboard.press('Escape')

  const importedCard = card.filter({ hasText: 'uploaded-sound' })
  const importedUrl = await importedCard.locator('audio').getAttribute('src')
  const importedFile = path.join(projectRoot, ...new URL(importedUrl).pathname.split('/').slice(2).map(decodeURIComponent))
  assert.ok(fs.existsSync(importedFile), 'import stores a project-owned copy')
  assert.notEqual(importedFile, originalAudio)
  await importedCard.click({ button: 'right' })
  await page.screenshot({ path: path.join(output, 'audio-delete-menu.png') })
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  assert.ok(fs.existsSync(importedFile), 'cancel keeps the project copy')
  assert.equal(await importedCard.count(), 1)
  await importedCard.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await importedCard.waitFor({ state: 'detached' })
  await library.locator('[data-board-deleting]').waitFor({ state: 'detached' })
  assert.equal(fs.existsSync(importedFile), false, 'library deletion removes the project copy')
  assert.deepEqual(fs.readFileSync(originalAudio), wav, 'original source audio is untouched')
  const afterDelete = await page.evaluate(() => window.oxlycDesktop.projects.read('audio-library-test'))
  const importedNode = afterDelete.payload.generationCanvas.nodes.find(node => node.title === 'uploaded-sound')
  assert.ok(importedNode, 'deleting a result retains its canvas node')
  assert.equal(importedNode.result, undefined)
  assert.deepEqual(importedNode.history, [])

  // Keyboard deletion also handles files left behind after their canvas node was deleted.
  await card.focus()
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.locator('.orb-board-viewport').focus()
  await page.keyboard.press('Control+a')
  assert.equal(await card.getAttribute('data-selected'), 'true')
  await page.keyboard.press('Delete')
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await card.waitFor({ state: 'detached' })
  await library.locator('[data-board-deleting]').waitFor({ state: 'detached' })
  assert.equal(fs.existsSync(audioFile), false)
  await page.reload()
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  await page.locator('[data-canvas-orb-board=audio]').waitFor()
  await page.waitForFunction(() => !document.querySelector('[data-canvas-orb-board=audio] .orb-board-title')?.textContent.includes('加载'))
  assert.equal(await card.count(), 0, 'deleted audio does not reappear after reload')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ projectRoot, audioFile, waveformPixels: pixels,
    nodeBox, resultsBox: box, playback: true, seek: true, waveformFailureStillPlays: true, cloneSetup: true, nodeRemoved: true, filePreserved: true, classificationAfterReload: tags,
    blankContextCreation: ['left', 'right', 'keyboard'], contextUpload: true,
    deleteViaMenu: true, deleteViaKeyboard: true, cancelPreservesFile: true, sourceFilePreserved: true, deletionSurvivesReload: true, errors }, null, 2))
  console.log('PASS: audio playback/seek/classification, library upload, menu/keyboard deletion, cancel, original-file preservation and deletion after reload')
}
try {
  await runChecks()
} catch (error) {
  if (page && !page.isClosed()) { console.error((await page.locator('body').innerText()).slice(-2000)); console.error(await page.locator('audio').evaluateAll(items => items.map(a => ({ src: a.src, time: a.currentTime, duration: a.duration, paused: a.paused, error: a.error?.message, seekable: Array.from({length:a.seekable.length}, (_,i)=>[a.seekable.start(i),a.seekable.end(i)]) })))); await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}) }
  throw error
} finally { await app.close() }
