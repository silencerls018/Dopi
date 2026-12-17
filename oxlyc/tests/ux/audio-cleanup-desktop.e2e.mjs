// Production Electron/preload/FFmpeg/ONNX, synthetic input, disposable project.
// Run after building with OXLYC_TEST_AUDIO_MODELS pointing at a populated audio-models directory.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron } from 'playwright'

const require = createRequire(import.meta.url), root = process.cwd()
const cache = process.env.OXLYC_TEST_AUDIO_MODELS || path.join(root, '.tmp/audio-check/audio-models')
const files = [
  'HQ3-317554b07fe1/UVR-MDX-NET-Inst_HQ_3.onnx',
  'ReverbHQ-233bb5c6aaa3/Reverb_HQ_By_FoxJoy.onnx',
  'Karaoke2-bf32e15105a0/UVR_MDXNET_KARA_2.onnx',
  'Drums-40f586b70919/kuielab_a_drums.onnx',
  'Bass-0c3e77b99631/kuielab_a_bass.onnx',
  ...['enc', 'erb_dec', 'df_dec'].map(name => `DeepFilterNet3-c94d91f70911/${name}.onnx`),
]
for (const file of files) {
  assert.ok(fs.existsSync(path.join(cache, file)), 'Missing cached fixture ' + file + ' in ' + cache)
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-audio-cleanup-'))
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/audio-cleanup-desktop')
fs.mkdirSync(output, { recursive: true })
for (const file of files) {
  const destination = path.join(userData, 'audio-models', file)
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.copyFileSync(path.join(cache, file), destination)
}
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain,net}=require('electron');",
  `app.setAppPath(${JSON.stringify(root)});`,
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  // Gate only the cancellation case so the click does not race a fast machine.
  `const models=require(${JSON.stringify(path.join(root, 'dist-electron/audio/cleanup/models.js'))});`,
  'const realEnsure=models.ensureAudioModel;global.cleanupGate=null;global.cleanupDownloads=0;',
  'models.ensureAudioModel=async(...args)=>{if(global.cleanupGate)await global.cleanupGate;return realEnsure(...args)};',
  'const realFetch=net.fetch.bind(net);net.fetch=(url,...args)=>{',
  "if(/DeepFilterNet3_onnx|UVR-MDX-NET-Inst_HQ_3|kuielab_a_|Reverb_HQ|UVR_MDXNET_KARA/.test(String(url))){global.cleanupDownloads++;throw new Error('Model download attempted with warm cache')}",
  'return realFetch(url,...args)};',
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:tasks:run')throw new Error('Remote generation is forbidden in this test');",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  `return listener(...args);});require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`,
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page, projectRoot
const errors = [], checks = []
const nodes = () => JSON.parse(fs.readFileSync(path.join(projectRoot, '.oxlyc/project.json'), 'utf8')).payload.generationCanvas.nodes
const params = node => node.result?.provenance?.params
const button = name => page.getByRole('button', { name, exact: true })

async function reload() {
  await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  await page.locator('.canvas-loading-boundary[aria-busy="false"]').waitFor()
}

async function select(id, steps) {
  await page.evaluate(id => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: id } })), id)
  await page.locator(`[data-node-id="${id}"][data-selected="true"]`).waitFor()
  if (steps.some(s => ['instrumental', 'karaoke', 'bass', 'drums'].includes(s))) {
    await button('回到原音频').waitFor()
    return
  }
  for (const [key, label] of [['music', '去音乐'], ['noise', '去噪音'], ['reverb', '去混响']]) {
    const done = steps.includes(key)
    const action = button(done ? '已' + label : label)
    await action.waitFor()
    assert.equal(await action.isDisabled(), done, id + ' / ' + label)
  }
  if (!steps.includes('music') && !steps.includes('noise')) {
    await button('一键净化').waitFor()
    assert.ok(await button('一键净化').isEnabled())
  } else if (await button('一键净化').isVisible()) {
    assert.ok(await button('一键净化').isDisabled())
  }
}

async function apply(id, label, expected) {
  const before = nodes()
  await button(label).click()
  const deadline = Date.now() + 90_000
  while (nodes().length === before.length && Date.now() < deadline) {
    await delay(150)
    if (await page.getByText(/下载或校验失败|音频处理失败|音频转换失败/).count()) break
  }
  const after = nodes()
  assert.equal(after.length, before.length + 1, label + ' creates exactly one node')
  for (const source of before) assert.equal(after.find(n => n.id === source.id)?.result?.url, source.result.url)
  const created = after.find(n => !before.some(old => old.id === n.id))
  assert.equal(created.kind, 'audio')
  assert.equal(created.status, 'success')
  assert.equal(params(created)?.sourceNodeId, id)
  assert.equal(params(created)?.audioRootId, 'source')
  assert.deepEqual(params(created)?.audioSteps, expected)
  assert.ok(created.result.url.startsWith('oxlyc-local://asset/cleanup-test/'))
  assert.ok(!before.some(n => n.result.url === created.result.url))
  await select(created.id, expected)
  return created.id
}

