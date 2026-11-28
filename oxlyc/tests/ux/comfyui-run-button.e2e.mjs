// Production canvas/IPC/run guard with a controlled backend and native-editor compilation stub.
// Native frontend compilation and session restore are covered by comfyui-session.e2e.mjs.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), repo = process.cwd()
const thumbnail = process.env.COMFYUI_THUMBNAIL_FIXTURE
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-comfy-run-button-'))
const output = path.join(repo, '.artifacts/comfyui-run-button'); fs.mkdirSync(output, { recursive: true })
const scope = { projectId: 'button-project', canvasId: 'canvas-1', nodeId: 'button-node' }
const uploads = Array.from({ length: 10 }, (_, index) => {
  const file = path.join(root, `工作流${10 - index}.json`)
  fs.writeFileSync(file, JSON.stringify({ nodes: [{ id: 1, type: 'Mock', widgets_values: [10 - index] }], extra: { retained: 'metadata' } }))
  return file
})
let posts = 0, completed = false, payload, offline = false
const backend = http.createServer(async (req, res) => {
  if (req.url === '/fixture-start') { offline = false; res.writeHead(200).end('{}'); return }
  if (req.url === '/fixture-stop') { offline = true; res.writeHead(200).end('{}'); return }
  if (offline && req.url === '/system_stats') { res.writeHead(503).end('{}'); return }
  let value = req.url === '/system_stats' ? {system:{comfyui_version:'fixture'},devices:[]} : {}
  if (req.url === '/object_info') value = { Mock: {} }
  if (req.method === 'POST') {
    assert.equal(req.url, '/prompt'); let body = ''; for await (const chunk of req) body += chunk
    payload = JSON.parse(body); posts++; value = { prompt_id: 'button-job', node_errors: {} }
  } else if (req.url === '/queue') value = { queue_running: payload && !completed ? [[0, 'button-job', {}, payload.extra_data]] : [], queue_pending: [] }
  else if (req.url.startsWith('/history') && completed) value = { 'button-job': { prompt: [0, 'button-job', {}, payload.extra_data], status: { status_str: 'success' }, outputs: {} } }
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
})
await new Promise(resolve => backend.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${backend.address().port}`, entry = path.join(root, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain,dialog}=require('electron');app.setAppPath(${JSON.stringify(repo)});
global.cancelExport=false;global.saveCalls=[];
dialog.showOpenDialog=async options=>{global.importOptions=options;return{canceled:false,filePaths:${JSON.stringify(uploads)}}};
dialog.showSaveDialog=async options=>{global.saveCalls.push(options);return{canceled:global.cancelExport,filePath:${JSON.stringify(path.join(root, 'download.json'))}}};
const {WorkflowStore}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/workflowStore.js'))});
const {WorkflowEditors}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/workflowEditor.js'))});
const {ComfyRuntimeManager}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/runtimeManager.js'))});
global.openCount=0;global.inspectCount=0;global.scanCount=0;global.warmScopes=[];global.detachedScopes=[];global.serviceStarts=0;global.cachedScopes=new Set();
ComfyRuntimeManager.prototype.knownService=()=>({root:'fixture',extraArgs:[]});
ComfyRuntimeManager.prototype.resumeKnownService=async()=>{global.serviceStarts++;await fetch(${JSON.stringify(base + '/fixture-start')});return ${JSON.stringify(base)}};
ComfyRuntimeManager.prototype.stop=async()=>{await fetch(${JSON.stringify(base + '/fixture-stop')});return{stopped:true,promptIds:[]}};
ComfyRuntimeManager.prototype.inspect=async function(_address,_discovery,_hints,rescan){
 global.inspectCount++;if(rescan){global.scanCount++;await new Promise(resolve=>{global.finishScan=resolve})}
 const online=(await fetch(${JSON.stringify(base + '/system_stats')})).ok;
 return{services:online?[{baseUrl:${JSON.stringify(base)},version:'fixture'}]:[],existingInstallations:[],installed:null,localInstallation:null,
 state:{phase:'idle',message:'fixture'},supported:true,recommended:'cpu',hardware:'fixture',packages:[],pythonBytes:0,defaultDirectory:${JSON.stringify(path.join(root,'runtime'))}};
};
WorkflowEditors.prototype.warm=async scope=>{global.warmScopes.push(scope)};
WorkflowEditors.prototype.hasEditor=scope=>global.cachedScopes.has(scope.nodeId);
WorkflowEditors.prototype.detach=async scope=>{global.detachedScopes.push(scope)};
WorkflowEditors.prototype.open=async function(scope){global.openCount++;global.cachedScopes.add(scope.nodeId);const runs=this.runs;return{visible:true,capture:async()=>{},win:{isDestroyed:()=>false,close(){},webContents:{executeJavaScript:async()=>{await runs.submit(scope,{prompt:{'1':{class_type:'Mock',inputs:{}}}});return true}}}}};
global.seedRunButton=(project,scope,recent=false)=>{
 const store=new WorkflowStore(()=>project),now=Date.now();
 store.update(scope,doc=>({...doc,baseUrl:${JSON.stringify(base)},graph:{nodes:[{id:1,type:'Mock'}]},runs:recent
  ?[{id:'recent',baseUrl:${JSON.stringify(base)},state:'recoverable',createdAt:now,updatedAt:now,outputs:[]}]
  :[{id:'completed-later',baseUrl:${JSON.stringify(base)},state:'completed',createdAt:2,updatedAt:2,outputs:[]},
    {id:'old-missing',baseUrl:${JSON.stringify(base)},state:'recoverable',createdAt:1,updatedAt:1,outputs:[]}]}));
 ${thumbnail ? `store.savePreview(scope,'data:image/jpeg;base64,'+require('node:fs').readFileSync(${JSON.stringify(thumbnail)}).toString('base64'));` : ''}
};
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};
app.on('browser-window-created',(_,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
 if(channel==='oxlyc:bots:desktop'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};return{};}
 return listener(...args);
});require(${JSON.stringify(path.join(repo, 'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(root, 'user'), OXLYC_SETTINGS_DIR: path.join(root, 'settings'), OXLYC_PROJECTS_DIR: path.join(root, 'projects'),
  HERMES_HOME: path.join(root, 'hermes'), OXLYC_HERMES_PYTHON: path.join(root, 'missing-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV']) delete env[key]
let app, page
try {
  fs.mkdirSync(path.join(root, 'settings'), { recursive: true }); fs.writeFileSync(path.join(root, 'settings/comfyui-workflow-server.json'), JSON.stringify({ baseUrl: base }))
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: repo, env })
  page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.waitForURL(/index\.html/)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1600, 1050))
  const project = await page.evaluate(async scope => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const snapshot = { nodes: [{ id: scope.nodeId, kind: 'comfyui', title: '运行按钮验证', categoryId: 'shots', position: { x: 100, y: 100 }, size: { width: 440, height: 380 } },
      { id: 'fresh-selected', kind: 'comfyui', title: '新节点预加载', categoryId: 'shots', position: { x: 640, y: 100 }, size: { width: 440, height: 380 } }], edges: [], groups: [], selectedNodeIds: ['fresh-selected'] }
    return window.oxlycDesktop.projects.create({ id: scope.projectId, name: '运行按钮验证', payload: { generationCanvas: snapshot, generationCanvases: [{ id: scope.canvasId, name: '1-1', snapshot, createdAt: 1, updatedAt: 1 }], activeGenerationCanvasId: scope.canvasId } })
  }, scope)
  await app.evaluate((_electron, { project, scope }) => global.seedRunButton(project, scope), { project: project.lastKnownRootPath, scope })
  await page.evaluate(scope => { location.hash = '/studio?projectId=' + scope.projectId }, scope); await page.reload()
  await page.getByRole('button', { name: '画布', exact: true }).click()
  const node = page.locator(`[data-comfyui-node="${scope.nodeId}"]`); await node.waitFor()
  if (thumbnail) {
    await page.waitForFunction(() => document.querySelector('.comfyui-node__thumbnail')?.naturalWidth > 0)
  }
  await page.locator('[data-comfyui-node="fresh-selected"] .comfyui-node__preview').click()
  await app.evaluate(async () => {
    const deadline = Date.now() + 5000
    while (!global.warmScopes.some(scope => scope.nodeId === 'fresh-selected') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
    if (!global.warmScopes.some(scope => scope.nodeId === 'fresh-selected')) throw Error('Selected new node did not prewarm automatically')
  })
  await node.locator('.comfyui-node__preview').dblclick()
  await page.waitForFunction(() => !document.querySelector('.comfyui-node__status')?.textContent.includes('正在打开'))
  assert.equal(await app.evaluate(() => global.openCount), 1, 'Double click opens exactly one editor')
  assert.equal(await app.evaluate(() => global.inspectCount), 0, 'Opening a connected node does not inspect installations')
  await node.getByRole('button', { name: '刷新工作流状态', exact: true }).click()
  await node.getByText('已检查：该节点没有运行中的任务，旧记录已保留，可以运行。', { exact: true }).waitFor()
  const run = node.getByRole('button', { name: '运行', exact: true }); assert(await run.isEnabled())
  assert.equal(await node.getByRole('button', { name: '查看任务', exact: true }).count(), 0)
  assert.equal(posts, 0)
  await node.screenshot({ path: path.join(output, 'ready.png') })
  await run.click()
  await node.getByRole('button', { name: '正在运行', exact: true }).waitFor()
  assert.equal(posts, 1); assert(await node.getByRole('button', { name: '正在运行', exact: true }).isDisabled())
  await node.getByRole('button', { name: '刷新工作流状态', exact: true }).click()
  await node.getByText('任务正在运行，结果会自动回到画布。', { exact: true }).waitFor()
  assert.equal(posts, 1)
  completed = true
  await node.getByRole('button', { name: '刷新工作流状态', exact: true }).click()
  await run.waitFor(); assert(await run.isEnabled()); assert.equal(posts, 1)
  if (thumbnail) await node.screenshot({ path: path.join(output, 'node-preview.png') })
  await app.evaluate((_electron, { project, scope }) => global.seedRunButton(project, scope, true), { project: project.lastKnownRootPath, scope })
  await node.getByRole('button', { name: '刷新工作流状态', exact: true }).click()
  await node.getByText('任务状态仍待确认，未重复提交。请检查服务连接后刷新。', { exact: true }).waitFor()
  await run.click()
  await node.getByText('任务状态仍待确认，未重复提交。请检查服务连接后刷新。', { exact: true }).waitFor()
  assert.equal(posts, 1)
  await node.screenshot({ path: path.join(output, 'unconfirmed.png') })
  assert.equal(await app.evaluate(() => global.inspectCount), 0, 'Running and refreshing never scan installations')
  const inherited = await page.evaluate(async ({ scope, base }) => {
    const bridge = window.oxlycDesktop.comfyuiWorkflow, fresh = { ...scope, nodeId: 'fresh-node' }
    await bridge.connect(scope, base)
    const untouched = await bridge.read(fresh); if (untouched.updatedAt !== 0) throw Error('Fixture must start with an unconfigured node')
    await bridge.warm(fresh)
    if (!await bridge.prepare(fresh)) throw Error('New node did not reuse the selected service')
    return { fresh: (await bridge.read(fresh)).baseUrl, original: (await bridge.read(scope)).baseUrl }
  }, { scope, base })
  assert.equal(inherited.fresh, base); assert.equal(inherited.original, base)
  assert((await app.evaluate(() => global.warmScopes)).some(scope => scope.nodeId === 'fresh-node'), 'Brand-new node reaches prewarming without an installation scan')
  await node.getByRole('button', { name: '连接设置', exact: true }).click()
  await node.getByRole('button', { name: '环境设置', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'ComfyUI 环境设置' })
  await setup.getByRole('tab', { name: '本机环境', exact: true }).click()
  assert.equal(await app.evaluate(() => global.scanCount), 0, 'Opening setup only reads known environments')
  await setup.getByRole('button', { name: '扫描本机环境', exact: true }).click()
  await setup.getByRole('button', { name: '后台扫描中…', exact: true }).waitFor()
  assert(await setup.getByRole('button', { name: '添加目录', exact: true }).isEnabled(), 'Background scan does not lock existing controls')
  await setup.getByRole('button', { name: '关闭环境设置', exact: true }).click()
  await node.getByRole('button', { name: '刷新工作流状态', exact: true }).click()
  assert.equal(await app.evaluate(() => global.scanCount), 1)
  await app.evaluate(() => global.finishScan())
  await node.getByRole('button', { name: '环境设置', exact: true }).click()
  await setup.getByRole('button', { name: '扫描本机环境', exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.scanCount), 1, 'Reopening setup never starts another scan')
  await setup.getByRole('button', { name: '关闭环境设置', exact: true }).click()
  await node.getByRole('button', { name: '连接设置', exact: true }).click()
  const scansBeforeLibrary = await app.evaluate(() => global.inspectCount)
  await node.getByRole('button', { name: '导入工作流', exact: true }).click()
  const personal = page.getByRole('dialog', { name: '我的工作流', exact: true })
  await personal.getByText('我的工作流 · 10', { exact: true }).waitFor()
  assert.equal(await personal.getByRole('listitem').count(), 10)
  assert.deepEqual(await personal.locator('li > span').allTextContents(), Array.from({ length: 10 }, (_, index) => `工作流${index + 1}`))
  assert((await app.evaluate(() => global.importOptions.properties)).includes('multiSelections'))
  await personal.getByRole('button', { name: '下载 工作流1.json', exact: true }).click()
  await personal.getByText('工作流已下载到所选位置。', { exact: true }).waitFor()
  assert.deepEqual(fs.readFileSync(path.join(root, 'download.json')), fs.readFileSync(uploads.at(-1)), 'Personal download preserves uploaded bytes')
  const shared = await page.evaluate(async scope => {
    await window.oxlycDesktop.projects.create({ id: 'library-other-project', name: '个人库隔离验证', payload: {} })
    return window.oxlycDesktop.comfyuiWorkflow.personalLibrary({ ...scope, projectId: 'library-other-project', nodeId: 'another-node' })
  }, scope)
  assert.equal(shared.files.length, 10, 'Other projects see the same personal library')
  await personal.screenshot({ path: path.join(output, 'personal-library.png') })
  await personal.getByRole('listitem').first().getByRole('button', { name: '使用', exact: true }).click()
  await personal.waitFor({ state: 'detached' })
  await node.getByRole('button', { name: '导出工作流', exact: true }).click()
  await node.getByText('当前工作流已导出到所选位置。', { exact: true }).waitFor()
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'download.json'), 'utf8')), JSON.parse(fs.readFileSync(uploads.at(-1), 'utf8')), 'Current graph export can round-trip as editor JSON')
  assert.equal((await app.evaluate(() => global.saveCalls)).at(-1).defaultPath, '工作流1.json')
  const exported = fs.readFileSync(path.join(root, 'download.json'))
  await app.evaluate(() => { global.cancelExport = true })
  await node.getByRole('button', { name: '导出工作流', exact: true }).click()
  await node.getByText('已取消导出。', { exact: true }).waitFor()
  assert.deepEqual(fs.readFileSync(path.join(root, 'download.json')), exported, 'Cancel does not write')
  assert.equal(await app.evaluate(() => global.inspectCount), scansBeforeLibrary, 'Personal library never scans or probes environments')
  assert.equal(posts, 1, 'Import, use and downloads never execute a workflow')
  await app.evaluate((_electron, { project, scope }) => global.seedRunButton(project, scope), { project: project.lastKnownRootPath, scope })
  const offlineState = await page.evaluate(async ({ scope, base }) => {
    const bridge = window.oxlycDesktop.comfyuiWorkflow, fresh = { ...scope, nodeId: 'stopped-new-node' }
    await bridge.runtime.stop(base, true)
    if (await bridge.prepare(scope, 'run')) throw Error('Stopped service was accepted for Run')
    await bridge.warm(fresh)
    if (await bridge.prepare(fresh)) throw Error('New offline node was automatically started')
    if (!await bridge.prepare(scope)) throw Error('Cached editor was not available offline')
    const cached = await bridge.open(scope)
    try { await bridge.run(scope); throw Error('Offline run unexpectedly accepted') }
    catch (error) { if (!error.message.includes('任务未提交')) throw error }
    return cached.service
  }, { scope, base })
  assert.equal(offlineState.online, false); assert.equal(offlineState.canStart, true)
  assert.equal(await app.evaluate(() => global.serviceStarts), 0); assert.equal(posts, 1)
  await node.getByRole('button', { name: '刷新工作流状态', exact: true }).click()
  await node.getByText(/服务已停止或连接不可用/).waitFor()
  await run.click()
  await setup.getByRole('button', { name: '启动当前服务', exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.serviceStarts), 0); assert.equal(posts, 1)
  await setup.screenshot({ path: path.join(output, 'offline-start-prompt.png') })
  await setup.getByRole('button', { name: '启动当前服务', exact: true }).click()
  await setup.waitFor({ state: 'detached' })
  await node.getByText('服务已启动，工作流未自动运行。请点击运行。', { exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.serviceStarts), 1); assert.equal(posts, 1)
  await node.locator('.comfyui-node__preview').click(); await page.keyboard.press('Delete')
  await node.waitFor({ state: 'detached' })
  assert((await app.evaluate(() => global.detachedScopes)).some(item => item.nodeId === scope.nodeId), 'Deleting a real canvas node releases its editor')
  const report = { root, checks: ['Double click opens once; open/run/refresh never inspect installations', 'New node reuses the explicitly selected service without changing existing nodes', 'Only an explicit scan click starts discovery; UI stays interactive and can close while it runs', 'Old missing receipt does not replace Run with View Task', 'Refresh always shows visible feedback', 'Real canvas click reaches production run guard and submits exactly once', 'Active task disables new Run; refresh never submits', 'Completion restores Run', 'Recent uncertain submission gives feedback and blocks duplicates'], submissions: posts }
  report.checks.push('Ten-file personal import, natural order and access from another project without environment scans', 'Personal download preserves original bytes; current-node export round-trips all graph metadata; cancel writes nothing', 'Choosing a personal template never submits a job; deleting its node releases the editor')
  report.checks.push('Manual stop persists through read, prepare, warm and cached open; offline Run only prompts; explicit start does not execute the graph')
  fs.writeFileSync(path.join(output, 'acceptance.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2))
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  if (app) { const pid = app.process().pid; let timer
    try { await Promise.race([app.close(), new Promise((resolve, reject) => { timer = setTimeout(() => { try { process.kill(pid, 0); reject(Error('Isolated app did not quit')) } catch (error) { if (error.code === 'ESRCH') resolve(); else reject(error) } }, 10000) })]) } finally { clearTimeout(timer) }
  }
  backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve))
}
