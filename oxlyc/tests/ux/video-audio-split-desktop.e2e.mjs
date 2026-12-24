// Production app, real preload/IPC, bundled FFmpeg and isolated project data. No model calls.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-split-desktop-'))
const output = path.join(root, '.artifacts/video-audio-split-desktop')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "app.commandLine.appendSwitch('force-device-scale-factor','1');app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  `const runner=require(${JSON.stringify(path.join(root, 'dist-electron/video/runFfmpegProcess.js'))});`,
  'const realRun=runner.runFfmpegProcess;global.splitGate=null;global.releaseSplit=null;',
  'runner.runFfmpegProcess=async(...args)=>{if(global.splitGate)await global.splitGate;return realRun(...args)};',
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:tasks:run')throw new Error('Model calls forbidden during local separation acceptance');",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  `return listener(...args);});require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
let app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page, projectRoot
const errors = [], checks = []
const saved = () => JSON.parse(fs.readFileSync(path.join(projectRoot, '.oxlyc/project.json'), 'utf8'))
async function waitSaved(count) {
  for (let i = 0; i < 120; i++) { if (saved().payload.generationCanvas.nodes.length === count) return saved(); await new Promise(resolve => setTimeout(resolve, 100)) }
  throw new Error(`Expected ${count} persisted nodes, got ${saved().payload.generationCanvas.nodes.length}`)
}
async function openProject(id) {
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects && document.querySelector('#root')?.childElementCount))
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, id)
  await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
}
async function select(id) {
  // Use the app's normal node-focus command so tall layouts do not put the toolbar under the app header.
  await page.evaluate(id => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: id } })), id)
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: '分离音频', exact: true }).waitFor()
}
async function checkArrival(url) {
  const library = page.locator('[data-canvas-orb-board=audio]')
  const card = library.locator('[data-audio-arrival=split][data-selected=true]')
  await card.locator('[data-waveform-status=ready]').waitFor()
  assert.equal(await card.getByRole('status').textContent(), '刚提取')
  assert.equal(await card.locator('audio').getAttribute('src'), url)
  assert.equal(await card.locator('audio').evaluate(audio => audio.paused), true)
  assert.ok(await card.evaluate(node => {
    const rect = node.getBoundingClientRect()
    const stage = node.closest('.orb-board-viewport')
    const area = stage.getBoundingClientRect()
    const rail = stage.querySelector('.orb-board-header').getBoundingClientRect()
    const label = node.querySelector('.orb-audio-arrival-label').getBoundingClientRect()
    return rect.left > rail.right && rect.right < area.right && label.top > rail.top &&
      rect.bottom < area.bottom && rect.width > 300 &&
      node.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
  }), 'the exact extracted clip and its badge must be visible and readable above other cards')
}
try {
  page = await app.firstWindow(); page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await (await app.browserWindow(page)).evaluate(win => { win.unmaximize(); win.setContentSize(1740, 980) })
  projectRoot = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const nodes = ['normal', 'silent', 'multi'].map((id, index) => ({ id, kind: 'video', categoryId: 'shots', title: { normal: '原始视频', silent: '无音轨样片', multi: '多音轨样片' }[id],
      position: { x: 100 + index * 500, y: 250 }, size: { width: 340, height: 192 }, prompt: 'Original prompt', status: 'success',
      meta: { ratio: '16:9' }, result: { id: `${id}-result`, type: 'video', createdAt: 100, url: `oxlyc-local://asset/split-test/assets/${id}.mp4` } }))
    const record = await window.oxlycDesktop.projects.create({ id: 'split-test', name: '音视频分离隔离验收', version: 2,
      payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
    await window.oxlycDesktop.projects.create({ id: 'split-other', name: '其他项目', version: 2,
      payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } })
    return record.lastKnownRootPath
  })
  fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
  const ffmpeg = require('@ffmpeg-installer/ffmpeg').path
  const run = args => { const result = spawnSync(ffmpeg, ['-v', 'error', '-y', ...args], { windowsHide: true }); assert.equal(result.status, 0, result.stderr.toString()) }
  const image = ['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25'], sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000']
  run([...image, ...sound, '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(projectRoot, 'assets/normal.mp4')])
  const oldClip = path.join(projectRoot, 'assets/原始视频 · 音频.wav')
  run([...sound, '-t', '0.5', oldClip])
  for (let i = 0; i < 32; i++) fs.copyFileSync(oldClip, path.join(projectRoot, 'assets', '旧录音-' + i + '.wav'))
  run(['-i', path.join(projectRoot, 'assets/normal.mp4'), '-map', '0:v', '-c', 'copy', path.join(projectRoot, 'assets/silent.mp4')])
  run([...image, ...sound, '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-t', '2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=zho', path.join(projectRoot, 'assets/multi.mp4')])
  await openProject('split-test')
  await select('normal')
  await page.screenshot({ path: path.join(output, 'toolbar.png') })
  await page.getByRole('button', { name: '分离音频', exact: true }).click()
  const initial = await waitSaved(4)
  const notice = page.getByTestId('audio-save-feedback')
  await notice.waitFor()
  assert.match(await notice.innerText(), /已新增音频节点，并收录到「声音」/)
  await notice.getByRole('button', { name: '关闭', exact: true }).click()
  const results = initial.payload.generationCanvas.nodes.filter(node => node.meta?.splitJobId)
  assert.deepEqual(results.map(node => node.kind), ['audio'])
  const audioId = results[0].id
  assert.equal(initial.payload.generationCanvas.nodes.find(node => node.id === 'normal').result.url, 'oxlyc-local://asset/split-test/assets/normal.mp4')
  checks.push('real FFmpeg creates one audio node and preserves original')
  await page.keyboard.press('Control+z')
  await waitSaved(3)
  await page.keyboard.press('Control+Shift+z')
  await waitSaved(4)
  checks.push('single undo and redo affect only the extracted audio')
  await page.getByRole('button', { name: '适应视图', exact: true }).click()
  await page.waitForTimeout(300)
  const boxes = await page.locator('.generation-canvas-v2-node').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect(); return { id: node.getAttribute('data-node-id'), x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }))
  assert.ok(boxes.some(box => box.id === audioId))
  for (const box of boxes.filter(box => box.id === audioId)) {
    for (const other of boxes.filter(other => other.id !== box.id)) {
      assert.ok(box.x + box.width <= other.x + 1 || other.x + other.width <= box.x + 1 || box.y + box.height <= other.y + 1 || other.y + other.height <= box.y + 1, 'new media must not overlap other nodes')
    }
  }
  checks.push('audio node avoids existing media in a crowded viewport')
  await page.locator(`[data-node-id="${audioId}"] .audio-waveform-toggle`).click()
  await page.waitForFunction(id => document.querySelector(`[data-node-id="${id}"] audio`)?.currentTime > 0.05, audioId)
  const audioError = await page.locator(`[data-node-id="${audioId}"] audio`).evaluate(audio => audio.error?.message || '')
  assert.equal(audioError, '')
  // Check the persisted original independently of the canvas preview scheduler,
  // which defers inactive video elements in a hidden test window.
  const playback = await page.evaluate(async url => {
    const video = document.createElement('video')
    video.src = url
    video.muted = true
    document.body.append(video)
    try {
      await Promise.race([video.play(), new Promise((_, reject) => setTimeout(() => reject(new Error('Source video playback timed out')), 10000))])
      return { duration: video.duration, error: video.error?.message || '' }
    } finally { video.pause(); video.remove() }
  }, saved().payload.generationCanvas.nodes.find(node => node.id === 'normal').result.url)
  assert.ok(Math.abs(playback.duration - 2) < .05)
  assert.equal(playback.error, '')
  checks.push('independent audio and original video play in Electron')
  await page.screenshot({ path: path.join(output, 'extracted-audio.png') })
  const nav = page.locator('.canvas-category-strip')
  const cameraKey = 'oxlyc.canvas-orb-board.v1:' + JSON.stringify(['split-test', 'assets', 'audio'])
  const previous = { zoom: .12, offset: { x: -9000, y: -8000 }, positions: {} }
  await page.evaluate(([key, view]) => localStorage.setItem(key, JSON.stringify(view)), [cameraKey, previous])
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  await checkArrival(results[0].result.url)
  const library = page.locator('[data-canvas-orb-board=audio]')
  assert.ok(await library.locator('[data-kind=audio]').count() > 1)
  assert.equal(await library.locator('[data-audio-arrival]').count(), 1)
  await page.waitForFunction(() => !document.querySelector('[data-canvas-orb-board=audio] [data-waveform-status=loading]'))
  await page.screenshot({ path: path.join(output, 'library-arrival.png') })
  const highlighted = await library.locator('[data-audio-arrival=split]').boundingBox()
  const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const x = Math.max(0, highlighted.x - 28), y = Math.max(0, highlighted.y - 48)
  await page.screenshot({ path: path.join(output, 'library-arrival-detail.png'),
    clip: { x, y, width: Math.min(width - x, highlighted.width * 2 + 96), height: Math.min(height - y, 308) } })
  await nav.getByRole('button', { name: '分镜', exact: true }).click()
  await library.waitFor({ state: 'detached' })
  await page.evaluate(([key, view]) => localStorage.setItem(key, JSON.stringify(view)), [cameraKey, previous])
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  await library.getByRole('button', { name: '12%', exact: true }).waitFor()
  await page.waitForFunction(() => !document.querySelector('.orb-board-title')?.textContent.includes('加载'))
  assert.equal(await library.locator('[data-audio-arrival]').count(), 0)
  await nav.getByRole('button', { name: '分镜', exact: true }).click()
  checks.push('direct Audio entry finds one new clip among old recordings after dismissal, without refocusing on return')
  await page.reload()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
  await waitSaved(4)
  checks.push('results survive renderer reload without duplicates')
  await select('silent')
  await page.getByRole('button', { name: '分离音频', exact: true }).click()
  await page.getByText('该视频没有音频。', { exact: true }).waitFor()
  assert.equal(saved().payload.generationCanvas.nodes.length, 4)
  checks.push('no-audio message and no empty nodes')
  await select('multi')
  await page.getByRole('button', { name: '分离音频', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '选择音轨', exact: true })
  await dialog.waitFor()
  await page.screenshot({ path: path.join(output, 'audio-track-picker.png') })
  await dialog.getByRole('button', { name: /音轨 2/ }).waitFor()
  await dialog.getByRole('button', { name: '取消分离', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(saved().payload.generationCanvas.nodes.length, 4)
  checks.push('multi-track picker and cancellation')
  await page.getByRole('button', { name: '分离音频', exact: true }).click()
  await dialog.waitFor()
  await app.evaluate(() => { global.splitGate = new Promise(resolve => { global.releaseSplit = resolve }) })
  await dialog.getByRole('button', { name: /音轨 2/ }).click()
  await openProject('split-other')
  await app.evaluate(() => { global.releaseSplit(); global.splitGate = null })
  await page.waitForTimeout(1500)
  assert.equal(await page.locator('.generation-canvas-v2-node').count(), 0)
  await openProject('split-test')
  await waitSaved(5)
  checks.push('pending results return only to the originating project after switching')
  await app.close()
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  page = await app.firstWindow(); page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await openProject('split-test')
  await waitSaved(5)
  await page.waitForTimeout(1500)
  assert.equal(saved().payload.generationCanvas.nodes.length, 5)
  assert.deepEqual(saved().payload.generationCanvas.nodes.filter(node => node.meta?.splitJobId).map(node => node.kind), ['audio', 'audio'])
  checks.push('full Electron restart restores extracted audio nodes without replaying acknowledged jobs')
  await select('normal')
  await page.getByRole('button', { name: '分离音频', exact: true }).click()
  await page.getByTestId('audio-save-feedback').getByRole('button', { name: '查看', exact: true }).click()
  const repeated = await waitSaved(6)
  const newest = repeated.payload.generationCanvas.nodes.find(node => node.meta?.sourceNodeId === 'normal' && node.id !== audioId)
  await checkArrival(newest.result.url)
  assert.equal(await page.locator('[data-audio-arrival=split]').count(), 1)
  checks.push('View highlights only the repeated extraction of the same source, even with identical titles')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, productionElectron: true, realFfmpeg: true, checks, rendererErrors: errors, modelCalls: 0, temp }, null, 2))
  console.log(JSON.stringify({ passed: true, output, checks, modelCalls: 0 }))
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  if (page) console.error((await page.locator('body').innerText()).slice(-2600))
  console.error('Renderer errors', errors, 'Temp', temp)
  throw error
} finally { await app.close() }
