// Production UI/preload/IPC/catalog/task runtime; CLI and artifact network boundaries are fixtures.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-media-cli-desktop-')), home = path.join(temp, 'home'), userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/media-cli-integration/desktop')
for (const dir of [home, userData, output]) fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: false, state: 'running', remote: 'simulated', paidGeneration: false }))
const videoPath = path.join(temp, 'fixture.mp4')
assert.equal(spawnSync(require('@ffmpeg-installer/ffmpeg').path, ['-f', 'lavfi', '-i', 'color=c=purple:s=64x64:d=0.2', '-pix_fmt', 'yuv420p', '-y', videoPath], { windowsHide: true }).status, 0)
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow,shell}=require('electron'); const fs=require('node:fs'); const path=require('node:path');
require('node:os').homedir=()=>${JSON.stringify(home)};
app.setAppPath(${JSON.stringify(root)}); BrowserWindow.prototype.show=function(){};
app.commandLine.appendSwitch('disable-background-timer-throttling'); app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.on('browser-window-created',(_event,win)=>win.hide());
const f=global.__mediaFixture={installed:{},logged:{},calls:[],opened:[],nodes:[],edges:[],jobs:{},space:'0',failSelect:false,failLogin:false,holdModels:false,modelWaiters:[],syncRequests:{},canvases:[]};
f.catalog=()=>require(${JSON.stringify(path.join(root, 'dist-electron/catalog/catalogStore.js'))}).readCatalog();
f.dropTask=id=>require(${JSON.stringify(path.join(root, 'dist-electron/runtime.js'))}).taskCache.delete(id);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lN8AAAAASUVORK5CYII=','base64');
const video=fs.readFileSync(${JSON.stringify(videoPath)});
const imageModel={name:'XYQ image fixture',ratio:{options:[0,3],option_labels:{0:'自适应',3:'9:16'}},resolution:{options:['2K','4K']}};
const videoModel={key:'xyq-video-fixture',name:'XYQ video fixture',duration:{min:4,max:10,step:1},ratio:{options:['16:9']},creation_modes:[{key:'text_to_video'}]};
const ndModel=scenario=>({name:scenario==='text2video'?'nadou-video-fixture':'nadou-image-fixture',defaults:{ratio:'16:9',count:1},enums:{ratio:['1:1','16:9']},ranges:{count:{min:1,max:4}},limits:{max_images:3}});
shell.openExternal=async url=>{f.opened.push(url)};
const cli=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/mediaCliProcess.js'))});
cli.mediaCliInstallation=p=>f.installed[p]?{version:cli.MEDIA_CLI_VERSIONS[p],binary:'isolated-fixture'}:null;
require(${JSON.stringify(path.join(root, 'dist-electron/catalog/mediaCliInstaller.js'))}).installMediaCli=async p=>{f.installed[p]=true};
cli.runMediaCli=async(p,args,options={})=>{
 f.calls.push({p,args,input:options.stdin});const at=flag=>args[args.indexOf(flag)+1];
 if(args.join(' ')==='status')return {logged_in:!!f.logged[p],credential_scope:'fixture-account'};
 if(args[0]==='login'||args[0]==='logout'){f.logged[p]=args[0]==='login';return {logged_in:f.logged[p]}};
 if(args[0]==='auth'){if(args[1]==='login'&&f.failLogin)throw new Error('模拟登录失败');if(args[1]!=='status')f.logged[p]=args[1]==='login';return {state:f.logged[p]?'authenticated':'missing'}};
 if(args[0]==='config')return {profile:{environment:'prod',nadouai_base_url:'https://nadouproapi.iqiyi.com',credential_ref:'fixture-ref'}};
 if(args[0]==='space'){
   if(p==='xiaoyunque')return {spaces:[{team_id:'0',name:'个人空间',current:true},{team_id:'42',name:'团队空间'}],current:{team_id:'0'}};
   if(args[1]==='use')f.space=args[2];
   return {spaces:[{id:'0',name:'个人空间',is_current:f.space==='0'},{id:'42',name:'团队空间',is_current:f.space==='42'}],current_id:f.space,current:{id:f.space}};
 }
 if(args[0]==='model'){
   if(p==='nadou'&&f.holdModels)await new Promise(resolve=>f.modelWaiters.push(resolve));
   if(p==='xiaoyunque')return args[1]==='list'?{models:[at('--type')==='image'?imageModel:videoModel]}:{model:at('--type')==='image'?imageModel:videoModel};
   const scenario=at('--scenario');return args[1]==='list'?{models:['text2img','image_ref','text2video'].includes(scenario)?[{...ndModel(scenario),label:'Nadou '+(scenario==='text2video'?'video':'image')+' fixture'}]:[]}:{schema:ndModel(scenario)};
 }
 if(args.includes('get_snapshot')){if(f.failSelect)throw new Error('模拟读取失败');return {ok:true,data:{nodes:[]}}};
 if(p==='xiaoyunque'&&args[0]==='canvas'&&args[1]==='create')return {state:'ready',project_id:'9007199254740993124',canvas_asset_id:'9007199254740993998',web_url:'https://xyq.jianying.com/novel/detail/canvas?projectId=9007199254740993124&overviewPippitAssetId=overview-new'};
 if(args[0]==='generate-image'||args[0]==='generate-video'){const id='run-'+Object.keys(f.jobs).length;f.jobs[id]=args[0]==='generate-image'?'image':'video';return {thread_id:'thread-'+id,run_id:id}};
 if(args[0]==='query-result'){const kind=f.jobs[at('--run-id')],file=path.join(at('--download-dir'),'0.'+(kind==='image'?'png':'mp4'));fs.writeFileSync(file,kind==='image'?png:video);return {completed:true,[kind==='image'?'images':'videos']:[{download_url:'https://fixture.invalid/result',output_path:file}]}};
 if(args[0]==='upload-file')return {asset_id:'xyq-asset'};
 if(args.includes('create_biz_node'))return {ok:true};
 if(p==='nadou'&&args[0]==='canvas'){
   const canvas=at('--canvas-id');
   if(args[1]==='create'){const row={workflow_id:'nd-'+at('--group-id')+'-created',name:args[2],target_verification:'MATCHED',canvasEntryUrl:'https://nadoupro.iqiyi.com/canvaspro/edit/nd-'+at('--group-id')+'-created'};f.canvases.push(row);return row};
   if(args[1]==='list'){if(f.failSelect)throw new Error('模拟读取失败');return {canvases:[{workflow_id:'nd-'+at('--group-id')+'-a',name:'纳逗画布 A'},{workflow_id:'nd-'+at('--group-id')+'-b',name:'纳逗画布 B'},...f.canvases]}};
   if(args[1]==='info')return {workflow_id:canvas,group_id:canvas.split('-')[1]};
   if(args[1]==='get')return {nodes:f.nodes,edges:f.edges};
   if(args[1]==='node'&&args[2]==='create'){const id='node-'+f.nodes.length;f.nodes.push({id,type:options.stdin.type,data:options.stdin.data});return {created_node_ids:[id]}};
   if(args[1]==='node'&&args[2]==='list')return {nodes:f.nodes.filter(n=>n.type===at('--type'))};
   if(args[1]==='edge'){f.edges.push(options.stdin);return {}};
   if(args[1]==='function'){
     if(args[2]==='estimate')return {estimate_sha256:'a'.repeat(64)};
     if(args[2]==='wait')return {};
     if(args[2]==='run'){const op=options.stdin.operations[0],node=f.nodes.find(n=>n.id===op.node_id);let receipt={};
       if(op.function_id.endsWith('PARAM'))Object.assign(node.data,{modelName:op.input.model_name,prompt:op.input.prompt,modelParams:op.input.model_params});
       else if(op.function_id.endsWith('UPLOAD'))node.data.url='https://fixture.invalid/reference.png';
       else if(op.function_id.endsWith('SUBMIT')){const task='task-'+node.id;Object.assign(node.data,{aiTaskId:task,taskStatus:'SUCCESS',url:'https://fixture.invalid/'+node.id+'.'+(node.type==='image'?'png':'mp4')});receipt={task_id:task}};
       fs.writeFileSync(at('--receipt-file'),JSON.stringify(receipt));return receipt;
     }
   }
 }
 if(args[0]==='points')return {points:100};
 throw new Error('Unexpected fixture CLI request '+p+' '+JSON.stringify(args));
};
const network=require(${JSON.stringify(path.join(root, 'dist-electron/hardenedFetch.js'))});
network.hardenedFetch=async(url)=>{if(url.startsWith('https://fixture.invalid/'))return {bytes:url.endsWith('.mp4')?video:png,contentType:url.endsWith('.mp4')?'video/mp4':'image/png'};throw new Error('Blocked network outside local fixtures: '+url)};
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 if(channel==='oxlyc:dreamina:status'||/^oxlyc:(qoder|workbuddy|codex|antigravity|doubao)-agent:status$/.test(channel))return {installed:false,loggedIn:false,enabled:false,running:false,models:[]};
 if(channel==='oxlyc:oiioii:status'||channel==='oxlyc:libtv:status')return {installed:false,loggedIn:false,account:'',version:'',needsUpdate:false};
 if(channel==='oxlyc:libtv-mcp:status')return {authorized:false,enabled:false,connected:false,pending:false,toolCount:0,message:''};
 if(channel==='oxlyc:media-cli:sync'){const p=args[1];f.syncRequests[p]=(f.syncRequests[p]||0)+1};
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData,
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
for (const key of ['VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'XYQ_ACCESS_KEY', 'OXLYC_MEDIA_CLI_NO_GENERATION']) delete env[key]
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
app.process().stderr.on('data', chunk => fs.appendFileSync(path.join(output, 'electron-stderr.log'), chunk))
try {
  const page = await app.firstWindow(); page.setDefaultTimeout(20000)
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  const project = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: '媒体 CLI 隔离验收', version: 2, payload: { generationCanvas: {
    nodes: [{ id: 'ui-image', kind: 'image', categoryId: 'shots', title: '媒体图片验收', position: { x: 180, y: 160 }, size: { width: 400, height: 240 }, prompt: 'Isolated local fixture', references: [], history: [], status: 'idle', meta: {} }], edges: [], groups: [], selectedNodeIds: [] } } }))
  const projectId = project.id
  await page.evaluate(id => { localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark'); for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen'); location.hash='/studio?projectId='+encodeURIComponent(id) }, projectId)
  await page.reload()
  const openSettings = async name => { await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('tab', { name: '模型与服务', exact: true }).click(); await page.getByRole('tab', { name, exact: true }).click() }
  await openSettings('小云雀')
  await page.getByRole('button', { name: '安装并登录', exact: true }).click()
  await page.getByText('已同步 2 个可用模型；0 个模型或模式暂未兼容。', { exact: true }).waitFor()
  await page.locator('#xiaoyunque-space').selectOption('42')
  await page.getByLabel('官方画布链接或 ID', { exact: true }).fill('https://xyq.jianying.com/novel/detail/canvas?projectId=9007199254740993123&canvasId=9007199254740993999')
  await page.getByLabel('画布备注名称（可选）', { exact: true }).fill('小云雀团队画布')
  await page.getByRole('button', { name: '验证并绑定', exact: true }).click()
  await page.getByRole('heading', { name: '小云雀团队画布', exact: true }).waitFor()
  await page.getByRole('button', { name: '打开当前画布网页', exact: true }).click()
  assert.equal((await app.evaluate(() => global.__mediaFixture.opened)).length, 1)
  await page.getByRole('button', { name: '新建画布', exact: true }).click()
  await page.locator('#xiaoyunque-create-name').fill('小云雀新建画布')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await app.evaluate(() => global.__mediaFixture.calls)).some(({ args }) => args[1] === 'create'), false)
  await page.getByRole('button', { name: '新建画布', exact: true }).click()
  await page.locator('#xiaoyunque-create-name').fill('小云雀新建画布')
  await page.screenshot({ path: path.join(output, 'xiaoyunque-create-form.png') })
  await page.getByRole('button', { name: '创建并使用', exact: true }).click()
  await page.getByRole('heading', { name: '小云雀新建画布', exact: true }).waitFor()
  await page.getByRole('button', { name: '打开当前画布网页', exact: true }).click()
  assert.equal((await app.evaluate(() => global.__mediaFixture.opened)).at(-1), 'https://xyq.jianying.com/novel/detail/canvas?projectId=9007199254740993124&overviewPippitAssetId=overview-new')
  await page.screenshot({ path: path.join(output, 'xiaoyunque-settings.png') })
  await page.getByRole('tab', { name: '纳逗 Pro', exact: true }).click()
  await app.evaluate(() => { global.__mediaFixture.failLogin = true })
  await page.getByRole('button', { name: '安装并登录', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: '模拟登录失败' }).waitFor()
  assert.equal(await page.getByText('正在准备官方组件，请在浏览器中完成授权。', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '安装并登录', exact: true }).isEnabled(), true)
  await page.screenshot({ path: path.join(output, 'nadou-login-failure.png') })
  await app.evaluate(() => { global.__mediaFixture.failLogin = false; global.__mediaFixture.holdModels = true })
  await page.getByRole('button', { name: '安装并登录', exact: true }).click()
  await page.locator('#nadou-space').selectOption('42')
  await page.locator('#nadou-canvas').selectOption('nd-42-a')
  await page.getByRole('heading', { name: '纳逗画布 A', exact: true }).waitFor()
  await page.getByRole('button', { name: '打开当前画布网页', exact: true }).click()
  assert.equal((await app.evaluate(() => global.__mediaFixture.opened)).at(-1), 'https://nadoupro.iqiyi.com/canvaspro/edit/nd-42-a')
  assert.equal(await app.evaluate(() => global.__mediaFixture.space), '42')
  await page.getByText('正在同步模型，画布可先选择。', { exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.__mediaFixture.modelWaiters.length), 1, 'Space and canvas controls must work while discovery is held')
  await app.evaluate(() => { global.__mediaFixture.failSelect = true })
  await page.locator('#nadou-canvas').selectOption('nd-42-b')
  await page.getByRole('alert').filter({ hasText: '模拟读取失败' }).waitFor()
  assert.equal(await page.locator('#nadou-canvas').inputValue(), 'nd-42-a')
  await app.evaluate(() => { global.__mediaFixture.failSelect = false })
  await page.getByRole('button', { name: '新建画布', exact: true }).click()
  await page.locator('#nadou-create-name').fill('纳逗新建画布')
  await page.screenshot({ path: path.join(output, 'nadou-create-form.png') })
  await page.getByRole('button', { name: '创建并使用', exact: true }).click()
  await page.getByRole('heading', { name: '纳逗新建画布', exact: true }).waitFor()
  await page.getByRole('button', { name: '打开当前画布网页', exact: true }).click()
  assert.equal((await app.evaluate(() => global.__mediaFixture.opened)).at(-1), 'https://nadoupro.iqiyi.com/canvaspro/edit/nd-42-created')
  assert.deepEqual(await app.evaluate(() => global.__mediaFixture.syncRequests), { xiaoyunque: 1, nadou: 1 }, 'Canvas operations must not rescan either provider')
  await app.evaluate(() => { const f = global.__mediaFixture; f.holdModels = false; f.modelWaiters.splice(0).forEach(release => release()) })
  await page.getByText('已同步 3 个可用模型；0 个模型或模式暂未兼容。', { exact: true }).waitFor()
  await page.reload(); await openSettings('纳逗 Pro')
  await page.evaluate(() => { window.__fixtureNow = Date.now; Date.now = () => window.__fixtureNow() + 600_000; window.dispatchEvent(new Event('focus')) })
  await page.locator('#nadou-canvas').selectOption('nd-42-a')
  await page.getByRole('button', { name: '打开当前画布网页', exact: true }).click()
  assert.deepEqual(await app.evaluate(() => global.__mediaFixture.syncRequests), { xiaoyunque: 1, nadou: 1 }, 'Reopening and focus must not rescan')
  await page.evaluate(() => { Date.now = window.__fixtureNow; delete window.__fixtureNow })
  await page.getByRole('button', { name: '同步模型', exact: true }).click()
  await page.getByText('已同步 3 个可用模型；0 个模型或模式暂未兼容。', { exact: true }).waitFor()
  assert.deepEqual(await app.evaluate(() => global.__mediaFixture.syncRequests), { xiaoyunque: 1, nadou: 2 }, 'The explicit sync button must scan again')
  const beforeGeneration = await app.evaluate(() => global.__mediaFixture.calls)
  assert.equal(beforeGeneration.some(({ args }) => args[0].startsWith('generate') || args.includes('--submit')), false)
  assert.equal(beforeGeneration.filter(({ args }) => args[0] === 'canvas' && args[1] === 'create').length, 2)
  await page.screenshot({ path: path.join(output, 'nadou-settings.png') })
  const taskResults = []
  for (const [p, key] of [['xiaoyunque', 'xiaoyunque:video:xyq-video-fixture'], ['nadou', 'nadou:nadou-video-fixture#text2video']]) {
    const start = await page.evaluate(async ({ projectId, p, key }) => {
      const api = window.oxlycDesktop, nodeId = 'fixture-'+p
      const { grantId } = await api.tasks.grantSpend({ nodeIds: [nodeId] })
      return api.tasks.run({ vendor: p, request: { kind: 'text_to_video', prompt: 'Isolated fixture', extras: { projectId, nodeId, modelKey: key, grantId } } })
    }, { projectId, p, key })
    assert.equal(start.status, 'queued', JSON.stringify(start))
    if (p === 'nadou') { await page.locator('#nadou-canvas').selectOption('nd-42-b'); await page.getByRole('heading', { name: '纳逗画布 B', exact: true }).waitFor() }
    await app.evaluate((_, id) => global.__mediaFixture.dropTask(id), start.id)
    const other = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'Other isolated project' }))
    await page.evaluate(id => { location.hash='/studio?projectId='+encodeURIComponent(id) }, other.id); await page.reload()
    const { result: done } = await page.evaluate(async args => window.oxlycDesktop.tasks.result(args), { taskId: start.id, vendor: p, modelKey: key, taskKind: 'text_to_video', projectId })
    assert.equal(done.status, 'succeeded', JSON.stringify(done)); assert.equal(done.assets[0].type, 'video'); assert.match(done.assets[0].url, /^oxlyc-local:/)
    taskResults.push(done)
    await page.evaluate(id => { location.hash='/studio?projectId='+encodeURIComponent(id) }, projectId); await page.reload(); await openSettings('纳逗 Pro')
  }
  await page.getByRole('heading', { name: '纳逗画布 B', exact: true }).waitFor()
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('dialog', { name: '设置', exact: true }).waitFor({ state: 'hidden' })
  const node = page.locator('[data-node-id="ui-image"]')
  for (const [name, pattern, key] of [['小云雀', /小云雀.*XYQ image fixture/, 'xiaoyunque:image:XYQ image fixture'], ['纳逗 Pro', /纳逗 Pro.*Nadou image fixture.*文字生图/, 'nadou:nadou-image-fixture#text2img']]) {
    await node.click()
    const option = page.getByRole('option', { name: pattern })
    // The first compact-composer click can coincide with its animated mount.
    // Retry opening the menu only; never retry the generate action.
    for (let attempt = 0; attempt < 2; attempt++) {
      await node.locator('.node-inline-composer__model').click()
      if (await option.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) break
      await page.keyboard.press('Escape')
    }
    await option.click()
    if (name === '小云雀') { await node.getByRole('button', { name: '生成参数', exact: true }).click(); await page.getByRole('button', { name: '4K', exact: true }).click(); await page.screenshot({ path: path.join(output, 'canvas-parameters.png') }); await page.keyboard.press('Escape') }
    await page.waitForFunction(async ({ id, key }) => { const record = await window.oxlycDesktop.projects.read(id); return record.payload.generationCanvas.nodes.find(n => n.id === 'ui-image')?.meta?.modelKey === key }, { id: projectId, key })
    const previous = await page.evaluate(async id => (await window.oxlycDesktop.projects.read(id)).payload.generationCanvas.nodes.find(n => n.id === 'ui-image')?.result?.url, projectId)
    await node.locator('[data-inline-generate]').click()
    await page.waitForFunction(async ({ id, previous }) => { const record = await window.oxlycDesktop.projects.read(id); const n = record.payload.generationCanvas.nodes.find(n => n.id === 'ui-image'); return n?.status === 'success' && n?.result?.url?.startsWith('oxlyc-local:') && n.result.url !== previous }, { id: projectId, previous }, { timeout: 60000 })
    await node.getByText('正在生成', { exact: true }).waitFor({ state: 'hidden' })
    await page.screenshot({ path: path.join(output, name === '小云雀' ? 'xiaoyunque-canvas-result.png' : 'nadou-canvas-result.png') })
  }
  await openSettings('纳逗 Pro'); await page.getByRole('button', { name: '退出登录', exact: true }).click(); await page.getByRole('button', { name: '浏览器登录', exact: true }).waitFor()
  await page.getByRole('tab', { name: '小云雀', exact: true }).click(); await page.getByRole('button', { name: '退出登录', exact: true }).click(); await page.getByRole('button', { name: '浏览器登录', exact: true }).waitFor()
  const catalog = await app.evaluate(() => global.__mediaFixture.catalog())
  assert.equal(Boolean(catalog.apiKeysByVendor.nadou?.apiKey), false); assert.equal(Boolean(catalog.apiKeysByVendor.xiaoyunque?.apiKey), false)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, projectId, taskResults, beforeGeneration, remote: 'simulated', paidGeneration: false, errors }, null, 2))
  console.log('PASS: both providers in production Electron settings/catalog/canvas/image-video result persistence/recovery/logout; CLI simulated; paid generations: 0')
} catch (error) {
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: false, error: String(error), remote: 'simulated', paidGeneration: false }, null, 2))
  const page = app.windows()[0]; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  fs.writeFileSync(path.join(output, 'failure.txt'), (await page?.locator('body').innerText().catch(() => '') || '') + '\n' + String(error)); throw error
} finally { await app.close() }
