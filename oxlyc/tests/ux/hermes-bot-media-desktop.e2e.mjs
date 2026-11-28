import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'

// Real production shell/ChatView/file IPC/protocol; only chat/model history is a
// deterministic fixture. Never sends a generation prompt or changes real profiles.
const require = createRequire(import.meta.url)
const root = process.cwd()
const output = path.resolve(`.artifacts/bot-media-repaired-${Date.now()}`)
const settings = path.join(output, 'electron-data')
const hermesHome = path.join(output, 'hermes-home')
fs.mkdirSync(output, { recursive: true })
for (const profile of ['default', 'oxlyc', 'film-director', 'gaffer', 'cinematographer']) {
  const home = profile === 'default' ? hermesHome : path.join(hermesHome, 'profiles', profile)
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(home, 'config.yaml'), 'model:\n  default: fixture-model\n  provider: custom\n  base_url: http://127.0.0.1:1/v1\n')
  fs.writeFileSync(path.join(home, '.env'), 'OPENAI_API_KEY=fixture-only\n')
}
let video = process.env.OXLYC_BOT_TEST_VIDEO
let image = process.env.OXLYC_BOT_TEST_IMAGE
if (!video) {
  video = path.join(output, '测试 成片.mp4')
  const rendered = spawnSync(require('@ffmpeg-installer/ffmpeg').path, ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { windowsHide: true, encoding: 'utf8' })
  assert.equal(rendered.status, 0, rendered.stderr)
}
if (!image) {
  image = path.join(output, '测试 图片.png')
  const rendered = spawnSync(require('@ffmpeg-installer/ffmpeg').path, ['-y', '-i', video, '-frames:v', '1', image], { windowsHide: true, encoding: 'utf8' })
  assert.equal(rendered.status, 0, rendered.stderr)
}
video = path.resolve(video); image = path.resolve(image)
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const originalHashes = [digest(video), digest(image)]
const savedImage = path.join(output, '图片下载副本.png')
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings,
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), OXLYC_HERMES_PROFILE: 'oxlyc', HERMES_PROFILE: 'oxlyc', HERMES_HOME: hermesHome,
  HERMES_GATEWAY_LOCK_DIR: path.join(output, 'gateway-locks'),
  OXLYC_HERMES_PYTHON: process.env.OXLYC_HERMES_PYTHON || path.resolve('../.runtime/hermes-venv/Scripts/python.exe'),
  OXLYC_HERMES_SOURCE_DIR: process.env.OXLYC_HERMES_SOURCE_DIR || path.resolve('../Hermes') }
