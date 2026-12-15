// Run from the project root after the desktop and renderer builds.
// Exercise the shipped IPC, model catalog, billing guard, task cache and asset writer.
// Only TapNow's external service, media downloads and native dialogs are simulated.
import { _electron as electron } from 'playwright'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-tapnow-'))
const folder = name => {
  const dir = path.join(temp, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
const profile = folder('profile'), projects = folder('projects'), home = folder('home')
const assets = {
  image: path.join(temp, 'fixture.png'),
  video: path.join(temp, 'fixture.mp4'),
  audio: path.join(temp, 'fixture.wav'),
}
fs.writeFileSync(assets.image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lN8AAAAASUVORK5CYII=', 'base64'))
for (const [source, target] of [['color=c=blue:s=64x64:d=0.2', assets.video], ['anullsrc=r=8000:cl=mono', assets.audio]]) {
  const result = spawnSync(require('@ffmpeg-installer/ffmpeg').path,
    ['-f', 'lavfi', '-i', source, '-t', '0.2', target], { windowsHide: true })
  assert.equal(result.status, 0, result.stderr?.toString())
}

function bootstrap(root, assets) {
  const { app, dialog, BrowserWindow, shell } = require('electron')
  const fs = require('node:fs'), path = require('node:path')
  const built = name => require(path.join(root, 'dist-electron', name + '.js'))
  app.setAppPath(root)
  app.setPath('userData', process.env.OXLYC_ELECTRON_USER_DATA_DIR)
  app.setPath('sessionData', app.getPath('userData'))
  app.setPath('documents', process.env.HOME)
  require('node:os').homedir = () => process.env.HOME
  BrowserWindow.prototype.show = function () {}
  BrowserWindow.prototype.showInactive = function () {}
  app.on('browser-window-created', (_e, win) => win.hide())
  shell.openExternal = async () => { throw new Error('Unexpected browser launch') }
  global.fetch = async () => { throw new Error('External network disabled for this test') }
  const f = global.__tapnow = { connected: false, confirm: true, price: 7, calls: [], dialogs: [], downloads: [], tasks: {} }
  f.drop = id => built('runtime').taskCache.delete(id)
  f.catalog = () => built('catalog/catalogStore').readCatalog().vendors.find(v => v.key === 'tapnow')?.hasApiKey
  dialog.showMessageBox = async options => {
    if (options.title !== 'TapNow') return { response: 0 }
    f.dialogs.push({ message: options.message, defaultId: options.defaultId })
    return { response: f.confirm ? 1 : 0 }
  }
  const auth = built('catalog/tapnowAuth')
  auth.tapnowLogin = async site => { f.connected = site === 'media' }
  auth.tapnowAccount = () => ({ connected: f.connected, site: 'media', pending: false, identity: f.connected ? 'fixture' : '' })
  auth.tapnowDisconnect = async () => { f.connected = false }
  const model = (kind, extra) => ({ name: 'mock-' + kind, kind, tools: ['create_' + kind], ...extra })
  const models = [
    model('image', { reference_images_max: 3, parameters: { resolution: { type: 'string', values: ['1K', '2K'], default: '1K' } } }),
    model('video', { modes: ['text_to_video'], mode_details: { text_to_video: { images: { min: 0, max: 0 }, parameters: {} } } }),
    model('audio', { modes: ['speech'], mode_details: { speech: { parameters: {} } } }),
  ]
  auth.tapnowTools = async () => [
    ...models.map(m => ({ name: m.tools[0], inputSchema: { properties: { prompt: {}, model: { enum: [m.name] },
      mode: { enum: m.modes }, resolution: {}, image_ids: { maxItems: 3 } } } })),
    ...['get_tapies_balance', 'list_models', 'estimate_generation_cost', 'get_production_result', 'upload_image'].map(name =>
      ({ name, inputSchema: { properties: { image_url: {} } } })),
  ]
  const reply = data => ({ structuredContent: data, content: [] })
  auth.withTapnowReader = async (_identity, work) => work(async (name, args) => {
    if (name === 'get_tapies_balance') return reply({ spendable_tapies: 123 })
    if (name === 'list_models') return reply({ models: models.filter(row => !args.model || args.model === row.name) })
    throw new Error('Unknown query ' + name)
  })
  auth.tapnowCall = async (name, args, options) => {
    if (!f.connected || options.identity !== 'fixture') throw new Error('Wrong account')
    if (name === 'get_tapies_balance') return reply({ spendable_tapies: 123 })
    f.calls.push({ name, args })
    if (name === 'estimate_generation_cost') return reply({ estimated_tapies: f.price, would_submit: f.price <= 123, balance_covers: f.price <= 123 })
    if (name === 'upload_image') return reply({ project_id: 'fixture-project', image_id: 'fixture-reference' })
    if (name.startsWith('create_')) {
      const node = 'node-' + Object.keys(f.tasks).length
      f.tasks[node] = { kind: name.slice(7), polls: 0 }
      return reply({ project_id: 'fixture-project', node_ids: [node] })
    }
    if (name === 'get_production_result') {
      const node = args.node_ids[0], task = f.tasks[node]
      if (!task || args.project_id !== 'fixture-project') throw new Error('Wrong ticket')
      return reply({ project_id: args.project_id, items: [{ node_id: node, media_type: task.kind,
        status: ++task.polls === 1 ? 'generating' : 'done', media_urls: ['https://fixture.invalid/' + task.kind] }] })
    }
    throw new Error('Unexpected fake tool ' + name)
  }
  built('hardenedFetch').hardenedFetch = async url => {
    const kind = String(url).split('/').pop()
    if (!Object.hasOwn(assets, kind) || url !== 'https://fixture.invalid/' + kind) throw new Error('Unexpected download')
    f.downloads.push(kind)
    return { bytes: fs.readFileSync(assets[kind]), contentType: { image: 'image/png', video: 'video/mp4', audio: 'audio/wav' }[kind] }
  }
  built('main')
}

const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, '(' + bootstrap.toString() + ')(' + JSON.stringify(root) + ',' + JSON.stringify(assets) + ')')
const env = {}
for (const key of ['SystemRoot', 'WINDIR', 'SystemDrive', 'ComSpec', 'DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'LANG'])
  if (process.env[key]) env[key] = process.env[key]
Object.assign(env, {
  HOME: home, USERPROFILE: home, APPDATA: folder('roaming'), LOCALAPPDATA: folder('local'),
  TEMP: temp, TMP: temp, TMPDIR: temp, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: profile, OXLYC_SETTINGS_DIR: profile, OXLYC_PROJECTS_DIR: projects,
  OXLYC_DISABLE_CAPABILITY_CORE: '1', HERMES_HOME: folder('hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'absent.exe'),
})
const app = await electron.launch({
  executablePath: require('electron'), cwd: root, env,
  args: [entry, '--user-data-dir=' + profile, '--disable-background-networking', '--disable-background-timer-throttling',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', '--proxy-server=http://127.0.0.1:1'],
})
try {
  const page = await app.firstWindow()
  await page.waitForFunction(() => !!window.oxlycDesktop?.tapnow)
  const api = await page.evaluate(() => window.oxlycDesktop.tapnow.status())
  assert.equal(api.connected, false)
  const login = await page.evaluate(() => window.oxlycDesktop.tapnow.login('media'))
  assert.equal(login.modelCount, 3, JSON.stringify(login))
  assert.equal(login.balance, '123 Tapies')
  assert.equal((await page.evaluate(() => window.oxlycDesktop.tapnow.refresh())).modelCount, 3)
  const project = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'TapNow 验收', version: 2, payload: {} }))
  const projectPath = fs.realpathSync(project.lastKnownRootPath)
  assert.ok(projectPath.startsWith(fs.realpathSync(projects) + path.sep))
  const submit = (taskKind, media, tag) => page.evaluate(async ({ projectId, taskKind, media, tag }) => {
    const api = window.oxlycDesktop, nodeId = 'fixture-' + tag
    const { grantId } = await api.tasks.grantSpend({ nodeIds: [nodeId] })
    const extras = { nodeId, grantId, projectId, modelKey: 'tapnow-' + media + '-mock-' + media }
    if (taskKind === 'image_edit') extras.archetypeInput = { tapnow_mode: 'reference', tapnow_images: ['https://fixture.invalid/source.png'] }
    return api.tasks.run({ vendor: 'tapnow', request: { kind: taskKind, prompt: 'Test ' + tag, extras } })
  }, { projectId: project.id, taskKind, media, tag })
  await app.evaluate(() => { global.__tapnow.confirm = false })
  await assert.rejects(submit('text_to_image', 'image', 'decline'), /TapNow/)
  assert.deepEqual(await app.evaluate(() => global.__tapnow.calls.map(c => c.name)), ['estimate_generation_cost'])
  await app.evaluate(() => { global.__tapnow.confirm = true })
  for (const [taskKind, media] of [['text_to_image', 'image'], ['image_edit', 'image'], ['text_to_video', 'video'], ['text_to_audio', 'audio']]) {
    const start = await submit(taskKind, media, taskKind)
    assert.equal(start.status, 'queued', JSON.stringify(start))
    const poll = () => page.evaluate(async args => (await window.oxlycDesktop.tasks.result(args)).result,
      { taskId: start.id, vendor: 'tapnow', modelKey: 'tapnow-' + media + '-mock-' + media, taskKind, projectId: project.id })
    const pending = await poll()
    assert.equal(pending.status, 'running', JSON.stringify(pending))
    assert.equal(await app.evaluate((_electron, id) => global.__tapnow.drop(id), start.id), true)
    const done = await poll()
    assert.equal(done.status, 'succeeded', JSON.stringify(done))
    assert.equal(done.assets[0].type, media)
    const url = new URL(done.assets[0].url)
    assert.equal(url.protocol, 'oxlyc-local:')
    const [, id, ...parts] = url.pathname.split('/').map(decodeURIComponent)
    assert.equal(id, project.id)
    const file = fs.realpathSync(path.join(projectPath, ...parts))
    assert.ok(file.startsWith(projectPath + path.sep))
    assert.ok(fs.readFileSync(file).equals(fs.readFileSync(assets[media])))
  }
  const f = await app.evaluate(() => {
    const { calls, dialogs, downloads } = global.__tapnow
    return { calls, dialogs, downloads }
  })
  assert.equal(f.dialogs.length, 6)
  assert.ok(f.dialogs.every(d => d.defaultId === 0))
  assert.equal(f.dialogs.filter(d => d.message.includes('7 Tapies')).length, 5)
  assert.deepEqual(f.downloads, ['image', 'image', 'video', 'audio'])
  const creates = f.calls.filter(c => c.name.startsWith('create_'))
  assert.equal(creates.length, 4)
  assert.deepEqual(creates[1].args.image_ids, ['fixture-reference'])
  assert.deepEqual(f.calls.filter(c => c.name === 'estimate_generation_cost').slice(1).map(c => c.args),
    creates.map(c => ({ tool: c.name, arguments: c.args })))

  // The button supplies a reviewed price. Any unexpected native confirmation now cancels.
  await app.evaluate(() => { global.__tapnow.confirm = false })
  const callsSince = offset => app.evaluate((_electron, n) => global.__tapnow.calls.slice(n), offset)
  const callCount = () => app.evaluate(() => global.__tapnow.calls.length)
  const imageRequest = (tag, reference = false) => ({
    kind: reference ? 'image_edit' : 'text_to_image', prompt: 'Private draft ' + tag,
    extras: {
      nodeId: 'button-' + tag, modelKey: 'tapnow-image-mock-image', projectId: project.id,
      ...(reference && { archetypeInput: { tapnow_mode: 'reference', tapnow_images: ['https://fixture.invalid/source.png'] } }),
    },
  })
  const preview = (request, sendInputs = false, variants = 1) => page.evaluate(payload => window.oxlycDesktop.tasks.previewCost(payload),
    { vendor: 'tapnow', request, variants, sendInputs })
  const grant = (request, priceTicket) => page.evaluate(payload => window.oxlycDesktop.tasks.grantSpend(payload),
    { nodeIds: [request.extras.nodeId], maxAttemptsPerNode: 1, priceTicket })
  const run = (request, { grantId }) => page.evaluate(payload => window.oxlycDesktop.tasks.run(payload),
    { vendor: 'tapnow', request: { ...request, extras: { ...request.extras, grantId } } })
  const estimate = 'estimate_generation_cost'
  for (const reference of [false, true]) {
    const offset = await callCount()
    const request = imageRequest(reference ? 'edit' : 'text', reference)
    const variants = reference ? 2 : 1
    let quote = await preview(request, false, variants)
    if (reference) {
      assert.deepEqual(quote, { state: 'inputs', images: 1 })
      assert.deepEqual(await callsSince(offset), [], 'Hover must not upload or share references')
      quote = await preview(request, true, variants)
    }
    assert.equal(quote.state, 'price', JSON.stringify(quote))
    assert.equal(quote.amount, 7 * variants)
    assert.equal(quote.variants, variants)
    assert.equal(quote.unit, 'Tapies')
    assert.ok(quote.ticket)
    const before = await callsSince(offset)
    assert.deepEqual(before.map(c => c.name), reference ? ['upload_image', estimate] : [estimate])
    if (reference) assert.deepEqual(before[1].args.arguments.image_ids, ['fixture-reference'])
    else assert.ok(!JSON.stringify(before).includes(request.prompt), 'Hover must not share a draft prompt')
    const expectedCalls = before.map(c => c.name)
    for (let i = 0; i < variants; i++) {
      const started = await run(request, await grant(request, quote.ticket))
      assert.equal(started.status, 'queued', JSON.stringify(started))
      const calls = await callsSince(offset)
      expectedCalls.push(estimate, 'create_image')
      assert.deepEqual(calls.map(c => c.name), expectedCalls)
      const submitted = calls.at(-1)
      assert.equal(submitted.args.prompt, request.prompt)
      assert.deepEqual(calls.at(-2).args, { tool: submitted.name, arguments: submitted.args })
      if (reference) assert.deepEqual(submitted.args.image_ids, ['fixture-reference'])
    }
    await assert.rejects(grant(request, quote.ticket), /TapNow/, 'Cannot authorize more variants than quoted')
  }

  const changed = imageRequest('changed')
  const changedQuote = await preview(changed)
  const afterPreview = await callCount()
  await assert.rejects(run({ ...changed, prompt: 'Different draft' }, await grant(changed, changedQuote.ticket)), /TapNow/)
  assert.deepEqual(await callsSince(afterPreview), [], 'A different prompt needs a new quote')

  const higher = imageRequest('higher')
  const original = await preview(higher)
  assert.equal(original.amount, 7)
  const beforeIncrease = await callCount()
  await app.evaluate(() => { global.__tapnow.price = 8 })
  await assert.rejects(run(higher, await grant(higher, original.ticket)), /8 Tapies/)
  assert.deepEqual((await callsSince(beforeIncrease)).map(c => c.name), [estimate], 'A price increase must stop before create_image')
  await app.evaluate(() => { global.__tapnow.price = 70 })
  const batch = await preview(imageRequest('batch'), false, 2)
  assert.equal(batch.amount, 140)
  assert.equal(batch.insufficient, true)
  assert.equal(batch.ticket, undefined, 'Enough for one run does not mean enough for the batch')
  await app.evaluate(() => { global.__tapnow.price = 124 })
  const insufficient = await preview(imageRequest('insufficient'))
  assert.equal(insufficient.insufficient, true)
  assert.equal(insufficient.ticket, undefined, 'An unaffordable quote must not authorize generation')
  assert.equal(await app.evaluate(() => global.__tapnow.dialogs.length), f.dialogs.length, 'No dialogs in the button flow')

  assert.equal((await page.evaluate(() => window.oxlycDesktop.tapnow.disconnect())).connected, false)
  assert.equal(await app.evaluate(() => global.__tapnow.catalog()), false)
  console.log('PASS TapNow IPC, assistant cancellation, button pricing, reference consent, price increase guard, image/edit/video/audio, cache recovery, file bytes and disconnect. Simulated remote calls only.')
} finally {
  await app.close()
  const resolved = fs.realpathSync(temp)
  if (path.dirname(resolved) === fs.realpathSync(os.tmpdir()) && /^dopi-tapnow-[a-zA-Z0-9]{6}$/.test(path.basename(resolved))) {
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 })
  }
}
