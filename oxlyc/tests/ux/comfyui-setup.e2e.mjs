// Production renderer + real installer on a clean CPU runtime. Only the native directory picker
// and discovery of foreign services are controlled, so the user's MiniMax need not be stopped.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { stopOwnedTestRuntime } from './comfyui-owned-test-runtime.mjs'
import { stopLocalTestRuntime } from './comfyui-local-test-cleanup.mjs'
const require = createRequire(import.meta.url), repo = process.cwd()
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-comfy-setup-'))
const parent = process.env.COMFYUI_SETUP_TEST_PARENT || path.resolve('..', '.tmp', 'comfy-ui-' + Date.now().toString(36)), install = path.join(parent, 'Oxlyc-ComfyUI')
const alreadyInstalled = fs.existsSync(path.join(install, 'current.json'))
const localDirectory = process.env.COMFYUI_SETUP_LOCAL_DIRECTORY
const testStop = process.env.COMFYUI_SETUP_TEST_STOP === '1'
const otherInstall = path.join(root, 'other-drive', 'AI', '绘画环境 B')
const manualInstall = path.join(root, 'not-scanned', '绘画环境 C')
const importedFile = path.join(root, 'original-workflow.json')
const importedGraph = { nodes: [], links: [], groups: [], config: {}, extra: { source: 'untouched-import' }, version: 0.4 }
fs.writeFileSync(importedFile, JSON.stringify(importedGraph))
if(localDirectory){
  for(const directory of [otherInstall,manualInstall])for(const relative of ['ComfyUI/main.py','ComfyUI/comfy/cli_args.py','python_embeded/python.exe']){
    const file=path.join(directory,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fixture, never executed')
  }
}
const output = path.join(repo, '.artifacts/comfyui-install'); fs.mkdirSync(output, { recursive: true }); fs.mkdirSync(parent, { recursive: true })
const entry = path.join(root, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain,dialog,shell}=require('electron');
app.setAppPath(${JSON.stringify(repo)});
const {ComfyRuntimeManager}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/runtimeManager.js'))});
const stop=ComfyRuntimeManager.prototype.stop;ComfyRuntimeManager.prototype.stop=async function(...args){
if(global.testBusyStop&&!args[1])return{stopped:false,running:1,queued:2};
if(args[1])global.confirmedStop=true;return stop.apply(this,args);};
const inspect=ComfyRuntimeManager.prototype.inspect;ComfyRuntimeManager.prototype.inspect=async function(){
const result=await inspect.call(this,undefined,[],false);
if(${Boolean(localDirectory)}){
const {discoverRuntimes}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/runtimeDiscovery.js'))});
const {readRuntimeSelections}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/runtimeRegistry.js'))});
const found=await discoverRuntimes({home:${JSON.stringify(path.join(root,'empty-home'))},roots:${JSON.stringify(localDirectory?[localDirectory,path.join(root,'other-drive')]:[])},hints:readRuntimeSelections(this.settingsRoot).installations});
result.existingInstallations=found.installations;result.discovery=found;
}return result;};
dialog.showOpenDialog=async(options)=>({canceled:false,filePaths:[options.properties.includes('openFile')?${JSON.stringify(importedFile)}:global.testPicker||${JSON.stringify(localDirectory || parent)}]});
shell.openPath=async(file)=>{global.revealedWorkflow=file;return '';};
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};
app.on('browser-window-created',(_,w)=>{w.hide();w.webContents.setBackgroundThrottling(false)});
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
if(channel==='oxlyc:bots:desktop'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};return{};}
return listener(...args);});require(${JSON.stringify(path.join(repo,'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E:'1', OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1', OXLYC_DISABLE_CAPABILITY_CORE:'1',
  OXLYC_ELECTRON_USER_DATA_DIR:path.join(root,'user'), OXLYC_SETTINGS_DIR:path.join(root,'settings'), OXLYC_PROJECTS_DIR:path.join(root,'projects'),
  HERMES_HOME:path.join(root,'hermes'), OXLYC_HERMES_PYTHON:path.join(root,'missing-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT:'0',
  PATH: [path.join(process.env.SystemRoot,'System32'),process.env.SystemRoot].join(path.delimiter), PYTHONPATH:'Z:\\foreign', PYTHONHOME:'Z:\\foreign' }
for (const key of ['ELECTRON_RUN_AS_NODE','VITE_DEV_SERVER_URL','OXLYC_DESKTOP_DEV']) delete env[key]
let app, page
async function closeTestApp() {
  const processInfo=app.process();let timer
  try { await Promise.race([app.close(),new Promise((resolve,reject)=>{timer=setTimeout(()=>{
    try { process.kill(processInfo.pid,0);reject(Error('Isolated Electron did not exit')) } catch(error) { if(error.code==='ESRCH')resolve();else reject(error) }
  },10000)})]) } finally {clearTimeout(timer)}
}
try {
  app = await electron.launch({ executablePath:require('electron'), args:[entry], cwd:repo, env })
  page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.waitForURL(/index\.html/); await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1550,1100))
  await page.evaluate(async()=>{
    localStorage.setItem('oxlyc:locale:v1','zh-CN');localStorage.setItem('oxlyc-color-scheme','dark')
    for(const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1'])localStorage.setItem(key,'seen')
    const snapshot={nodes:[{id:'setup-node',kind:'comfyui',title:'ComfyUI 工作流',categoryId:'shots',position:{x:100,y:100},size:{width:390,height:300}}],edges:[],groups:[],selectedNodeIds:[]}
    await window.oxlycDesktop.projects.create({id:'setup-project',name:'首次安装验收',payload:{generationCanvas:snapshot,generationCanvases:[{id:'canvas-1',name:'1-1',snapshot,createdAt:1,updatedAt:1}],activeGenerationCanvasId:'canvas-1'}})
    location.hash='/studio?projectId=setup-project'
  })
  await page.reload(); await page.getByRole('button',{name:'画布',exact:true}).click()
  await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor(); await page.locator('.canvas-loading-overlay').waitFor({state:'hidden'})
  await page.locator('[data-comfyui-node]').getByRole('button',{name:'新建工作流',exact:true}).click()
  let dialog = page.getByRole('dialog',{name:'ComfyUI 环境设置'})
  await dialog.getByRole('tab',{name:'本机环境',exact:true}).waitFor()
  assert.equal(await dialog.getByRole('tab').count(),3)
  assert.equal(await dialog.getByRole('tabpanel').count(),1,'Only the current category is exposed')
  assert.equal(await dialog.locator('.comfyui-setup__primary:visible').count(),1,'One primary action per category')
  if(localDirectory){
    let installations=dialog.getByRole('group',{name:'检测到的本地安装'})
    assert.equal(await installations.getByRole('button').count(),2)
    assert.equal(await dialog.getByLabel('已有 ComfyUI 安装路径').inputValue(),'','Multiple installs never choose the first automatically')
    await app.evaluate((_electron,directory)=>{global.testPicker=directory},manualInstall)
    await dialog.getByRole('button',{name:'添加目录',exact:true}).click()
    await installations.getByRole('button').filter({hasText:manualInstall}).waitFor()
    assert.equal(await installations.getByRole('button').count(),3,'Manually added directory enters the list immediately, before startup')
    await installations.getByRole('button').filter({hasText:otherInstall}).click()
    await page.waitForFunction(expected=>document.querySelector('input[aria-label="已有 ComfyUI 安装路径"]')?.value===expected,otherInstall)
    assert.equal(await installations.getByRole('button').filter({hasText:manualInstall}).count(),1,'Changing selection does not remove the manual directory')
    await dialog.getByRole('button',{name:'重新检测环境',exact:true}).click()
    await installations.getByRole('button').filter({hasText:manualInstall}).waitFor()
    await dialog.getByRole('button',{name:'关闭环境设置',exact:true}).click()
    await closeTestApp()
    app = await electron.launch({ executablePath:require('electron'), args:[entry], cwd:repo, env })
    page = await app.firstWindow(); page.setDefaultTimeout(30000)
    await page.waitForURL(/index\.html/); await page.waitForLoadState('domcontentloaded')
    await page.evaluate(()=>{location.hash='/studio?projectId=setup-project'})
    await page.reload()
    await page.getByRole('button',{name:'画布',exact:true}).click()
    await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
    await page.locator('.canvas-loading-overlay').waitFor({state:'hidden'})
    await page.locator('[data-comfyui-node]').getByRole('button',{name:'新建工作流',exact:true}).click()
    dialog=page.getByRole('dialog',{name:'ComfyUI 环境设置'})
    installations=dialog.getByRole('group',{name:'检测到的本地安装'})
    await installations.getByRole('button').filter({hasText:manualInstall}).waitFor()
    assert.equal(await dialog.getByLabel('已有 ComfyUI 安装路径').inputValue(),otherInstall,'Manual list and last selection survive a complete app restart without launching')
    await app.evaluate(()=>{global.testPicker=undefined})
    assert.equal(await dialog.getByLabel('已有 ComfyUI 安装路径').inputValue(),otherInstall)
    await dialog.getByRole('tab',{name:'连接服务',exact:true}).click()
    await dialog.getByLabel('已有 ComfyUI 地址').fill('http://127.0.0.1:18188')
    await page.screenshot({path:path.join(output,'service-empty.png')})
    await dialog.getByRole('tab',{name:'下载安装',exact:true}).click()
    await dialog.getByLabel('ComfyUI 运行方式',{exact:true}).selectOption('cpu')
    await page.screenshot({path:path.join(output,'download-tab.png')})
    await dialog.getByRole('tab',{name:'本机环境',exact:true}).click()
    await dialog.getByRole('tab',{name:'本机环境',exact:true}).press('ArrowRight')
    assert.equal(await dialog.getByRole('tab',{name:'下载安装',exact:true}).getAttribute('aria-selected'),'true','Categories support keyboard navigation')
    await dialog.getByRole('tab',{name:'下载安装',exact:true}).press('Home')
    assert.equal(await dialog.getByLabel('已有 ComfyUI 安装路径').inputValue(),otherInstall,'Tab switching preserves selected installation')
    await dialog.getByRole('button',{name:'添加目录',exact:true}).click()
    await page.waitForFunction(()=>!document.querySelector('[role="tabpanel"]:not([hidden]) .comfyui-setup__primary')?.disabled)
    assert.equal(await dialog.getByLabel('ComfyUI Python 路径').isVisible(),false,'Advanced Python is not required')
    assert.equal(await dialog.getByLabel('ComfyUI Python 路径').inputValue(),'','No hidden manual Python selection')
    await page.setViewportSize({width:520,height:620})
    assert.equal(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth),true,'Narrow dialog does not overflow horizontally')
    const narrowStart=await dialog.getByRole('button',{name:'启动并连接',exact:true}).boundingBox()
    assert(narrowStart.y+narrowStart.height<=620,'Primary action remains visible in a narrow viewport')
    await page.screenshot({path:path.join(output,'local-narrow.png')})
    await page.setViewportSize({width:1100,height:760})
    assert.deepEqual(await page.evaluate(()=>({width:innerWidth,height:innerHeight})),{width:1100,height:760})
    await page.screenshot({path:path.join(output,'local-directory.png')})
    await dialog.getByText('环境详情与高级设置',{exact:true}).click()
    const layout=await dialog.evaluate(element=>{
      const panel=element.querySelector('[role="tabpanel"]:not([hidden])'),body=panel.querySelector('.comfyui-setup__body'),primary=panel.querySelector('.comfyui-setup__primary'),list=panel.querySelector('.comfyui-setup__installations')
      return {bottom:primary.getBoundingClientRect().bottom,viewport:innerHeight,scrolls:body.scrollHeight>body.clientHeight,listOverflow:getComputedStyle(list).overflowY}
    })
    assert(layout.bottom<=layout.viewport,'Start remains on screen when details overflow')
    assert(layout.scrolls,'Only panel body scrolls with expanded details')
    assert.equal(layout.listOverflow,'visible','Installation list has no nested scrollbar')
    await dialog.getByLabel('本地 ComfyUI 运行方式').selectOption('cpu')
    await dialog.getByRole('tab',{name:'连接服务',exact:true}).click()
    assert.equal(await dialog.getByLabel('已有 ComfyUI 地址').inputValue(),'http://127.0.0.1:18188')
    await dialog.getByRole('tab',{name:'下载安装',exact:true}).click()
    assert.equal(await dialog.getByLabel('ComfyUI 运行方式',{exact:true}).inputValue(),'cpu')
    await dialog.getByRole('tab',{name:'本机环境',exact:true}).click()
    assert.equal(await dialog.getByLabel('本地 ComfyUI 运行方式').inputValue(),'cpu','Advanced options survive tab switching')
    await dialog.getByLabel('本地 ComfyUI 运行方式').selectOption('auto')
    await dialog.getByText('环境详情与高级设置',{exact:true}).click()
    if(process.env.COMFYUI_SETUP_UI_ONLY==='1'){
      assert.equal(await dialog.getByRole('checkbox',{name:/沿用此环境的已安装插件/}).isChecked(),true)
      await dialog.getByText('直接使用此安装的 Python、模型和插件，不复制环境。Oxlyc 不自动改依赖；插件自身可能执行初始化或更新。',{exact:true}).waitFor()
      assert.equal(await dialog.getByRole('button',{name:'修复副本依赖并启动',exact:true}).count(),0)
      await page.screenshot({path:path.join(output,'direct-reuse.png')})
      await closeTestApp();app=undefined;console.log('PASS: direct reuse UI, default plugin loading, no copy or implicit repair');process.exit(0)
    }
    await dialog.getByRole('button',{name:'启动并连接',exact:true}).click()
  }else{
  await dialog.getByRole('tab',{name:'下载安装',exact:true}).click()
  await dialog.getByLabel('ComfyUI 运行方式',{exact:true}).selectOption('cpu')
  await dialog.getByRole('button',{name:'选择目录',exact:true}).click()
  assert.equal(await dialog.getByLabel('ComfyUI 安装目录').inputValue(), install)
  await page.screenshot({path:path.join(output,'first-install.png')})
  await dialog.getByRole('button',{name:'下载并启动',exact:true}).click()
  }
  // Installer IPC returns immediately; the UI remains interactive while the real download runs.
  await dialog.getByRole('button',{name:'取消安装 / 启动',exact:true}).waitFor()
  fs.writeFileSync(path.join(output,'ui-running.json'),JSON.stringify({root,install,parent},null,2))
  const deadline=Date.now()+20*60_000; let phase=''
  while(Date.now()<deadline){
    const state=await page.evaluate(()=>window.oxlycDesktop.comfyuiWorkflow.runtime.state())
    fs.writeFileSync(path.join(output,'ui-progress.json'),JSON.stringify(state,null,2))
    if(state.phase!==phase){console.log(state.message);phase=state.phase}
    if(state.phase==='failed')throw Error(state.message)
    if(state.phase==='ready')break
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
  await dialog.waitFor({state:'hidden',timeout:90000})
  const editor=(await app.windows()).find(p=>p.url().startsWith('http://127.0.0.1:'))
  assert(editor,'New installation opens complete ComfyUI frontend')
  assert.equal(await editor.evaluate(()=>window.app.graph._nodes.length),0)
  const info=await page.evaluate(()=>window.oxlycDesktop.comfyuiWorkflow.runtime.inspect())
  if(localDirectory){assert(info.localInstallation.directory.startsWith(path.resolve(localDirectory)));assert.equal(info.localInstallation.mode,'auto')}
  else assert.equal(info.installed.root,install)
  assert.equal(info.services.length,1)
  assert.equal(info.services[0].owned,true)
  const scope={projectId:'setup-project',canvasId:'canvas-1',nodeId:'setup-node'}
  const storage=await page.evaluate(scope=>window.oxlycDesktop.comfyuiWorkflow.storage(scope),scope)
  assert(storage.directory.startsWith(path.join(root,'projects')))
  assert.equal(storage.savedWorkflows,path.join(storage.directory,'userdata','workflows'))
  await editor.evaluate(async()=>{const response=await fetch('/api/userdata/'+encodeURIComponent('workflows/saved-in-editor.json'),{method:'POST',body:JSON.stringify({nodes:[],extra:{check:'isolated'}})});if(!response.ok)throw Error('save failed')})
  assert(fs.existsSync(path.join(storage.savedWorkflows,'saved-in-editor.json')),'Editor named saves land in the displayed project location')
  await page.locator('[data-comfyui-node]').getByRole('button',{name:'连接设置',exact:true}).click()
  await page.locator('[data-comfyui-node]').getByRole('button',{name:'检测 / 安装环境',exact:true}).click()
  await dialog.getByRole('tab',{name:'连接服务',exact:true}).click()
  await dialog.getByText('工作流保存位置 · 独立于环境',{exact:true}).click()
  await dialog.getByText(storage.directory,{exact:true}).waitFor()
  await dialog.getByRole('button',{name:'打开当前节点文件夹',exact:true}).click()
  assert.equal(await app.evaluate(()=>global.revealedWorkflow),storage.directory,'Folder action resolves this project and node only')
  await dialog.getByRole('button',{name:'导入已有工作流',exact:true}).click()
  await page.waitForFunction(async scope=>(await window.oxlycDesktop.comfyuiWorkflow.read(scope)).graph?.extra?.source==='untouched-import',scope)
  assert.deepEqual(JSON.parse(fs.readFileSync(importedFile,'utf8')),importedGraph,'Import never changes original workflow JSON')
  await page.screenshot({path:path.join(output,'workflow-location.png')})
  await page.getByRole('dialog',{name:'我的工作流',exact:true}).getByRole('button',{name:'关闭我的工作流',exact:true}).click()
  await page.locator('[data-comfyui-node]').getByRole('button',{name:'环境设置',exact:true}).click()
  await dialog.getByRole('tab',{name:'连接服务',exact:true}).click()
  await dialog.getByRole('group',{name:'正在运行的服务'}).waitFor()
  await page.screenshot({path:path.join(output,'service-running.png')})
  // Preserve the existing guard against switching a service while its editor owns an open draft.
  await dialog.getByRole('button',{name:'连接使用',exact:true}).click()
  await dialog.getByRole('alert').filter({hasText:'请先关闭该工作流编辑器，再切换服务地址'}).waitFor()
  assert.equal((await dialog.getByRole('alert').textContent()).includes('Error invoking remote method'),false,'Show actionable error without IPC details')
  await Promise.all([editor.waitForEvent('close'),app.evaluate(({BrowserWindow})=>{for(const window of BrowserWindow.getAllWindows())if(window.webContents.getURL().startsWith('http://127.0.0.1:'))window.close()})])
  await dialog.getByRole('button',{name:'连接使用',exact:true}).click()
  await dialog.waitFor({state:'hidden'})
  assert.equal((await page.evaluate(()=>window.oxlycDesktop.comfyuiWorkflow.runtime.inspect())).services[0].baseUrl,info.services[0].baseUrl,'Connect reuses the running service')
  if(!localDirectory){
    await page.locator('[data-comfyui-node]').getByRole('button',{name:'检测 / 安装环境',exact:true}).click()
    await dialog.getByRole('tab',{name:'下载安装',exact:true}).click()
    await dialog.getByText('已安装',{exact:true}).waitFor()
    await page.screenshot({path:path.join(output,'owned-installed.png')})
    await dialog.getByRole('button',{name:'启动并连接',exact:true}).click()
    await dialog.waitFor({state:'hidden',timeout:90000})
  }
  if(testStop){
    const runtimeRoot=localDirectory?info.localInstallation.root:install
    const sentinel=path.join(runtimeRoot,'data','models','stop-preserve.txt');fs.writeFileSync(sentinel,'preserve model data')
    const namedFile=path.join(storage.savedWorkflows,'saved-in-editor.json'),namedBefore=fs.readFileSync(namedFile,'utf8')
    // The backend must remain manageable after the app that launched it has exited.
    console.log('Stop acceptance: recreate app while backend stays running')
    await closeTestApp()
    app=await electron.launch({executablePath:require('electron'),args:[entry],cwd:repo,env})
    page=await app.firstWindow();page.setDefaultTimeout(30000);await page.waitForURL(/index\.html/);await page.waitForLoadState('domcontentloaded')
    await page.evaluate(()=>{location.hash='/studio?projectId=setup-project'});await page.reload()
    await page.getByRole('button',{name:'画布',exact:true}).click();await page.locator('.canvas-loading-overlay').waitFor({state:'hidden'})
    const card=page.locator('[data-comfyui-node]')
    await card.getByRole('button',{name:'打开编辑器',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('.comfyui-node__primary')?.disabled===false)
    const liveEditor=(await app.windows()).find(p=>p.url().startsWith('http://127.0.0.1:'));assert(liveEditor)
    await liveEditor.evaluate(()=>{window.app.graph.extra={...window.app.graph.extra,stopCapture:'saved-before-stop'}})
    await card.getByRole('button',{name:'连接设置',exact:true}).click()
    await card.getByRole('button',{name:'检测 / 安装环境',exact:true}).click()
    dialog=page.getByRole('dialog',{name:'ComfyUI 环境设置'})
    await dialog.getByRole('tab',{name:'连接服务',exact:true}).click()
    await dialog.getByRole('button',{name:'停止服务',exact:true}).waitFor()
    console.log('Stop acceptance: service recovered from disk; verifying confirmation')
    await page.setViewportSize({width:1100,height:760})
    await page.screenshot({path:path.join(output,'stop-service.png')})
    // Counts are simulated for the confirmation UI; the stop below targets a real idle Python service.
    await app.evaluate(()=>{global.testBusyStop=true})
    await dialog.getByRole('button',{name:'停止服务',exact:true}).click()
    const confirm=page.getByRole('alertdialog',{name:'确认停止 ComfyUI 服务'})
    await confirm.getByRole('button',{name:'继续运行',exact:true}).click()
    assert((await fetch(info.services[0].baseUrl+'/system_stats')).ok,'Cancel confirmation leaves the service running')
    await dialog.getByRole('button',{name:'停止服务',exact:true}).click()
    await page.screenshot({path:path.join(output,'stop-confirmation.png')})
    await confirm.getByRole('button',{name:'停止并中断任务',exact:true}).click()
    await dialog.getByText('服务已停止，环境和工作流已保留，可重新启动',{exact:true}).waitFor({timeout:60000})
    console.log('Stop acceptance: real service stopped; checking preservation and restart')
    assert.equal(await fetch(info.services[0].baseUrl+'/system_stats').then(()=>true,()=>false),false)
    assert.equal((await page.evaluate(scope=>window.oxlycDesktop.comfyuiWorkflow.read(scope),scope)).graph.extra.stopCapture,'saved-before-stop')
    assert.equal(fs.readFileSync(namedFile,'utf8'),namedBefore);assert.equal(fs.readFileSync(sentinel,'utf8'),'preserve model data')
    await Promise.all([liveEditor.waitForEvent('close'),app.evaluate(({BrowserWindow})=>{for(const window of BrowserWindow.getAllWindows())if(window.webContents.getURL().startsWith('http://127.0.0.1:'))window.close()})])
    await app.evaluate(()=>{global.testBusyStop=false})
    await dialog.getByRole('tab',{name:localDirectory?'本机环境':'下载安装',exact:true}).click()
    await dialog.getByRole('button',{name:'启动并连接',exact:true}).click()
    await dialog.waitFor({state:'hidden',timeout:120000})
    assert.equal(fs.readFileSync(sentinel,'utf8'),'preserve model data','Restart retains existing data')
    await card.getByRole('button',{name:'检测 / 安装环境',exact:true}).click()
    await dialog.getByRole('tab',{name:localDirectory?'本机环境':'下载安装',exact:true}).click()
    await dialog.getByRole('button',{name:'停止服务',exact:true}).click()
    await dialog.getByText('服务已停止，环境和工作流已保留，可重新启动',{exact:true}).waitFor({timeout:60000})
  }
  const report={root,install,localDirectory,alreadyInstalled,base:info.services[0].baseUrl,backend:info.services[0].version,checks:['Empty app settings','No MiniMax discovery','Three categorized panels with one primary action','Directory selection',...(localDirectory?['Real discovery lists two filesystem installations','No default selection with multiple installations','Selections and overrides persist across tabs','No nested list scrolling','Start visible at 1100x760 with expanded details','Advanced Python remains empty and collapsed','Automatic runtime mode']:[]),localDirectory?'Starts selected local source and Python without downloading':alreadyInstalled?'Reuses selected owned installation without downloading':'CPU package download and offline installation','Responsive progress UI','Automatic connection and full editor opening','Managed service identification','Connect category reuses running service']}
  if(localDirectory)report.checks.push('Manual directory persists before startup through selection changes, rescan and full app restart')
  report.checks.push('Displayed workflow location matches project-scoped editor saves','Open workflow folder resolves this node only','Import preserves original JSON')
  if(testStop)report.checks.push('Real owned stop after full app restart','Busy confirmation UI with simulated counts; cancel keeps service alive','Stop captures editor draft and preserves saved workflow/model data','Real restart and idle stop from installation tab')
  fs.writeFileSync(path.join(output,localDirectory?'ui-local-acceptance.json':alreadyInstalled?'ui-reuse-acceptance.json':'ui-acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:path.join(output,'setup-failure.png')}).catch(()=>{});throw error}
finally{if(localDirectory)await stopLocalTestRuntime(path.join(root,'settings'));else await stopOwnedTestRuntime(install);if(app)await closeTestApp()}