delete env.ELECTRON_RUN_AS_NODE
const entry = path.join(output, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());require(${JSON.stringify(path.join(root, 'dist-electron/entry.js'))});`)
const app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 })
let page
const evidence = { generationRequests: 0 }
try {
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  const pageErrors = []
  page.on('pageerror', error => { pageErrors.push(error.message); console.error('PAGE_ERROR', error.stack) })
  const project = await app.evaluate(({ app, ipcMain, dialog, shell }, { root, video, image, savedImage }) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const path = require('node:path')
    const repository = require(path.join(app.getAppPath(), 'dist-electron/projects/repository.js'))
    const { handleDesktopBotFile } = require(path.join(app.getAppPath(), 'dist-electron/bots/desktopBotFiles.js'))
    const project = repository.createProject({ name: 'BOT 媒体修复验收', rootPath: root })
    const profile = 'blender-media-test'
    const snapshot = { session_id: 'media-runtime', stored_session_id: 'media-stored', messages: [{ role: 'assistant', text: `现有成片和图片：\n\nMEDIA:${video}\n\nMEDIA:${image}` }], inflight: null, info: { cwd: root, model: 'qoder-agent', provider: 'qoder-agent', reasoning_effort: 'high' } }
    const storage = { 'selected-roster-bot-v1': `local::${profile}`, 'group-chats': {} }
    const profiles = [{ name: profile, title: 'Blender 大师', display_name: 'Blender 大师', ui_meta: { 'hermes-bots': { title: 'Blender 大师' } }, sessions: [] }]
    global.__mediaCalls = []
    global.__saveDialogs = []
    global.__mediaOpenPaths = []
    global.__cancelImageSave = false
    global.__failLiveModelSwitch = false
    global.__capabilityScenario = 'native'
    dialog.showSaveDialog = async (...args) => { global.__saveDialogs.push(args.at(-1)); return global.__cancelImageSave ? { canceled: true } : { canceled: false, filePath: savedImage } }
    shell.openPath = async file => { global.__mediaOpenPaths.push(file); return '' }
    ipcMain.removeHandler('oxlyc:bots:desktop')
    ipcMain.handle('oxlyc:bots:desktop', async (_event, request) => {
      global.__mediaCalls.push(request.kind === 'file' ? { kind: 'file', action: request.action } : request)
      if (request.kind === 'file') return handleDesktopBotFile(root, request)
      if (request.kind === 'prepare') return { profile, projectRoot: root, storage }
      if (request.kind === 'storage') { storage[request.key] = request.value; return { ok: true } }
      if (request.kind === 'catalog-models') return { currentEffort: 'high', providers: [
        { slug: 'qoder-agent', name: 'Qoder', models: ['qoder-agent'], capabilities: { 'qoder-agent': global.__capabilityScenario === 'unknown' ? {} : global.__capabilityScenario === 'unsupported' ? { reasoning: false } : { reasoning: true, efforts: ['low', 'high'], actualModel: 'Qwen-test' } } },
        { slug: 'antigravity-agent', name: 'Antigravity', models: ['antigravity-agent'], capabilities: { 'antigravity-agent': { reasoningMode: 'model', actualModel: 'gemini-test-high' } } },
      ] }
      if (request.kind === 'set-catalog-model') return { ok: true, ...(request.modelKey ? { liveModelSwitch: { model: request.modelKey, provider: 'custom:oxlyc-loopback' } } : {}) }
      if (request.kind === 'switch-bot-model') {
        if (global.__failLiveModelSwitch) { global.__failLiveModelSwitch = false; throw new Error('fixture live switch unavailable') }
        snapshot.info.model = request.model; snapshot.info.provider = request.provider
        return { ok: true }
      }
      if (request.kind === 'set-bot-reasoning') { snapshot.info.reasoning_effort = request.effort; return { ok: true } }
      if (request.kind === 'rpc') {
        if (request.method === 'prompt.submit') throw new Error('This test must never generate media or call a model')
        if (request.method === 'profiles.list') return { profiles, bot_mode_protocol: true }
        if (request.method === 'groups.capabilities') return { supported: false }
        if (request.method === 'groups.list') return { rooms: [], next_offset: null }
        if (request.method === 'session.list') return { sessions: [{ id: snapshot.stored_session_id, title: 'Bot Chat', profile }] }
        if (request.method === 'session.resume' || request.method === 'session.create') return snapshot
        if (request.method === 'profiles.sessions') return { sessions: [] }
        if (request.method === 'model.options') return { providers: [] }
        if (request.method === 'commands.catalog') return { commands: [] }
        if (request.method === 'session.control.read') return { control: { goal: null, loop: null, heartbeat: null, revision: 'media-0', updated_at: 0 } }
        if (request.method === 'config.set') {
          if (request.params.key === 'model') {
            if (global.__failLiveModelSwitch) { global.__failLiveModelSwitch = false; throw new Error('fixture live switch unavailable') }
            snapshot.info.model = request.params.value.split(' ')[0]
            snapshot.info.provider = request.params.value.split('--provider ')[1].split(' ')[0]
          } else if (request.params.key === 'reasoning') snapshot.info.reasoning_effort = request.params.value
          return { ok: true }
        }
      }
      return {}
    })
    return project
  }, { root: path.join(output, 'project'), video, image, savedImage })
  const url = new URL(page.url()); url.searchParams.set('step', 'create'); url.hash = `/studio?projectId=${encodeURIComponent(project.id)}`
  await page.goto(url.href)
  const botButton = page.getByRole('button', { name: 'BOT 模式', exact: true })
  await botButton.waitFor({ timeout: 30000 })
  if (!await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count()) await botButton.click()
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  const chat = frame.locator('[data-oxlyc-native-chat]')
  await chat.waitFor({ timeout: 30000 })
  const player = chat.locator('video').first()
  await player.waitFor()
  // Official transcript video uses preload=none. Exercise playback explicitly;
  // waiting for loadeddata before asking it to play can wait forever by design.
  await player.evaluate(video => { video.muted = true; return video.play() })
  await player.evaluate(video => new Promise((resolve, reject) => { if (video.readyState >= 2) return resolve(); video.addEventListener('loadeddata', resolve, { once: true }); video.addEventListener('error', () => reject(new Error(`Video error ${video.error?.code}`)), { once: true }); setTimeout(() => reject(new Error('Video data timeout')), 15000) }))
  evidence.video = await player.evaluate(async video => {
    video.muted = true; await video.play(); video.pause()
    const times = [video.duration / 2, video.duration / 4, video.duration * 0.8]
    for (const time of times) await new Promise((resolve, reject) => { video.addEventListener('seeked', resolve, { once: true }); video.currentTime = time; setTimeout(() => reject(new Error('Seek timeout')), 10000) })
    return { duration: video.duration, width: video.videoWidth, height: video.videoHeight, error: video.error?.code || null, seekCount: times.length, src: video.currentSrc }
  })
  assert.equal(evidence.video.error, null)
  assert(evidence.video.duration > 0)
  const range = await player.evaluate(async video => {
    const response = await fetch(video.currentSrc, { headers: { Range: 'bytes=0-63' } })
    return { status: response.status, contentRange: response.headers.get('content-range'), bytes: Array.from(new Uint8Array(await response.arrayBuffer())) }
  })
  assert.equal(range.status, 206); assert.deepEqual(Buffer.from(range.bytes), fs.readFileSync(video).subarray(0, 64))
  evidence.range = { status: range.status, contentRange: range.contentRange, verifiedBytes: range.bytes.length }
  const imageElement = chat.locator('img[src^="data:image/"]').first()
  await imageElement.waitFor()
  assert(await imageElement.evaluate(image => image.naturalWidth > 0))
  const download = chat.getByRole('button', { name: /下载图片|Download image/ }).first()
  await download.click({ force: true })
  await app.evaluate(async (_electron, destination) => { const fs = process.mainModule.require('node:fs'); const deadline = Date.now() + 10000; while (!fs.existsSync(destination)) { if (Date.now() > deadline) throw new Error('Image not saved'); await new Promise(resolve => setTimeout(resolve, 50)) } }, savedImage)
  assert.equal(digest(savedImage), originalHashes[1]); evidence.imageDownload = 'full-byte match'
  await app.evaluate(() => { global.__cancelImageSave = true })
  await download.click({ force: true })
  await app.evaluate(async () => { const deadline = Date.now() + 10000; while (global.__saveDialogs.length < 2) { if (Date.now() > deadline) throw new Error('Cancel not invoked'); await new Promise(resolve => setTimeout(resolve, 30)) } })
  assert.equal(digest(savedImage), originalHashes[1]); evidence.cancelPreservedFile = true
  await page.screenshot({ path: path.join(output, 'playing-existing-media.png') })
  await player.evaluate(video => video.dispatchEvent(new Event('error')))
  await chat.getByRole('button', { name: /Open video file|打开视频文件/ }).click()
  await app.evaluate(async () => { const deadline = Date.now() + 10000; while (!global.__mediaOpenPaths.length) { if (Date.now() > deadline) throw new Error('Open local file not invoked'); await new Promise(resolve => setTimeout(resolve, 30)) } })
  assert.deepEqual(await app.evaluate(() => global.__mediaOpenPaths), [video]); evidence.localOpen = true
  const openPicker = chat.getByRole('button', { name: /打开模型选择器|Open model picker|选择模型/ }).first()
  await openPicker.click()
  const picker = frame.getByRole('dialog', { name: /选择模型|切换模型/ })
  await picker.getByText('qoder-agent', { exact: true }).last().waitFor()
  await picker.getByText('antigravity-agent', { exact: true }).last().waitFor()
  await picker.press('Escape')
  const reasoning = frame.getByTestId('reasoning-pill')
  await reasoning.click()
  await frame.getByText('账号当前模型：Qwen-test').waitFor()
  assert.equal(await frame.getByRole('menuitem', { name: /^低/ }).count(), 1)
  assert.equal(await frame.getByRole('menuitem', { name: /^高/ }).count(), 1)
  assert.equal(await frame.getByRole('menuitem', { name: /^超高/ }).count(), 0)
  await page.screenshot({ path: path.join(output, 'native-model-levels.png') })
  await frame.getByRole('menuitem', { name: /^低/ }).click()
  await app.evaluate(async () => { const deadline = Date.now() + 10000; while (!global.__mediaCalls.some(request => request.kind === 'set-bot-reasoning' && request.effort === 'low')) { if (Date.now() > deadline) throw new Error('Live effort not applied'); await new Promise(resolve => setTimeout(resolve, 30)) } })
  await openPicker.click()
  await picker.getByRole('option', { name: 'antigravity-agent', exact: true }).click()
  await picker.waitFor({ state: 'hidden' })
  await reasoning.click()
  await frame.getByText('推理强度由账号所选模型决定').waitFor()
  assert.equal(await frame.getByRole('menuitem', { name: /^超高/ }).count(), 0)
  await frame.getByRole('menu').press('Escape')
  evidence.modelCapabilities = { nativeLevelsFiltered: true, liveEffortApplied: true, geminiUsesModelChoice: true }
  await app.evaluate(() => { global.__failLiveModelSwitch = true })
  await openPicker.click()
  await picker.getByRole('option', { name: 'qoder-agent', exact: true }).click()
  await frame.getByText('fixture live switch unavailable').first().waitFor()
  assert.equal(await app.evaluate(() => global.__mediaCalls.filter(request => request.kind === 'switch-bot-model').at(-1).model), 'qoder-agent')
  evidence.liveSwitchFailureVisible = true
  await picker.getByRole('option', { name: 'qoder-agent', exact: true }).click()
  await picker.waitFor({ state: 'hidden' })
  await app.evaluate(() => { global.__capabilityScenario = 'unknown' })
  await openPicker.click(); await picker.press('Escape')
  await reasoning.click()
  await frame.getByRole('menuitem', { name: /^超高/ }).waitFor()
  await frame.getByRole('menuitem', { name: /^默认/ }).click()
  await app.evaluate(() => { global.__capabilityScenario = 'unsupported' })
  await openPicker.click(); await picker.press('Escape')
  await reasoning.waitFor({ state: 'hidden' })
  evidence.modelCapabilities.unknownAllowsManual = true
  evidence.modelCapabilities.unsupportedHidden = true
  assert.deepEqual([digest(video), digest(image)], originalHashes)
  const calls = await app.evaluate(() => global.__mediaCalls)
  assert.equal(calls.filter(request => request.method === 'prompt.submit').length, 0)
  assert.deepEqual(pageErrors, [])
  evidence.originalFilesUnchanged = true; evidence.completed = true
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(evidence, null, 2))
  console.log('PASS production BOT media playback, repeated seeks, range bytes, image save/cancel, local open and model capability UI')
  console.log('EVIDENCE', output)
} catch (error) {
  if (page) await page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]').getByText('Details', { exact: true }).click({ timeout: 1000 }).catch(() => {})
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); console.error((await page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]').locator('body').innerText({ timeout: 2000 }).catch(() => page.locator('body').innerText())).slice(-4000)) }
  throw error
} finally { await app.close() }
