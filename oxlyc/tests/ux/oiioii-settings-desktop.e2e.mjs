// Real production UI/preload/IPC/catalog/tasks/persistence. OiiOii boundary is simulated; no paid/network generation.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-oiioii-desktop-')), home = path.join(temp, 'home'), userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/oiioii-integration/desktop')
for (const dir of [home, userData, output, path.join(temp, 'cli/dist')]) fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(temp, 'cli/package.json'), JSON.stringify({ version: '0.1.11' }))
const videoPath = path.join(temp, 'fixture.mp4')
const rendered = spawnSync(require('@ffmpeg-installer/ffmpeg').path, ['-f', 'lavfi', '-i', 'color=c=purple:s=64x64:d=0.2', '-pix_fmt', 'yuv420p', '-y', videoPath], { windowsHide: true })
assert.equal(rendered.status, 0)
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow,shell}=require('electron'); const fs=require('node:fs'); const path=require('node:path');
require('node:os').homedir=()=>${JSON.stringify(home)};
app.setAppPath(${JSON.stringify(root)}); BrowserWindow.prototype.show=function(){};
app.commandLine.appendSwitch('disable-background-timer-throttling'); app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.on('browser-window-created',(_event,win)=>win.hide());
const f=global.__oiioiiFixture={installed:false,calls:[],opened:[],jobs:{},failSelect:false,rows:[{workspace_id:'remote-a',name:'官方画布 A'},{workspace_id:'remote-b',name:'官方画布 B'}]};
f.catalog=()=>require(${JSON.stringify(path.join(root, 'dist-electron/catalog/catalogStore.js'))}).readCatalog();
f.dropTask=id=>require(${JSON.stringify(path.join(root, 'dist-electron/runtime.js'))}).taskCache.delete(id);
const models=[{id:10,key:'seedream45',name:'Seedream fixture',domain:'image',sizes:['2k','4k'],aspect_ratios:['1:1','16:9'],reference_image_count_max:1,generation_input_contract:{media:{image:true},prompt_only_supported:true}},
{id:20,key:'seedance20',name:'Seedance fixture',domain:'video',sizes:['720p'],aspect_ratios:['16:9'],durations:['4-6'],generation_input_contract:{media:{image:true},prompt_only_supported:true}},
{id:30,key:'suno',name:'Suno fixture',domain:'audio',generation_input_contract:{media:{},prompt_only_supported:true}},
{id:40,key:'member-only',name:'Restricted fixture',domain:'image',members_only:true,generation_input_contract:{media:{},prompt_only_supported:true}}];
shell.openExternal=async url=>{f.opened.push(url)};
const cli=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/oiioiiProcess.js'))});
cli.resolveOiioiiInstallation=()=>f.installed?{nodePath:process.execPath,entryPath:${JSON.stringify(path.join(temp, 'cli/dist/cli.js'))},installRoot:${JSON.stringify(path.join(temp, 'cli'))}}:null;
cli.installOiioii=async()=>{f.installed=true};
cli.runOiioiiCli=async args=>{
 f.calls.push(args); const at=flag=>args[args.indexOf(flag)+1];
 if(args[0]==='auth') {const dir=cli.oiioiiConfigDir();fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify(args[1]==='login'?{apiKey:'oii_sk_isolated_fixture'}:{}));return {authenticated:args[1]==='login'}};
 if(args[0]==='points')return {tier:'free',points:120};
 if(args[0]==='inspect')return {models};
 if(args[0]==='workspaces'){if(f.failSelect)throw new Error('模拟网络错误');return {workspaces:f.rows,has_more:false}};
 if(args[0]==='workspace'&&args[1]==='create'){const item={workspace_id:'remote-created',name:at('--name')};f.rows.push(item);return item};
 if(args[0]==='workspace'&&args[1]==='open')return {url:'https://oiioii.ai/space/'+args[2]};
 if(args.includes('--dry-run'))return {valid:true};
 if(args.includes('--model-id')){const model=models.find(m=>String(m.id)===at('--model-id'));const id='task-'+Object.keys(f.jobs).length;f.jobs[id]={workspaceId:at('--workspace'),mediaType:model.domain,status:'succeeded',resourceUris:['hogi://'+model.domain+'/'+id]};return {local_task_id:id,task_id:id,status:'queued'}};
 if(args.includes('task'))return {task:f.jobs[args.at(-1)]};
 if(args[0]==='record'){const kind=args[2].split('/')[2],file=at('--output');let data,mime;
 if(kind==='image'){data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lN8AAAAASUVORK5CYII=','base64');mime='image/png'}
 else if(kind==='video'){data=fs.readFileSync(${JSON.stringify(videoPath)});mime='video/mp4'}
 else{data=Buffer.alloc(44+1600);data.write('RIFF');data.writeUInt32LE(data.length-8,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(8000,24);data.writeUInt32LE(16000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(1600,40);mime='audio/wav'}
 fs.writeFileSync(file,data);return {path:file,mime_type:mime}};
 throw new Error('Unexpected fixture CLI request '+JSON.stringify(args));
};
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 if(channel==='oxlyc:dreamina:status'||/^oxlyc:(qoder|workbuddy|codex|antigravity|doubao)-agent:status$/.test(channel))return {installed:false,loggedIn:false,enabled:false,running:false,models:[]};
 if(channel==='oxlyc:libtv:status')return {installed:false,loggedIn:false,account:'',version:'',needsUpdate:false};
 if(channel==='oxlyc:libtv-mcp:status')return {authorized:false,enabled:false,connected:false,pending:false,toolCount:0,message:''};
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData,
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'), OIIOII_CONFIG_DIR: path.join(home, '.oiioii') }
for (const key of ['VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OIIOII_API_KEY', 'OIIOII_BASE_URL', 'OIIOII_WORKSPACE_ID']) delete env[key]
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
app.process().stderr.on('data', chunk => fs.appendFileSync(path.join(output, 'electron-stderr.log'), chunk))
app.process().stdout.on('data', chunk => fs.appendFileSync(path.join(output, 'electron-stdout.log'), chunk))
try {
  const page = await app.firstWindow(); page.setDefaultTimeout(20000)
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  const project = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'OiiOii 隔离验收', version: 2, payload: { generationCanvas: {
    nodes: [{ id: 'ui-image', kind: 'image', categoryId: 'shots', title: 'OiiOii 图片验收', position: { x: 180, y: 160 }, size: { width: 400, height: 240 }, prompt: 'Isolated local fixture', references: [], history: [], status: 'idle', meta: {} }], edges: [], groups: [], selectedNodeIds: [] } } }))
  fs.writeFileSync(path.join(output, 'project-shape.json'), JSON.stringify(project, null, 2))
  await page.evaluate(id => { localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark'); for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen'); location.hash='/studio?projectId='+encodeURIComponent(id) }, project.id)
  await page.reload()
  const openSettings = async () => { await page.getByRole('button', { name: '设置', exact: true }).click(); await page.getByRole('tab', { name: '模型与服务', exact: true }).click(); await page.getByRole('tab', { name: 'OiiOii', exact: true }).click() }
  await openSettings()
  await page.getByRole('button', { name: '安装并登录', exact: true }).click()
  await page.getByText('已同步 3 个可用模型；1 个受账号限制，0 个暂未兼容。', { exact: true }).waitFor()
  await page.getByLabel('选择 OiiOii 画布', { exact: true }).selectOption('remote-a')
  await page.getByRole('heading', { name: '官方画布 A', exact: true }).waitFor()
  const stored = JSON.parse(fs.readFileSync(path.join(userData, 'oiioii/canvases.json'), 'utf8'))
  const [scope] = Object.keys(stored), [projectId] = Object.keys(stored[scope])
  assert.equal(stored[scope][projectId].id, 'remote-a')
  await page.getByRole('button', { name: '打开官方画布', exact: true }).click()
  assert.deepEqual(await app.evaluate(() => global.__oiioiiFixture.opened), ['https://oiioii.ai/space/remote-a'])
  // Selection failures must leave both persisted target and visible selection intact.
  await app.evaluate(() => { global.__oiioiiFixture.failSelect = true })
  await page.getByLabel('选择 OiiOii 画布', { exact: true }).selectOption('remote-b')
  await page.getByRole('alert').filter({ hasText: '模拟网络错误' }).waitFor()
  assert.equal(await page.getByLabel('选择 OiiOii 画布', { exact: true }).inputValue(), 'remote-a')
  await app.evaluate(() => { global.__oiioiiFixture.failSelect = false })
  await page.getByRole('button', { name: '新建画布', exact: true }).click()
  await page.getByLabel('OiiOii 画布名称', { exact: true }).fill('隔离验收 · 新画布')
  await page.getByRole('button', { name: '创建并使用', exact: true }).click()
  await page.getByRole('heading', { name: '隔离验收 · 新画布', exact: true }).waitFor()
  const callsBeforeGeneration = await app.evaluate(() => global.__oiioiiFixture.calls)
  assert.equal(callsBeforeGeneration.some(args => args.includes('--model-id')), false)
  await page.screenshot({ path: path.join(output, 'settings-dark.png') })
  // Use the same production preload/task runtime as canvas nodes; all remote commands above are fixtures.
  const taskResults = []
  for (const [modelId, kind, media] of [[10, 'text_to_image', 'image'], [20, 'text_to_video', 'video'], [30, 'text_to_audio', 'audio']]) {
    const start = await page.evaluate(async ({ projectId, modelId, kind }) => {
      const nodeId = 'fixture-' + modelId, api = window.oxlycDesktop
      const { grantId } = await api.tasks.grantSpend({ nodeIds: [nodeId] })
      return api.tasks.run({ vendor: 'oiioii', request: { kind, prompt: 'Isolated local fixture', extras: { projectId, nodeId, modelKey: 'oiioii-' + modelId, grantId } } })
    }, { projectId, modelId, kind })
    assert.equal(start.status, 'queued')
    await page.getByLabel('选择 OiiOii 画布', { exact: true }).selectOption('remote-b')
    if (media === 'video') {
      // Simulate a lost in-memory task cache while a different project is active.
      await app.evaluate(id => global.__oiioiiFixture.dropTask(id), start.id)
      const other = await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'Other isolated project' }))
      await page.evaluate(id => { location.hash = '/studio?projectId='+encodeURIComponent(id) }, other.id); await page.reload()
    }
    const { result: done } = await page.evaluate(async args => window.oxlycDesktop.tasks.result(args), { taskId: start.id, vendor: 'oiioii', modelKey: 'oiioii-'+modelId, taskKind: kind, projectId })
    assert.equal(done.status, 'succeeded', JSON.stringify(done))
    assert.equal(done.assets[0].type, media)
    assert.match(done.assets[0].url, /^oxlyc-local:/)
    taskResults.push(done)
    if (media === 'video') {
      await page.evaluate(id => { location.hash = '/studio?projectId='+encodeURIComponent(id) }, projectId); await page.reload(); await openSettings()
      await page.getByRole('heading', { name: '官方画布 B', exact: true }).waitFor()
    }
  }
  // Reload confirms project binding and login persistence through real IPC.
  await page.reload(); await openSettings()
  await page.getByRole('heading', { name: '官方画布 B', exact: true }).waitFor()
  await page.evaluate(() => localStorage.setItem('oxlyc-color-scheme', 'light')); await page.reload(); await openSettings()
  await page.getByRole('heading', { name: '官方画布 B', exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'settings-light.png') })
  await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭', exact: true }).click()
  const imageNode = page.locator('[data-node-id="ui-image"]')
  await imageNode.click()
  await imageNode.locator('.node-inline-composer__model').click()
  await page.getByRole('option', { name: /OiiOii.*Seedream fixture/ }).click()
  await imageNode.getByRole('button', { name: '生成参数', exact: true }).click()
  await page.getByRole('button', { name: '4k', exact: true }).click()
  await page.screenshot({ path: path.join(output, 'canvas-model-parameters.png') })
  await page.keyboard.press('Escape')
  await page.waitForFunction(async id => {
    const record = await window.oxlycDesktop.projects.read(id)
    const node = record.payload.generationCanvas.nodes.find(node => node.id === 'ui-image')
    return node?.meta?.modelKey === 'oiioii-10' && node.meta.resolution === '4k'
  }, projectId)
  await imageNode.getByRole('button', { name: '生成素材', exact: true }).click()
  await page.waitForFunction(async id => {
    const record = await window.oxlycDesktop.projects.read(id)
    const node = record.payload.generationCanvas.nodes.find(node => node.id === 'ui-image')
    return node?.status === 'success' && node?.result?.url?.startsWith('oxlyc-local:')
  }, projectId, { timeout: 60000 })
  const uiSubmit = await app.evaluate(() => global.__oiioiiFixture.calls.filter(args => args.includes('--model-id') && !args.includes('--dry-run')).at(-1))
  assert.equal(uiSubmit[uiSubmit.indexOf('--resolution')+1], '4k')
  await page.screenshot({ path: path.join(output, 'canvas-local-result.png') })
  await openSettings()
  await page.getByRole('heading', { name: '官方画布 B', exact: true }).waitFor()
  await page.getByRole('button', { name: '退出登录', exact: true }).click()
  await page.getByRole('button', { name: '浏览器登录', exact: true }).waitFor()
  const catalog = await app.evaluate(() => global.__oiioiiFixture.catalog())
  assert.equal(Boolean(catalog.apiKeysByVendor.oiioii?.apiKey), false)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, projectId, taskResults, callsBeforeGeneration, remote: 'simulated', paidGeneration: false, errors }, null, 2))
  console.log('PASS: production Electron settings/login/model sync/project binding/image-video-audio task pipeline/persistence/logout; remote CLI simulated; paid generations: 0')
} catch (error) {
  const page = app.windows()[0]; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  fs.writeFileSync(path.join(output, 'failure.txt'), (await page?.locator('body').innerText().catch(() => '') || '') + '\n' + String(error))
  throw error
} finally { await app.close() }
