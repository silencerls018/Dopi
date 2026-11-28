// Real Electron/renderer/preload/catalog/task pipeline. All provider boundaries are strict local fixtures.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-creative-desktop-')), home = path.join(temp, 'home'), userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/creative-media/desktop')
for (const dir of [home, userData, output]) fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: false, state: 'running', remote: 'simulated', paidGeneration: false }))
const videoPath = path.join(temp, 'fixture.mp4')
assert.equal(spawnSync(require('@ffmpeg-installer/ffmpeg').path, ['-f', 'lavfi', '-i', 'color=c=purple:s=64x64:d=0.2', '-pix_fmt', 'yuv420p', '-y', videoPath], { windowsHide: true }).status, 0)
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow,shell}=require('electron');const fs=require('fs'),path=require('path');
require('os').homedir=()=>${JSON.stringify(home)};
app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};
app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.on('browser-window-created',(_e,win)=>win.hide());
const f=global.__creativeFixture={installed:false,logged:false,calls:[],requests:[],opened:[],failLogin:false,holdAccount:false,failProjectReads:false,holdModels:false,modelWaiters:[],holdJobs:false,jobWaiters:[],syncRequests:0,ipcErrors:[],storyCount:0,projects:[]};
const base=${JSON.stringify(path.join(root, 'dist-electron'))};
f.catalog=()=>require(path.join(base,'catalog/catalogStore.js')).readCatalog();
f.dropTask=id=>require(path.join(base,'runtime.js')).taskCache.delete(id);
f.expire=(p,id)=>{const s=require(path.join(base,'catalog/creativeMediaJobStore.js')),j=s.readCreativeJob(p,id);j.lastChecked=0;s.saveCreativeJob(j)};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lN8AAAAASUVORK5CYII=','base64'),video=fs.readFileSync(${JSON.stringify(videoPath)});
shell.openExternal=async url=>{f.opened.push(url)};
const flova=require(path.join(base,'catalog/flovaCli.js'));
flova.flovaInstallation=()=>f.installed?{version:'0.0.15',binary:'isolated-fixture'}:null;
flova.installFlova=async()=>{f.installed=true};flova.flovaCredentialScope=()=> 'flova-fixture-scope';
flova.runFlova=async(args,options={})=>{
 f.calls.push(args);const at=flag=>args[args.indexOf(flag)+1];
 if(args[0]==='auth'){if(args[1]==='login'){if(f.failLogin)throw new Error('Fixture sign-in failed');f.logged=true}if(args[1]==='logout')f.logged=false;return {token_stored:f.logged,auth_mode:'normal',api_base:'https://service.flova.ai/api/agent/v3'}};
 if(args[0]==='account'){if(f.holdAccount)await new Promise(resolve=>{f.releaseAccount=resolve});return {user_id:'fixture-user'}};
 if(args[0]==='project'){
  if(f.failProjectReads&&['list','info'].includes(args[1]))throw new Error('net/http: TLS handshake timeout');
  if(args[1]==='create'){const row={project_id:'remote-created',name:at('--name')};f.projects.push(row);return row};
  return args[1]==='list'?{projects:[{project_id:'remote-a',name:'Flova 项目 A',project_url:'https://www.flova.ai/project/?id=remote-a'},{project_id:'remote-b',name:'Flova 项目 B',project_url:'https://www.flova.ai/project/?id=remote-b'},...f.projects]}:{project_id:args[2]};
 }
 if(args[0]==='model'){if(f.holdModels)await new Promise(resolve=>f.modelWaiters.push(resolve));return args[1]==='list'?{models:[{model_key:at('--media-type')+'-fixture',name:at('--media-type')+' fixture'}]}:{available:true,key:args[2]}};
 if(args[0]==='conversation')return {conversation_id:'conversation-'+f.calls.length};
 if(args[0]==='run'&&args.includes('--content')){options.onStderr?.('stream_chat_id=stream-fixture\\n');return {project_id:args[1],conversation_id:at('--conversation-id'),stream_chat_id:'stream-fixture',terminal:true,status:'completed',pending_actions:[],assistant_messages:[{artifacts:[{resource_id:'result',media_type:'image',status:'success',resource_url:'https://fixture.invalid/result.png'}]}]}};
 throw new Error('Unexpected Flova fixture command '+JSON.stringify(args));
};
const wire=data=>({bytes:Buffer.from(JSON.stringify({code:200,data})),contentType:'application/json'});
require(path.join(base,'hardenedFetch.js')).hardenedFetch=async(url,options={})=>{
 f.requests.push({url,method:options.method||'GET',body:options.body});
 if(url==='https://seko.sensetime.com/seko-api/openapi/v1/plan-tasks')return wire({taskId:'plan-1',taskStatus:'RUNNING'});
 if(url.endsWith('/plan-tasks/plan-1/status'))return wire({taskId:'plan-1',taskStatus:'OK',result:{docId:'doc-1',docAvailable:true,steps:[{step:'故事梗概',stepOutput:'隔离测试的完整策划内容。'},{step:'分镜剧本',stepOutput:'镜头一：竹林远景。镜头二：人物近景。'}],billCtx:{estimatedStoryPoints:42}}});
 if(url==='https://seko.sensetime.com/seko-api/openapi/v1/story-tasks'){f.storyCount++;return wire({taskId:'story-1',taskStatus:'RUNNING'})};
 if(url.endsWith('/story-tasks/story-1/status'))return wire({taskId:'story-1',taskStatus:'OK',result:{storyWorksUrl:'https://fixture.invalid/result.mp4'}});
 if(url.startsWith('https://api-tools.skywork.ai/theme-gateway/api/sse/image/'))return {bytes:Buffer.from('event: progress\\ndata: {"percentage":20}\\n\\nevent: success\\ndata: {"file_url":"https://fixture.invalid/result.png"}\\n\\n'),contentType:'text/event-stream'};
 if(url.startsWith('https://fixture.invalid/'))return {bytes:url.endsWith('.mp4')?video:png,contentType:url.endsWith('.mp4')?'video/mp4':'image/png'};
 throw new Error('Blocked network outside local fixtures: '+url);
};
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 if(channel==='oxlyc:dreamina:status'||/^oxlyc:(qoder|workbuddy|codex|antigravity|doubao)-agent:status$/.test(channel))return {installed:false,loggedIn:false,enabled:false,running:false,models:[]};
 if(channel==='oxlyc:oiioii:status'||channel==='oxlyc:libtv:status'||channel==='oxlyc:media-cli:status')return {installed:false,loggedIn:false,account:'',version:'',needsUpdate:false};
 if(channel==='oxlyc:libtv-mcp:status')return {authorized:false,enabled:false,connected:false,pending:false,toolCount:0,message:''};
 if(channel==='oxlyc:creative:sync')f.syncRequests++;
 if(channel==='oxlyc:creative:jobs'&&f.holdJobs)await new Promise(resolve=>f.jobWaiters.push(resolve));
 try{return await listener(...args)}catch(error){f.ipcErrors.push({channel,message:String(error)});throw error};
});
require(path.join(base,'main.js'));
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData,
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
for (const key of ['VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_MEDIA_CLI_NO_GENERATION', 'OXLYC_CREATIVE_MEDIA_NO_GENERATION']) delete env[key]
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
app.process().stderr.on('data', chunk => fs.appendFileSync(path.join(output, 'electron-stderr.log'), chunk))
try {
  const page = await app.firstWindow(); page.setDefaultTimeout(25000)
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  const project = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: '创作服务隔离验收', version: 2, payload: { generationCanvas: { nodes: [{ id: 'ui-image', kind: 'image', categoryId: 'shots', title: '创作服务图片验收', position: { x: 180, y: 160 }, size: { width: 400, height: 240 }, prompt: 'Isolated fixture', references: [], history: [], status: 'idle', meta: {} }], edges: [], groups: [], selectedNodeIds: [] } } }))
  const projectId = project.id
  await page.evaluate(id => { localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark'); for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen'); location.hash='/studio?projectId='+encodeURIComponent(id) }, projectId); await page.reload()
  const openSettings = async name => { await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('tab', { name: '模型与服务', exact: true }).click(); await page.getByRole('tab', { name, exact: true }).click() }
  await openSettings('Flova')
  await app.evaluate(() => { global.__creativeFixture.failLogin = true })
  await page.getByRole('button', { name: '安装并登录', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'Fixture sign-in failed' }).waitFor()
  assert.equal(await page.getByText('正在准备官方组件，请在浏览器中完成授权。', { exact: true }).count(), 0)
  await app.evaluate(() => { const f = global.__creativeFixture; f.failLogin = false; f.holdAccount = true; f.holdModels = true; f.holdJobs = true })
  await page.getByRole('button', { name: /安装并登录|浏览器登录/ }).click()
  await app.evaluate(async () => {
    const start = Date.now()
    while (!global.__creativeFixture.releaseAccount) {
      if (Date.now() - start > 5000) throw new Error('Login did not reach account verification')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  })
  // Account credentials are already present, but login verification still owns the setting operation.
  await page.getByRole('tab', { name: '天工 · Skywork', exact: true }).click()
  await page.getByRole('tab', { name: 'Flova', exact: true }).click()
  await page.evaluate(() => { for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('focus')) })
  await page.waitForTimeout(150)
  assert.equal(await page.locator('[data-settings-section="flova"] .libtv-current-actions button').isDisabled(), true)
  assert.equal(await app.evaluate(() => global.__creativeFixture.syncRequests), 0, 'Tab/focus changes must wait for the in-flight login')
  await app.evaluate(() => { const f = global.__creativeFixture; f.holdAccount = false; f.releaseAccount() })
  await page.locator('#flova-project option[value="remote-a"]').waitFor({ state: 'attached' })
  const readsBeforeSelection = await app.evaluate(() => { const f = global.__creativeFixture; f.failProjectReads = true; return f.calls.filter(args => args[0] === 'project' && ['list', 'info'].includes(args[1])).length })
  await page.locator('#flova-project').selectOption('remote-a')
  await page.getByRole('heading', { name: 'Flova 项目 A', exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.__creativeFixture.calls.filter(args => args[0] === 'project' && ['list', 'info'].includes(args[1])).length), readsBeforeSelection, 'Selecting a listed project must not refetch before or after binding')
  assert.equal(await app.evaluate(() => global.__creativeFixture.ipcErrors.some(e => e.message.includes('该服务正在处理设置操作'))), false)
  await page.getByRole('button', { name: '打开官方项目', exact: true }).click()
  assert.match((await app.evaluate(() => global.__creativeFixture.opened))[0], /id=remote-a/)
  assert.equal(await page.locator('[data-settings-section="flova"]').getByRole('alert').count(), 0)
  await app.evaluate(() => { global.__creativeFixture.failProjectReads = false })
  await page.getByText('正在同步模型，项目可先选择。', { exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.__creativeFixture.modelWaiters.length), 1, 'Canvas selection must finish while discovery is held')
  assert.ok(await app.evaluate(() => global.__creativeFixture.jobWaiters.length > 0), 'Job queries must not block project browsing')
  await page.getByRole('button', { name: '新建项目画布', exact: true }).click()
  await page.locator('#flova-create-name').fill('Flova 新建画布')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await app.evaluate(() => global.__creativeFixture.calls)).some(args => args[1] === 'create'), false)
  await page.getByRole('button', { name: '新建项目画布', exact: true }).click()
  await page.locator('#flova-create-name').fill('Flova 新建画布')
  await page.screenshot({ path: path.join(output, 'flova-create-form.png') })
  await page.getByRole('button', { name: '创建并使用', exact: true }).click()
  await page.getByRole('heading', { name: 'Flova 新建画布', exact: true }).waitFor()
  await page.getByRole('button', { name: '打开官方项目', exact: true }).click()
  assert.equal((await app.evaluate(() => global.__creativeFixture.opened)).at(-1), 'https://www.flova.ai/project/?id=remote-created')
  assert.equal((await app.evaluate(() => global.__creativeFixture.calls)).filter(args => args[0] === 'project' && args[1] === 'create').length, 1)
  assert.equal(await app.evaluate(() => global.__creativeFixture.syncRequests), 1, 'Selecting and creating projects must not request another scan')
  await app.evaluate(() => { const f = global.__creativeFixture; f.holdModels = false; f.holdJobs = false; f.modelWaiters.splice(0).forEach(release => release()); f.jobWaiters.splice(0).forEach(release => release()) })
  await page.getByText('已同步 2 项；0 项暂未适配。', { exact: true }).waitFor()
  // Remount the settings and advance the renderer clock beyond the old five-minute rescan window.
  await page.reload(); await openSettings('Flova')
  await page.evaluate(() => { window.__fixtureNow = Date.now; Date.now = () => window.__fixtureNow() + 600_000; window.dispatchEvent(new Event('focus')) })
  await page.locator('#flova-project').selectOption('remote-a')
  await page.getByRole('button', { name: '打开官方项目', exact: true }).click()
  assert.equal(await app.evaluate(() => global.__creativeFixture.syncRequests), 1, 'Reopening and focus must reuse the persisted catalog')
  await page.evaluate(() => { Date.now = window.__fixtureNow; delete window.__fixtureNow })
  await page.getByRole('button', { name: '刷新目录', exact: true }).click()
  await page.getByText('已同步 2 项；0 项暂未适配。', { exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.__creativeFixture.syncRequests), 2, 'Only the explicit sync button starts a subsequent scan')
  await page.screenshot({ path: path.join(output, 'flova-settings.png') })
  for (const [p, name] of [['seko', 'Seko'], ['skywork', '天工 · Skywork']]) {
    await page.getByRole('tab', { name, exact: true }).click()
    await page.locator('#'+p+'-key').fill('isolated-fixture-key')
    await page.getByRole('button', { name: '保存密钥并同步功能', exact: true }).click()
    await page.locator(`[data-settings-section="${p}"]`).getByText('已配置 · 权限待调用验证', { exact: true }).waitFor()
    assert.equal(await page.locator('#'+p+'-key').inputValue(), '')
    await page.screenshot({ path: path.join(output, p+'-settings.png') })
  }
  const before = await app.evaluate(() => ({ calls: global.__creativeFixture.calls, requests: global.__creativeFixture.requests }))
  assert.equal(before.calls.some(args => args[0] === 'run' || args[0] === 'conversation'), false)
  assert.equal(before.requests.some(request => request.method === 'POST'), false)
  const start = await page.evaluate(async projectId => {
    const api=window.oxlycDesktop,nodeId='seko-fixture';const {grantId}=await api.tasks.grantSpend({nodeIds:[nodeId]})
    return api.tasks.run({vendor:'seko',request:{kind:'text_to_video',prompt:'Seko workflow fixture',extras:{projectId,nodeId,modelKey:'seko:story-workflow',grantId}}})
  }, projectId)
  assert.ok(start.id, JSON.stringify(start))
  await page.getByRole('tab', { name: 'Seko', exact: true }).click()
  await page.getByText('隔离测试的完整策划内容。', { exact: true }).waitFor()
  await page.getByText('预计成片积分：42', { exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.__creativeFixture.storyCount), 0)
  await page.getByText('预计成片积分：42', { exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, 'seko-plan-review.png') })
  await page.getByRole('button', { name: '确认策划并生成视频（使用积分）', exact: true }).click()
  await page.getByRole('button', { name: '确认策划并生成视频（使用积分）', exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await app.evaluate(() => global.__creativeFixture.storyCount), 1)
  const sekoJobId = await page.evaluate(async id => (await window.oxlycDesktop.creativeMedia.jobs('seko', id))[0].id, projectId)
  await app.evaluate((_, { taskId, jobId }) => { global.__creativeFixture.dropTask(taskId); global.__creativeFixture.expire('seko', jobId) }, { taskId: start.id, jobId: sekoJobId })
  const other = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'Other isolated project' }))
  await page.evaluate(id => { location.hash='/studio?projectId='+encodeURIComponent(id) }, other.id); await page.reload()
  const result = await page.evaluate(async ({ taskId, projectId }) => window.oxlycDesktop.tasks.result({ taskId, projectId, vendor: 'seko', modelKey: 'seko:story-workflow', taskKind: 'text_to_video' }), { taskId: start.id, projectId })
  assert.equal(result.result.status, 'succeeded', JSON.stringify(result)); assert.match(result.result.assets[0].url, /^oxlyc-local:/)
  await page.evaluate(id => { location.hash='/studio?projectId='+encodeURIComponent(id) }, projectId); await page.reload()
  const node = page.locator('[data-node-id="ui-image"]')
  for (const [p, pattern, key] of [['skywork', /天工.*图片生成/, 'skywork:image'], ['flova', /Flova.*image fixture/, 'flova:image:image-fixture']]) {
    await node.click()
    const option = page.getByRole('option', { name: pattern })
    for (let attempt=0; attempt<2; attempt++) { await node.locator('.node-inline-composer__model').click(); if(await option.waitFor({ state:'visible', timeout:3000 }).then(()=>true,()=>false))break; await page.keyboard.press('Escape') }
    await option.click()
    await page.waitForFunction(async ({id,key}) => (await window.oxlycDesktop.projects.read(id)).payload.generationCanvas.nodes.find(n=>n.id==='ui-image')?.meta?.modelKey===key, {id:projectId,key})
    const previous = await page.evaluate(async id => (await window.oxlycDesktop.projects.read(id)).payload.generationCanvas.nodes.find(n=>n.id==='ui-image')?.result?.url, projectId)
    await node.locator('[data-inline-generate]').click()
    await page.waitForFunction(async ({id,previous}) => {const n=(await window.oxlycDesktop.projects.read(id)).payload.generationCanvas.nodes.find(n=>n.id==='ui-image');return n.status==='success'&&n.result?.url?.startsWith('oxlyc-local:')&&n.result.url!==previous}, {id:projectId,previous}, {timeout:60000})
    await page.screenshot({ path: path.join(output,p+'-canvas-result.png') })
  }
  await openSettings('Flova')
  const disconnect = page.locator('[data-settings-section="flova"]').getByRole('button',{name:'断开连接',exact:true})
  await disconnect.click(); await page.getByRole('button',{name:'浏览器登录',exact:true}).waitFor()
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,remote:'simulated',paidGeneration:false,projectId,before,result,errors},null,2))
  console.log('PASS: three provider settings, official icons, no generation on sync, Seko explicit plan confirmation, persisted task recovery across projects, real canvas Skywork/Flova result imports. Provider calls simulated; paid generations: 0.')
} catch(error) {
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:false,error:String(error),remote:'simulated',paidGeneration:false},null,2))
  const page=app.windows()[0];await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{})
  fs.writeFileSync(path.join(output,'failure.txt'),(await page?.locator('body').innerText().catch(()=>'')||'')+'\n'+String(error));throw error
} finally { await app.close() }