async function play(id) {
  const player = page.locator(`[data-node-id="${id}"] .audio-waveform-player`)
  await player.locator('.audio-waveform-toggle').click()
  await page.waitForFunction(id => document.querySelector(`[data-node-id="${id}"] audio`)?.currentTime > .05, id)
  const result = await player.locator('audio').evaluate(audio => {
    audio.pause()
    return { duration: audio.duration, error: audio.error?.message || '' }
  })
  assert.equal(result.error, '')
  assert.ok(Math.abs(result.duration - 2) < .05, 'playback duration for ' + id)
}

try {
  page = await app.firstWindow()
  page.setDefaultTimeout(25_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 1100))
  projectRoot = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const node = { id: 'source', kind: 'audio', categoryId: 'shots', title: '原始音频', position: { x: 100, y: 250 },
      status: 'success', meta: { durationSec: 2, audioMime: 'audio/wav' }, result: { id: 'original', type: 'audio',
        durationSeconds: 2, createdAt: 200, url: 'oxlyc-local://asset/cleanup-test/assets/source.wav' } }
    const project = await window.oxlycDesktop.projects.create({ id: 'cleanup-test', name: '音频处理隔离验收', version: 2,
      payload: { generationCanvas: { nodes: [node], edges: [], groups: [], selectedNodeIds: [] } } })
    return project.lastKnownRootPath
  })
  const sourcePath = path.join(projectRoot, 'assets/source.wav')
  fs.mkdirSync(path.dirname(sourcePath), { recursive: true })
  const sample = spawnSync(require('@ffmpeg-installer/ffmpeg').path,
    ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-ac', '2', '-t', '2', sourcePath],
    { windowsHide: true, timeout: 30_000 })
  assert.equal(sample.status, 0, sample.stderr?.toString())
  const original = fs.readFileSync(sourcePath)
  await page.evaluate(() => { location.hash = '/studio?projectId=cleanup-test' })
  await reload()
  await select('source', [])
  await page.getByRole('toolbar', { name: '音频工具' }).screenshot({ path: path.join(output, 'toolbar.png') })
  await page.screenshot({ path: path.join(output, 'original.png') })
  await app.evaluate(() => { global.cleanupGate = new Promise(resolve => { global.releaseCleanup = resolve }) })
  try {
    await button('去音乐').click()
    await button('取消处理').click()
  } finally {
    await app.evaluate(() => { global.releaseCleanup(); global.cleanupGate = null })
  }
  await button('取消处理').waitFor({ state: 'hidden' })
  await select('source', [])
  assert.equal(nodes().length, 1)
  checks.push('cancel without a result, retry on the original')
  const music = await apply('source', '去音乐', ['music'])
  await page.screenshot({ path: path.join(output, 'music.png') })
  await reload()
  await select(music, ['music'])
  const musicNoise = await apply(music, '去噪音', ['music', 'noise'])
  await play(musicNoise)
  checks.push('remove music, reload, denoise, both buttons disabled, playable')
  await select('source', [])
  const noise = await apply('source', '去噪音', ['noise'])
  const noiseMusic = await apply(noise, '去音乐', ['noise', 'music'])
  await play(noiseMusic)
  checks.push('denoise first, then remove music on the derived audio, playable')
  await select('source', [])
  const voice = await apply('source', '一键净化', ['music', 'noise'])
  await page.screenshot({ path: path.join(output, 'voice.png') })
  await reload()
  await select(voice, ['music', 'noise'])
  await play(voice)
  const dry = await apply(voice, '去混响', ['music', 'noise', 'reverb'])
  await play(dry)
  await button('回到原音频').click()
  await button('更多音频工具').waitFor()
  checks.push('independent dereverb after combined cleanup')
  for (const [step, label] of [['instrumental', '提取伴奏'], ['karaoke', '去主唱'], ['drums', '提取鼓声'], ['bass', '提取贝斯']]) {
    await select('source', [])
    const more = button('更多音频工具')
    assert.equal(await more.getAttribute('aria-expanded'), 'false')
    await more.click()
    if (step === 'instrumental') {
      const panel = page.locator('.audio-stems__panel')
      assert.ok(await panel.evaluate(el => {
        const r = el.getBoundingClientRect()
        return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
          el.contains(document.elementFromPoint(r.right - 4, r.top + 68))
      }))
      await page.locator('.audio-stems__panel').screenshot({ path: path.join(output, 'tools.png') })
      await page.keyboard.press('Escape')
      await page.locator('.audio-stems__panel').waitFor({ state: 'hidden' })
      await more.click()
    }
    const id = await apply('source', label, [step])
    await play(id)
    await button('回到原音频').click()
    await button('更多音频工具').waitFor()
    checks.push(step + ' output plays, original remains accessible')
  }
  await select('source', [])
  await play('source')
  assert.equal(nodes().length, 11)
  assert.deepEqual(fs.readFileSync(sourcePath), original)
  assert.equal(await app.evaluate(() => global.cleanupDownloads), 0)
  assert.deepEqual(errors, [])
  checks.push('one-click voice creates one result, original bytes unchanged, no model downloads')
  const result = JSON.stringify({ passed: true, checks, rendererErrors: errors }, null, 2)
  fs.writeFileSync(path.join(output, 'result.json'), result)
  console.log(result)
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  if (page) console.error((await page.locator('body').innerText().catch(() => '')).slice(-2600))
  console.error('Renderer errors', errors, 'Temp', temp)
  throw error
} finally {
  await app.close()
}
// Preserve failed runs for diagnostics. Successful runs should not accumulate model copies.
if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-audio-cleanup-')) {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
