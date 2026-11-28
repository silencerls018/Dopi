// Native ComfyUI frontend, isolated Electron/project, controlled queue. Never submits to the borrowed GPU service.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), repo = process.cwd()
const native = process.env.COMFYUI_SESSION_TEST_URL || 'http://127.0.0.1:28189'
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-session-ui-'))
const output = path.join(repo, '.artifacts/comfyui-session'); fs.mkdirSync(output, { recursive: true })
const library = path.join(root, 'source'); fs.mkdirSync(library)
for (const name of ['project', 'other']) fs.mkdirSync(path.join(root, name))
const graph = width => ({ last_node_id: 2, last_link_id: 1, nodes: [
  { id: 1, type: 'EmptyImage', pos: [100, 100], size: [300, 160], flags: {}, order: 0, mode: 0, inputs: [], outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [1] }], properties: { 'Node name for S&R': 'EmptyImage' }, widgets_values: [width, 64, 1, 0] },
  { id: 2, type: 'SaveImage', pos: [500, 100], size: [300, 160], flags: {}, order: 1, mode: 0, inputs: [{ name: 'images', type: 'IMAGE', link: 1 }], outputs: [], properties: { 'Node name for S&R': 'SaveImage' }, widgets_values: ['OxlycSessionTest'] },
], links: [[1, 1, 0, 2, 0, 'IMAGE']], groups: [], config: {}, extra: {}, version: 0.4 })
for (const [name, width] of [['甲', 64], ['乙', 96]]) {
  fs.mkdirSync(path.join(library, name)); fs.writeFileSync(path.join(library, name, '同名.json'), JSON.stringify(graph(width)))
}
const sourceBefore = fs.readdirSync(library).map(name => fs.readFileSync(path.join(library, name, '同名.json'), 'utf8'))
const jobs = [], websocketIds = [], writes = [], sockets = new Set(); let downloads = 0, delayNext = false, releaseSubmission
const json = (res, value, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
const queueItem = job => [0, job.id, job.body.prompt, job.body.extra_data]
const history = job => ({ prompt: queueItem(job), status: { status_str: 'success', completed: true }, outputs: { '2': { images: [{ filename: 'recovered.png', subfolder: '', type: 'output' }] } } })
const backend = http.createServer(async (req, res) => {
  try {
    const route = new URL(req.url, 'http://fixture').pathname.replace(/^\/api(?=\/)/, '')
    if (req.method === 'POST') {
      writes.push(route); assert.equal(route, '/prompt', 'Only explicit native queue submission may mutate the fixture')
      let text = ''; for await (const chunk of req) text += chunk
      const job = { id: `fixture-${jobs.length + 1}`, body: JSON.parse(text), completed: false }; jobs.push(job)
      if (delayNext) { delayNext = false; await new Promise(resolve => { releaseSubmission = resolve }) }
      return json(res, { prompt_id: job.id, number: jobs.length, node_errors: {} })
    }
    if (route === '/queue') return json(res, { queue_running: jobs.filter(job => !job.completed).map(queueItem), queue_pending: [] })
    if (route === '/history' || route.startsWith('/history/')) return json(res, Object.fromEntries(jobs.filter(job => job.completed && (route === '/history' || route.endsWith('/' + job.id))).map(job => [job.id, history(job)])))
    if (route.startsWith('/jobs/')) {
      const job = jobs.find(job => route.endsWith('/' + job.id)); if (!job) return json(res, {}, 404)
      return json(res, { id: job.id, status: job.completed ? 'completed' : 'in_progress', create_time: 1, workflow_id: job.body.extra_data?.extra_pnginfo?.workflow?.id, outputs: job.completed ? history(job).outputs : {} })
    }
    if (route === '/view') {
      downloads++; return res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'))
    }
    // GET-only frontend, node definitions and extension assets from the installed backend.
    const upstream = http.get(new URL(req.url, native), { headers: { ...req.headers, host: new URL(native).host, origin: native, referer: native + '/' } }, response => { res.writeHead(response.statusCode, response.headers); response.pipe(res) })
    upstream.on('error', error => { if (!res.headersSent) json(res, { error: error.message }, 502); else res.destroy() })
    res.on('close', () => upstream.destroy())
  } catch (error) { json(res, { error: error.message }, 500) }
})
backend.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
backend.on('upgrade', (req, socket) => {
  const sid = new URL(req.url, 'http://fixture').searchParams.get('clientId'); websocketIds.push(sid)
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  const body = Buffer.from(JSON.stringify({ type: 'status', data: { status: { exec_info: { queue_remaining: jobs.filter(job => !job.completed).length } }, sid } }))
  const header = body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255])
  socket.write(Buffer.concat([header, body])); socket.on('error', () => {})
})
await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${backend.address().port}`, entry = path.join(root, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');
app.setAppPath(${JSON.stringify(repo)});
app.setPath('userData',${JSON.stringify(path.join(root, 'user'))});
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.whenReady().then(()=>{
 const {WorkflowStore}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/workflowStore.js'))});
 const {WorkflowRuns}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/workflowRuns.js'))});
 const {WorkflowEditors,registerWorkflowEditorQuit}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/workflowEditor.js'))});
 const resolve=id=>require('path').join(${JSON.stringify(root)},id),store=new WorkflowStore(resolve),runs=new WorkflowRuns(store,resolve);
 global.serviceOnline=true;global.serviceStarts=0;
 const service=()=>({baseUrl:${JSON.stringify(base)},online:global.serviceOnline,canStart:true,message:'服务已停止；运行前请启动服务。'});
 const editors=new WorkflowEditors(store,runs,async()=>[{directory:${JSON.stringify(library)},label:'验收库'}],undefined,()=>({read:async()=>service(),start:async()=>{global.serviceStarts++;global.serviceOnline=true;return service()}}));registerWorkflowEditorQuit(editors);
 const scope={projectId:'project',canvasId:'canvas',nodeId:'node'},other={...scope,projectId:'other'};
 for(const s of [scope,other])if(!store.read(s).graph)store.update(s,d=>({...d,editorMode:'tabs',baseUrl:${JSON.stringify(base)}}));
 global.audit={store,runs,editors,scope,other};new BrowserWindow({show:false}).loadURL('data:text/html,Session acceptance');
});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
const launch = async () => {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], env, cwd: repo })
  app.on('window', page => {
    let errors = 0
    page.on('dialog', dialog => { void dialog.dismiss().catch(() => {}) })
    page.on('pageerror', error => console.error('Frontend:', error.message))
    page.on('console', message => { if (message.type() === 'error' && errors++ < 10) console.error('Frontend:', message.text()) })
  })
  await app.firstWindow()
}
const open = async () => {
  console.log('Opening native editor')
  const timer = setTimeout(async () => {
    for (const page of await app.windows()) if (page.url().startsWith('http:')) console.log('Startup:', await page.evaluate(() => ({ url: location.href, app: !!window.app, spinner: window.app?.extensionManager?.spinner, splash: !!document.getElementById('splash-loader'), text: document.body.innerText.slice(0, 700) })))
  }, 15000)
  try { await app.evaluate(async () => { const { editors, scope } = global.audit; await editors.open(scope) }) } finally { clearTimeout(timer) }
  return (await app.windows()).find(page => page.url().startsWith('http:'))
}
const close = async page => {
  await app.evaluate(async () => { const { editors, scope } = global.audit; const editor = await editors.open(scope, false); editor.win.close(); await editor.parking });
}
const read = () => app.evaluate(() => global.audit.store.read(global.audit.scope))
const capture = () => app.evaluate(async () => { const { editors, scope } = global.audit; await editors.capture(scope) })
async function quit() {
  const current = app, pid = current.process().pid; let timer
  try { await Promise.race([current.close(), new Promise((resolve, reject) => { timer = setTimeout(() => { try { process.kill(pid, 0); reject(Error('Isolated test app failed to quit')) } catch (error) { if (error.code === 'ESRCH') resolve(); else reject(error) } }, 15000) })]) }
  finally { clearTimeout(timer); app = undefined }
}
const signature = session => ({ active: session.activePath, tabs: session.tabs.map(tab => ({ path: tab.path, title: tab.title, width: tab.graph.nodes[0]?.widgets_values?.[0] })) })
const report = { root, native, checks: [], timings: {} }
try {
  await launch(); const coldStart = performance.now(); let page = await open(); report.timings.coldOpenMs = Math.round(performance.now() - coldStart)
  assert.equal((await read()).editorSession.tabs.length, 1, 'No extra bootstrap tab')
  await page.evaluate(async third => {
    const app = window.app, store = app.extensionManager.workflow
    for (const workflow of store.workflows.filter(workflow => workflow.path.includes('验收库') && workflow.path.endsWith('同名.json'))) {
      await workflow.load(); await app.loadGraphData(workflow.activeState, true, true, workflow)
    }
    const temp = store.createTemporary('草稿 中文.json', third); await temp.load(); await app.loadGraphData(third, true, true, temp)
    store.reorderWorkflows(store.openWorkflows.length - 1, 0)
    const target = store.openWorkflows.find(workflow => workflow.path.includes('/甲/'))
    await app.loadGraphData(target.activeState, true, true, target)
    app.graph.getNodeById(1).widgets.find(widget => widget.name === 'width').value = 160
    app.canvas.ds.scale = 0.7; app.canvas.ds.offset = [40, 80]
  }, graph(128))
  await close(page); const expected = signature((await read()).editorSession)
  const previewFile = path.join(await app.evaluate(() => global.audit.store.directory(global.audit.scope)), 'preview.jpg')
  const preview = { file: previewFile, bytes: fs.statSync(previewFile).size, version: (await read()).previewVersion,
    size: await app.evaluate(({ nativeImage }, file) => nativeImage.createFromPath(file).getSize(), previewFile) }
  assert(preview.version); assert(preview.bytes > 1000 && preview.bytes < 384 * 1024)
  assert(preview.size.width <= 640 && preview.size.height <= 400)
  fs.copyFileSync(preview.file, path.join(output, 'workflow-thumbnail.jpg'))
  report.checks.push('Native workflow thumbnail is persisted as a bounded JPEG separate from original workflow and images')
  assert.equal(expected.tabs.length, 4); assert.equal(expected.tabs[0].title, '草稿 中文')
  assert.equal(expected.tabs.filter(tab => tab.title === '同名').length, 2)
  assert.equal((await read()).graph.nodes[0].widgets_values[0], 160)
  const beforeReopen = page, warmStart = performance.now()
  page = await open(); report.timings.cachedOpenMs = Math.round(performance.now() - warmStart)
  assert.equal(page, beforeReopen, 'Close/reopen reuses the identical renderer without navigation')
  await capture(); assert.deepEqual(signature((await read()).editorSession), expected)
  assert.deepEqual(await page.evaluate(() => [window.app.canvas.ds.scale, ...window.app.canvas.ds.offset]), [0.7, 40, 80])
  assert.equal(jobs.length, 0)
  report.checks.push('Native multi-tab close/reopen: duplicate filenames, names, order, selected tab, unsaved widgets and viewport; zero submissions')
  console.log(report.checks.at(-1))
  await page.screenshot({ path: path.join(output, 'restored-tabs.png') })
  // Save the last edit through the normal full-app quit path, without waiting for autosave.
  await page.evaluate(() => { window.app.graph.getNodeById(1).widgets.find(widget => widget.name === 'width').value = 192 })
  await quit(); await launch(); page = await open(); await capture()
  assert.equal((await read()).graph.nodes[0].widgets_values[0], 192)
  assert.deepEqual(signature((await read()).editorSession).tabs.map(tab => [tab.path, tab.title]), expected.tabs.map(tab => [tab.path, tab.title]))
  assert.equal((await read()).editorSession.activePath, expected.active); assert.equal(jobs.length, 0)
  report.checks.push('Full app quit and fresh process restore all tabs plus last immediate edit, without execution')
  await close(page)
  // Canvas Run with the editor closed compiles only the last selected tab through the real frontend.
  await app.evaluate(() => {
    const { store, scope } = global.audit
    store.update(scope, doc => ({ ...doc, runs: [{ id: 'old-missing-receipt', baseUrl: doc.baseUrl, state: 'recoverable', createdAt: 1, updatedAt: 1, outputs: [] }] }))
  })
  await app.evaluate(async () => { const { editors, scope } = global.audit; await editors.run(scope) })
  assert.equal(jobs.length, 1); assert.equal(jobs[0].body.prompt['1'].inputs.width, 192)
  assert.equal((await read()).runs.find(run => run.id === 'old-missing-receipt').state, 'not_found')
  await app.evaluate(async () => { const { editors, scope } = global.audit; await Promise.all([editors.run(scope), editors.run(scope)]) })
  assert.equal(jobs.length, 1); assert.equal((await read()).runs[0].state, 'running')
  report.checks.push('Closed-editor canvas Run submits selected tab despite an old missing receipt; repeated clicks while running only reconcile')
  await app.evaluate(async () => { const { editors, scope } = global.audit; await editors.detach(scope); if (editors.hasEditor(scope)) throw Error('Deleted node retained its renderer') })
  assert.equal(jobs.length, 1); assert.equal(jobs[0].completed, false)
  assert((await read()).graph.nodes.length > 0, 'Node removal retains draft and task receipts for recovery/undo')
  report.checks.push('Node deletion releases its editor without stopping the shared backend, dropping its draft or repeating its running task')
  await quit(); assert.equal(jobs[0].completed, false); await launch(); page = await open()
  await app.evaluate(async () => { const { runs, scope } = global.audit; await runs.refresh(scope) })
  assert.equal((await read()).runs[0].state, 'running'); assert.equal(jobs.length, 1)
  jobs[0].completed = true
  await app.evaluate(async () => { const { runs, scope } = global.audit; await runs.refresh(scope); await runs.refresh(scope) })
  const completed = await read(); assert.equal(completed.runs[0].state, 'completed')
  assert(completed.runs[0].outputs[0].url); assert.equal(downloads, 1); assert.equal(jobs.length, 1)
  assert(websocketIds.filter(id => id === jobs[0].body.client_id).length >= 3, 'Stable websocket identity across new proxy ports/processes')
  assert(writes.every(route => route === '/prompt')); assert.equal(writes.length, 1)
  report.checks.push('Borrowed backend survives UI/app quit; stable websocket reconnect; one result import, no cancellation or duplicate POST (owned shutdown tested separately)')
  // Closing during native graph compilation/POST must let the acceptance receipt finish first.
  delayNext = true
  const submitting = page.evaluate(async () => { await window.app.queuePrompt(0, 1) })
  const deadline = Date.now() + 10000
  while (!releaseSubmission && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25))
  assert(releaseSubmission, 'Native frontend reached the controlled delayed submission')
  const closing = close(page); await new Promise(resolve => setTimeout(resolve, 200))
  assert.equal(page.isClosed(), false, 'Window remains alive until the submission receipt is saved')
  releaseSubmission(); await submitting; await closing
  assert.equal((await read()).runs[0].promptId, 'fixture-2'); assert.equal(jobs.length, 2)
  page = await open(); assert.equal(jobs.length, 2)
  jobs[1].completed = true
  await app.evaluate(async () => { const { runs, scope } = global.audit; await runs.refresh(scope) })
  assert.equal((await read()).runs[0].state, 'completed'); assert.equal(writes.length, 2)
  report.checks.push('Closing during delayed native submission waits for its receipt; reopening never replays it')
  await page.evaluate(async () => {
    const store = window.app.extensionManager.workflow
    await store.closeWorkflow(store.openWorkflows.find(tab => tab.filename === '未命名工作流'))
    await store.renameWorkflow(store.openWorkflows.find(tab => tab.filename === '草稿 中文'), 'workflows/草稿 已改名.json')
  })
  await close(page); page = await open(); await capture()
  assert.equal((await read()).editorSession.tabs.length, 3)
  assert.equal((await read()).editorSession.tabs[0].title, '草稿 已改名')
  assert.equal((await read()).editorSession.activePath, expected.active)
  report.checks.push('Renamed tabs retain their name and position; deliberately closed tabs stay closed')
  await app.evaluate(async () => { const { editors, other } = global.audit; await editors.open(other) })
  const isolated = await app.evaluate(() => global.audit.store.read(global.audit.other))
  assert.equal(isolated.editorSession.tabs.length, 1); assert.equal(isolated.graph.nodes.length, 0); assert.equal(isolated.runs.length, 0)
  assert.deepEqual(fs.readdirSync(library).map(name => fs.readFileSync(path.join(library, name, '同名.json'), 'utf8')), sourceBefore)
  report.checks.push('Project isolation and original library files unchanged')
  // New nodes use one active workflow; legacy multi-tab records above remain recoverable.
  await app.evaluate(async (_electron, base) => {
    const { store, editors, scope } = global.audit
    const single = { ...scope, nodeId: 'single' }; global.audit.single = single
    store.update(single, doc => ({ ...doc, baseUrl: base })); await editors.open(single)
  }, base)
  const singleUrl = await app.evaluate(async () => { const { editors, single } = global.audit; return (await editors.open(single)).win.webContents.getURL() })
  const single = (await app.windows()).find(item => item.url() === singleUrl)
  assert(single)
  await single.evaluate(async () => {
    const app = window.app, store = app.extensionManager.workflow
    const first = store.workflows.find(item => item.path.includes('/甲/') && item.path.endsWith('同名.json'))
    await first.load(); await app.loadGraphData(first.activeState, true, true, first)
    app.graph.getNodeById(1).widgets.find(widget => widget.name === 'width').value = 208
    const second = store.workflows.find(item => item.path.includes('/乙/') && item.path.endsWith('同名.json'))
    await second.load(); await app.loadGraphData(second.activeState, true, true, second)
    if (store.openWorkflows.length !== 1) throw new Error('Switch left extra tabs open')
  })
  await app.evaluate(async () => { const { editors, single } = global.audit; await editors.capture(single) })
  const singleDoc = await app.evaluate(() => global.audit.store.read(global.audit.single))
  assert.equal(singleDoc.editorSession.tabs.length, 1); assert(singleDoc.editorSession.activePath.includes('/乙/'))
  const retained = await single.evaluate(async () => {
    const store = window.app.extensionManager.workflow
    return Promise.all(store.workflows.filter(tab => tab.path.includes('切换前自动保留')).map(async tab => { await tab.load(); return tab.activeState }))
  })
  assert(retained.some(graph => graph.nodes[0]?.widgets_values?.[0] === 208), 'Unsaved old workflow is recoverable from native library')
  assert.equal(jobs.length, 2, 'Choosing another workflow never executes it')
  await app.evaluate(async () => {
    const { editors, single } = global.audit; const editor = await editors.open(single, false)
    editor.win.close(); await editor.parking; await editors.run(single)
  })
  assert.equal(jobs.length, 3); assert.equal(jobs[2].body.prompt['1'].inputs.width, singleDoc.graph.nodes[0].widgets_values[0])
  await app.evaluate(async () => { const { editors, single } = global.audit; await editors.open(single) })
  assert.equal(jobs.length, 3, 'Reopening a cached page does not repeat execution')
  jobs[2].completed = true
  await app.evaluate(async () => { const { runs, single } = global.audit; await runs.refresh(single) })
  report.checks.push('Single-workflow node replaces the active tab and retains the previous unsaved graph in its project library')
  await single.screenshot({ path: path.join(output, 'single-workflow.png') })
  const evicted = single.waitForEvent('close')
  await app.evaluate(async () => {
    const { editors, single, scope, other } = global.audit
    for (const target of [single, scope, other]) {
      const editor = await editors.open(target, false); editor.win.close(); await editor.parking
    }
    const hidden = [...editors.editors.values()].filter(editor => editor.hiddenAt !== undefined)
    if (hidden.length > 2) throw Error('Hidden editor cache exceeded two pages')
  })
  await evicted
  assert(single.isClosed(), 'The oldest hidden page is evicted when a third page closes')
  await app.evaluate(async () => { const { editors, single } = global.audit; await editors.open(single); await editors.capture(single) })
  const recoveredSingle = await app.evaluate(() => global.audit.store.read(global.audit.single))
  assert.deepEqual(recoveredSingle.editorSession, singleDoc.editorSession, 'Eviction restores the current workflow from the saved session')
  const expiryUrl = await app.evaluate(async () => { const { editors, single } = global.audit; return (await editors.open(single)).win.webContents.getURL() })
  const expiryPage = (await app.windows()).find(item => item.url() === expiryUrl)
  const expired = expiryPage.waitForEvent('close')
  await app.evaluate(async () => {
    const { editors, single } = global.audit; editors.cache.idleMs = 250
    const editor = await editors.open(single, false); editor.win.close(); await editor.parking
    if (!editor.win.webContents.getBackgroundThrottling()) throw Error('Hidden renderer was not throttled')
  })
  await expired
  report.checks.push('Two-page LRU bound, saved recovery after eviction, hidden renderer throttling and idle-time release')
  await app.evaluate(async (_electron, base) => {
    const { editors, store, scope } = global.audit; editors.cache.idleMs = 120000
    const warm = { ...scope, nodeId: 'warm' }; store.update(warm, doc => ({ ...doc, baseUrl: base }))
    const keys = new Set(editors.editors.keys())
    await editors.warm(warm)
    if (editors.isOpen(warm)) throw Error('Prewarming displayed a window')
    const before = [...editors.editors].find(([key]) => !keys.has(key))[1].win.id
    const opened = await editors.open(warm)
    if (opened.win.id !== before) throw Error('Prewarmed page was recreated')
  }, base)
  assert.equal(jobs.length, 3)
  report.checks.push('Prewarming stays hidden, reuses the renderer on open and never submits a workflow')
  const cachedId = await app.evaluate(async (_electron, replacement) => {
    const { editors, store, scope } = global.audit, warm = { ...scope, nodeId: 'warm' }
    const editor = await editors.open(warm); editor.win.close(); await editor.parking
    if (editor.visible) throw Error('Fixture editor did not park')
    await editors.useTemplate(warm, replacement, '离线替换.json')
    if (store.read(warm).graph.nodes[0].widgets_values[0] !== 224) throw Error('Parked draft was not replaced')
    global.serviceOnline = false
    const reopened = await editors.open(warm)
    if (reopened.win.id !== editor.win.id) throw Error('Offline cache was recreated')
    return reopened.win.id
  }, graph(224))
  const cached = await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id).webContents.getURL(), cachedId)
  const offlinePage = (await app.windows()).find(item => item.url() === cached)
  await offlinePage.locator('#oxlyc-service-status').waitFor()
  assert.equal(await offlinePage.evaluate(() => window.app.extensionManager.queueSettings.mode), 'disabled')
  const refusal = await offlinePage.evaluate(async () => {
    const response = await fetch('/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: {} }) })
    return { status: response.status, body: await response.json() }
  })
  assert.equal(refusal.status, 503); assert.match(refusal.body.error, /服务已停止/)
  assert.equal(await app.evaluate(() => global.serviceStarts), 0); assert.equal(jobs.length, 3)
  await offlinePage.screenshot({ path: path.join(output, 'offline-cache.png') })
  await offlinePage.getByRole('button', { name: '启动服务', exact: true }).click()
  await offlinePage.locator('#oxlyc-service-status').waitFor({ state: 'detached' })
  assert.equal(await app.evaluate(() => global.serviceStarts), 1); assert.equal(jobs.length, 3)
  assert.equal(await offlinePage.evaluate(() => window.app.extensionManager.queueSettings.mode), 'disabled')
  report.checks.push('Parked single-workflow cache can checkpoint and replace a personal template', 'Offline cached editor reopens without restart, shows a banner and refuses submissions; explicit start never queues a job')
  fs.writeFileSync(path.join(output, 'acceptance.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2))
} catch (error) { console.error('Acceptance failure:', error); throw error } finally {
  if (app) await quit()
  for (const socket of sockets) socket.destroy()
  await new Promise(resolve => backend.close(resolve))
}
