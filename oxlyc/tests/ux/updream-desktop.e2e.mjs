// Run after both builds with a path to a pinned official Updream CLI binary.
// Real Electron, preload, project store, task runtime and CLI. All Updream responses are local fixtures.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const binary = path.resolve(process.argv[2] || 'missing-cli')
assert.ok(fs.statSync(binary, { throwIfNoEntry: false })?.isFile(), 'Usage: node tests/ux/updream-desktop.e2e.mjs <official CLI binary>')
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-updream-e2e-'))
const home = path.join(temp, 'home'), userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/updream-desktop')
for (const dir of [home, userData, output]) fs.mkdirSync(dir, { recursive: true })
const video = path.join(temp, 'fixture.mp4'), audio = path.join(temp, 'fixture.wav')
for (const [file, source] of [[video, 'color=c=purple:s=64x64:d=0.2'], [audio, 'sine=frequency=1000:duration=0.2']]) {
  const rendered = spawnSync(require('@ffmpeg-installer/ffmpeg').path, ['-f', 'lavfi', '-i', source, '-y', file], { windowsHide: true })
  assert.equal(rendered.status, 0)
}
const dummy = 'sk-isolated-test-only-' + randomUUID()
const remote = { id: 14, project_id: '1900000000000001234', name: '隔离测试项目' }
const models = {
  image: { value: 'gpt-image-2', label: '画境 2', ratios: ['1:1'], resolutions: ['1k', '2k'], qualities: ['medium'], max_reference_images: 3 },
  video: { value: 'sed2-5', label: '视频模型', operations: ['text_to_video', 'reference_to_video'],
    operation_constraints: { reference_to_video: { images: { min: 1, max: 4 }, videos: { max: 2 } } }, resolutions: ['720p'], durations: [5] },
  audio: { value: 'speech-2.8-hd', label: '语音模型' },
  music: { value: 'music-2.6', label: '音乐模型' },
  text: { value: 'test-write', label: '写作模型' },
}
const calls = [], jobs = new Map()
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const pathname = url.pathname.slice(4)
  const body = pathname.startsWith('/upload/') ? '' : Buffer.concat(chunks).toString()
  calls.push({ pathname, query: url.search, body, method: req.method })
  const model = /^\/ai\/(?:(video|audio|music|text)-)?models$/.exec(pathname)
  const generate = /^\/ai\/generate-(image|video|audio|music|text)\/async$/.exec(pathname)
  let data
  if (req.headers.authorization !== 'Bearer ' + dummy) res.statusCode = 401
  else if (pathname === '/auth/me') data = { id: 9274, username: 'tester', nickname: '测试' }
  else if (pathname === '/user/account') data = { data: { balance_credits: '500' } }
  else if (pathname === '/projects') data = { projects: [remote], total: 1 }
  else if (pathname === '/projects/' + remote.project_id) data = remote
  else if (model) data = { models: [models[model[1] || 'image']], system_voices: [{ voice_id: 'voice-a', label: '女声' }] }
  else if (pathname === '/credit/estimate') data = { estimated_credits: url.searchParams.get('service_type') === 'VIDEO' ? 975 : 38 }
  else if (pathname === '/canvas-nodes/project/' + remote.project_id) data = { node_id: 21, id: 21, project_id: remote.project_id, node: { id: 21 } }
  else if (['/upload/image', '/asset-nodes/file-entities', '/asset-nodes/file'].includes(pathname)) {
    data = { url: 'https://example.invalid/ref.png', asset_id: 232, id: 123 }
  } else if (generate) {
    const id = randomUUID()
    jobs.set(id, generate[1])
    data = { task_id: id, status: 'pending', node_id: 21 }
  } else if (pathname.startsWith('/ai/task/') && jobs.has(pathname.split('/').at(-1))) {
    const id = pathname.split('/').at(-1), kind = jobs.get(id)
    data = { task_id: id, status: 'completed', node_id: 21, project_id: remote.project_id,
      ...(kind === 'text' ? { result_text: '隔离文字结果' } : { result_urls: ['https://example.invalid/' + kind] }) }
  } else res.statusCode = 404
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(data ?? { message: 'Unrecognized fixture path ' + pathname }))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port + '/api'
function bootstrap({ root, home, binary, base, video, audio }) {
  const { app, BrowserWindow, shell } = require('electron')
  const fs = require('node:fs'), path = require('node:path')
  require('node:os').homedir = () => home
  app.setAppPath(root)
  BrowserWindow.prototype.show = function () {}
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.on('browser-window-created', (_event, win) => win.hide())
  shell.openExternal = async () => { throw new Error('External URLs disabled in this test') }
  const load = name => require(path.join(root, 'dist-electron', name + '.js'))
  load('catalog/updreamInstaller').UPDREAM_BASE_URL = base
  global.dropTask = id => load('runtime').taskCache.delete(id)
  const hardened = load('hardenedFetch')
  hardened.hardenedFetchText = async (url, options) => {
    if (!url.startsWith(base + '/')) throw new Error('External URLs disabled in this test')
    const response = await fetch(url, { headers: options.headers, redirect: 'error' })
    return { text: await response.text(), status: response.status, finalUrl: url, truncated: false, contentType: 'application/json' }
  }
  hardened.hardenedFetch = async url => {
    const files = { image: path.join(root, 'tests/ux/fixtures/reference-a.png'), video, audio, music: audio }
    const file = url.startsWith('https://boss.hdslb.com/updream/cli/') ? binary
      : url.startsWith('https://example.invalid/') ? files[url.split('/').at(-1)] : null
    if (!file) throw new Error('External URLs disabled in this test')
    return { status: 200, bytes: fs.readFileSync(file), finalUrl: url }
  }
  load('main')
}
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, '(' + bootstrap.toString() + ')(' + JSON.stringify({ root, home, binary, base, video, audio }) + ')')
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
for (const key of ['VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'ELECTRON_RUN_AS_NODE', 'UPDREAM_API_KEY', 'UPDREAM_BASE_URL']) delete env[key]
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, '--user-data-dir=' + userData], cwd: root, env })
  const page = await app.firstWindow()
  page.setDefaultTimeout(25000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  const project = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'Updream 隔离验收', version: 2, payload: { generationCanvas: {
    nodes: [{ id: 'ui-image', kind: 'image', categoryId: 'shots', title: '图片验收', position: { x: 180, y: 160 }, size: { width: 400, height: 240 },
      prompt: '测试描述 PrivateFixture', references: [], history: [], status: 'idle', meta: {} },
    { id: 'ui-video', kind: 'video', categoryId: 'shots', title: '视频验收', position: { x: 800, y: 160 }, size: { width: 410, height: 250 },
      prompt: '镜头向前移动', references: [], history: [], status: 'idle', meta: {} }],
    edges: [{ id: 'edge', source: 'ui-image', target: 'ui-video', mode: 'reference' }], groups: [], selectedNodeIds: [] } } }))
  await page.evaluate(id => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=' + encodeURIComponent(id)
  }, project.id)
  await page.reload()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: 'Updream', exact: true }).click()
  const panel = page.locator('[data-settings-section="updream"]')
  await panel.locator('#updream-api-key').fill(dummy)
  await panel.getByRole('button', { name: /安装并连接|验证并连接|更新并连接/ }).click()
  await panel.getByText(/已同步 5 个模型/).waitFor()
  await panel.locator('#updream-canvas-choice').selectOption(remote.project_id)
  await panel.getByText('已绑定所选 Updream 项目。').waitFor()
  const result = await page.evaluate(async id => {
    const api = window.oxlycDesktop.updream
    return { status: await api.status(), binding: await api.canvases(id) }
  }, project.id)
  assert.ok(!JSON.stringify(result).includes(dummy))
  assert.equal(result.status.points, 500)
  assert.equal(result.binding.current.id, remote.project_id)
  assert.equal(await panel.locator('#updream-api-key').count(), 0)
  await page.screenshot({ path: path.join(output, 'settings.png') })
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭', exact: true }).click()
  const imageNode = page.locator('[data-node-id="ui-image"]')
  await imageNode.click()
  await page.getByRole('button', { name: '适应视图', exact: true }).click()
  await page.waitForTimeout(450)
  await imageNode.locator('.node-inline-composer__model').click()
  await page.getByRole('option', { name: /Updream.*画境/ }).click()
  const button = imageNode.getByRole('button', { name: '生成素材', exact: true })
  await imageNode.locator('.node-inline-composer__model').filter({ hasText: '画境' }).waitFor()
  await button.hover()
  await button.focus()
  const bubble = page.locator('[data-generation-cost="price"]')
  await bubble.waitFor()
  assert.match(await bubble.innerText(), /38/)
  assert.equal(jobs.size, 0)
  assert.equal(calls.some(call => call.pathname.startsWith('/upload/')), false)
  const quote = calls.find(call => call.pathname === '/credit/estimate')
  assert.equal(new URLSearchParams(quote.query).get('model_name'), models.image.value)
  assert.doesNotMatch(quote.query, /PrivateFixture|sk-|prompt|https/i)
  await page.screenshot({ path: path.join(output, 'canvas-quote.png') })
  await page.waitForTimeout(200)
  await button.click()
  let saved
  for (let i = 0; i < 100; i++) {
    await page.waitForTimeout(350)
    saved = await page.evaluate(id => window.oxlycDesktop.projects.read(id), project.id)
    const node = saved.payload.generationCanvas.nodes.find(node => node.id === 'ui-image')
    if (node?.status === 'success' && node?.result?.url?.startsWith('oxlyc-local:')) break
    if (node?.status === 'error' || i === 99) throw new Error(JSON.stringify(node))
  }
  assert.equal(jobs.size, 1)
  const localImage = saved.payload.generationCanvas.nodes.find(node => node.id === 'ui-image').result.url
  assert.ok(!JSON.stringify(saved).includes(dummy))
  await page.screenshot({ path: path.join(output, 'canvas-result.png') })
  for (const [type, kind] of [['video', 'text_to_video'], ['audio', 'text_to_audio'], ['music', 'text_to_audio'], ['text', 'chat'], ['image', 'image_edit']]) {
    const modelKey = 'updream-' + type + '-' + models[type].value
    const start = await page.evaluate(async ({ projectId, modelKey, kind, localImage }) => {
      const api = window.oxlycDesktop, nodeId = 'fixture-' + modelKey
      const { grantId } = await api.tasks.grantSpend({ nodeIds: [nodeId] })
      return api.tasks.run({ vendor: 'updream', request: { kind, prompt: 'Hello 世界', extras: { projectId, nodeId, modelKey, grantId,
        ...(kind === 'image_edit' && { referenceImageUrls: [localImage], archetypeInput: { updream_mode: 'reference', updream_image_ref: [localImage] } }) } } })
    }, { projectId: project.id, kind, modelKey, localImage })
    assert.equal(start.status, 'queued', JSON.stringify(start))
    if (type === 'video') await app.evaluate(id => global.dropTask(id), start.id)
    const { result: done } = await page.evaluate(args => window.oxlycDesktop.tasks.result(args),
      { taskId: start.id, vendor: 'updream', modelKey, taskKind: kind, projectId: project.id })
    assert.equal(done.status, 'succeeded', JSON.stringify(done))
    if (type === 'text') assert.equal(done.raw.text, '隔离文字结果')
    else {
      assert.equal(done.assets[0].type, type === 'music' ? 'audio' : type)
      assert.match(done.assets[0].url, /^oxlyc-local:/)
    }
  }
  assert.equal(jobs.size, 6)
  assert.equal(calls.filter(call => call.pathname === '/upload/image').length, 1)
  const submits = calls.filter(call => call.pathname.startsWith('/ai/generate-'))
  assert.match(submits.at(-1).body, /https:\/\/example.invalid\/ref.png/)
  for (const call of submits) assert.ok(call.body.includes(remote.project_id))
  const videoNode = page.locator('[data-node-id="ui-video"]')
  await videoNode.click()
  await page.getByRole('button', { name: '适应视图', exact: true }).click()
  await page.waitForTimeout(450)
  await videoNode.locator('.node-inline-composer__model').click()
  await page.getByRole('option', { name: /Updream.*视频模型/ }).click()
  const videoButton = videoNode.getByRole('button', { name: '生成素材', exact: true })
  await videoButton.focus()
  await bubble.filter({ hasText: '975' }).waitFor()
  const videoQuery = new URLSearchParams(calls.filter(c => c.pathname === '/credit/estimate').at(-1).query)
  assert.equal(videoQuery.get('generate_type'), 'ref2v')
  assert.equal(videoQuery.get('quantity'), '5')
  assert.equal(videoQuery.get('quality'), '720p')
  assert.equal(calls.filter(c => c.pathname === '/upload/image').length, 1)
  await page.waitForTimeout(200)
  await videoButton.click()
  for (let i = 0; i < 90; i++) {
    await page.waitForTimeout(350)
    const record = await page.evaluate(id => window.oxlycDesktop.projects.read(id), project.id)
    const node = record.payload.generationCanvas.nodes.find(node => node.id === 'ui-video')
    if (node.status === 'success' && node.result?.url?.startsWith('oxlyc-local:')) break
    if (node.status === 'error' || i === 89) throw new Error(JSON.stringify(node))
  }
  assert.equal(jobs.size, 7)
  assert.equal(calls.filter(call => call.pathname === '/upload/image').length, 2)
  const videoSubmit = calls.filter(call => call.pathname === '/ai/generate-video/async').at(-1)
  assert.match(videoSubmit.body, /https:\/\/example.invalid\/ref.png/)
  assert.match(videoSubmit.body, /"generate_type":"ref2v"/)
  // Verify that a paid asynchronous text model is available on canvas and absent from the default chat catalog.
  const writing = await page.evaluate(async () => {
    const api = window.oxlycDesktop
    const rows = await api.modelCatalog.listModelsAsync({ kind: 'text', enabled: true })
    if (rows.some(row => row.vendorKey === 'updream')) throw new Error('Async canvas model leaked into the default chat model list')
    const project = await api.projects.create({ name: 'Updream 文字验收', version: 2, payload: { generationCanvas: {
      nodes: [{ id: 'ui-writing', kind: 'text', categoryId: 'shots', title: '文字验收', position: { x: 180, y: 160 }, size: { width: 400, height: 240 },
        prompt: '写一条标题', contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '一只猫' }] }] }, references: [], history: [], status: 'idle', meta: {} }], edges: [], groups: [], selectedNodeIds: [] } } })
    const state = await api.updream.canvases(project.id)
    await api.updream.selectCanvas({ scope: state.scope, projectId: project.id, id: state.canvases[0].id })
    location.hash = '/studio?projectId=' + encodeURIComponent(project.id)
    return project.id
  })
  await page.reload()
  const writingNode = page.locator('[data-node-id="ui-writing"]')
  await writingNode.click()
  await writingNode.getByText(/Updream.*写作/).first().click()
  await page.getByRole('option', { name: /Updream.*写作/ }).click()
  const writeButton = writingNode.locator('[data-inline-generate]')
  await writeButton.focus()
  await page.locator('[data-generation-cost="unavailable"]').waitFor()
  await page.waitForTimeout(250)
  await writeButton.click()
  for (let i = 0; i < 80; i++) {
    await page.waitForTimeout(350)
    const record = await page.evaluate(id => window.oxlycDesktop.projects.read(id), writing)
    const node = record.payload.generationCanvas.nodes.find(node => node.id === 'ui-writing')
    if (node.status === 'success' && JSON.stringify(node).includes('隔离文字结果')) break
    if (node.status === 'error' || i === 79) throw new Error(JSON.stringify(node))
  }
  assert.equal(jobs.size, 8)
  await page.reload()
  assert.equal((await page.evaluate(id => window.oxlycDesktop.updream.canvases(id), project.id)).current.id, remote.project_id)
  await page.evaluate(() => window.oxlycDesktop.updream.logout())
  assert.equal((await page.evaluate(() => window.oxlycDesktop.updream.status())).loggedIn, false)
  assert.deepEqual(errors, [])
  console.log('PASS Updream Electron + official CLI: isolated profile, login, catalog, binding, canvas quote, image, video recovery, speech, music, text, image edit, logout. Paid tasks: 0.')
} catch (error) {
  const page = app?.windows()[0]
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  fs.writeFileSync(path.join(output, 'failure.txt'), (await page?.locator('body').innerText().catch(() => '') || '') + '\n' + String(error) + '\n' + JSON.stringify(calls, null, 2))
  throw error
} finally {
  await app?.close()
  server.close()
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
}
