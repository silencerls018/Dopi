import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), repo = process.cwd()
const root = fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-comfy-canvas-'))
const output = path.join(repo,'.artifacts/comfyui-workflow'); fs.mkdirSync(output,{recursive:true})
const entry = path.join(root,'main.cjs')
fs.writeFileSync(entry,`const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(repo)});
global.saveWorkflowForTest=(root,scope,graph)=>{const {WorkflowStore}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/workflowStore.js'))});return new WorkflowStore(()=>root).saveGraph(scope,graph)};
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};
app.on('browser-window-created',(_,w)=>{w.hide();w.webContents.setBackgroundThrottling(false)});
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
if(channel==='oxlyc:bots:desktop'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};return{};}
return listener(...args);});require(${JSON.stringify(path.join(repo,'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E:'1',OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1',OXLYC_DISABLE_CAPABILITY_CORE:'1',
  OXLYC_ELECTRON_USER_DATA_DIR:path.join(root,'user'),OXLYC_SETTINGS_DIR:path.join(root,'settings'),OXLYC_PROJECTS_DIR:path.join(root,'projects'),
  HERMES_HOME:path.join(root,'hermes'),OXLYC_HERMES_PYTHON:path.join(root,'missing-python.exe'),OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT:'0' }
for(const key of ['ELECTRON_RUN_AS_NODE','VITE_DEV_SERVER_URL','OXLYC_DESKTOP_DEV']) delete env[key]
let app, page
const launch=async()=>{app=await electron.launch({executablePath:require('electron'),args:[entry],cwd:repo,env});page=await app.firstWindow();page.setDefaultTimeout(30000);await page.waitForURL(/index\.html/);await page.waitForLoadState('domcontentloaded');await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1600,1050));}
const open=async id=>{
  await page.evaluate(id=>{location.hash='/studio?projectId='+id},id); await page.reload()
  await page.getByRole('button',{name:'画布',exact:true}).click()
  await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({state:'hidden'})
  const box=await page.locator('.generation-canvas-v2__stage').boundingBox()
  await page.mouse.move(box.x+box.width*.7,box.y+box.height*.7);await page.keyboard.press('Escape')
}
const project=async(id,nodeId)=>page.evaluate(({id,nodeId})=>{
  const snapshot={nodes:nodeId?[{id:nodeId,kind:'comfyui',title:'ComfyUI 工作流',categoryId:'shots',position:{x:100,y:100},size:{width:390,height:300}}]:[],edges:[],groups:[],selectedNodeIds:[]}
  return window.oxlycDesktop.projects.create({id,name:id,payload:{generationCanvas:snapshot,generationCanvases:[{id:'canvas-1',name:'1-1',snapshot,createdAt:1,updatedAt:1}],activeGenerationCanvasId:'canvas-1'}})
},{id,nodeId})
try {
  await launch()
  await page.evaluate(()=>{
    localStorage.setItem('oxlyc:locale:v1','zh-CN');localStorage.setItem('oxlyc-color-scheme','dark')
    for(const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1'])localStorage.setItem(key,'seen')
  })
  const a=await project('comfy-canvas-a')
  await open('comfy-canvas-a')
  const stage=await page.locator('.generation-canvas-v2__stage').boundingBox()
  await page.mouse.click(stage.x+stage.width*.45,stage.y+stage.height*.35,{button:'right'})
  await page.locator('button[data-node-kind="comfyui"]').click()
  const body=page.locator('[data-comfyui-node]').first();await body.waitFor()
  const nodeId=await body.getAttribute('data-comfyui-node')
  const scope={projectId:'comfy-canvas-a',canvasId:'canvas-1',nodeId}
  await body.getByRole('button',{name:'连接设置',exact:true}).click()
  await body.getByLabel('ComfyUI 服务地址').fill(process.env.COMFYUI_TEST_URL||'http://127.0.0.1:18188')
  await body.getByRole('button',{name:'测试并使用',exact:true}).click()
  await body.locator('.comfyui-node__settings').getByText(/已连接 · v/).waitFor()
  await body.getByRole('button',{name:'连接设置',exact:true}).click()
  const graph={last_node_id:2,last_link_id:1,version:0.4,groups:[],config:{},extra:{},nodes:[
    {id:1,type:'EmptyImage',pos:[100,100],size:[300,160],flags:{},order:0,mode:0,inputs:[],outputs:[{name:'IMAGE',type:'IMAGE',links:[1]}],properties:{},widgets_values:[80,64,2,0x334f46]},
    {id:2,type:'SaveImage',pos:[500,100],size:[300,300],flags:{},order:1,mode:0,inputs:[{name:'images',type:'IMAGE',link:1}],outputs:[],properties:{},widgets_values:['oxlyc/acceptance-'+path.basename(root)]}],links:[[1,1,0,2,0,'IMAGE']]}
  await app.evaluate((_electron,{root,scope,graph})=>global.saveWorkflowForTest(root,scope,graph),{root:a.lastKnownRootPath,scope,graph})
  await body.getByRole('button',{name:'刷新工作流状态',exact:true}).click()
  await body.getByText('2 个节点 · 修改自动保存在当前项目').waitFor()
  await body.getByRole('button',{name:'运行',exact:true}).click()
  await body.getByText('已完成 · 2 个结果',{exact:true}).waitFor({timeout:90000})
  await page.waitForFunction(()=>document.querySelectorAll('.generation-canvas-v2-node').length===3)
  await body.getByRole('button',{name:'刷新工作流状态',exact:true}).click()
  assert.equal(await page.locator('.generation-canvas-v2-node').count(),3,'Refresh does not duplicate outputs')
  await page.screenshot({path:path.join(output,'canvas.png')})
  await page.waitForTimeout(2500)
  await project('comfy-canvas-b',nodeId)
  await open('comfy-canvas-b')
  assert.equal(await page.locator('[data-comfyui-node]').getByRole('button',{name:'新建工作流',exact:true}).count(),1)
  assert.equal(await page.locator('.generation-canvas-v2-node').count(),1,'Other project has no output cards')
  await open('comfy-canvas-a')
  await page.getByText('已完成 · 2 个结果',{exact:true}).waitFor()
  assert.equal(await page.locator('.generation-canvas-v2-node').count(),3)
  await app.close();app=null
  await launch();await open('comfy-canvas-a')
  await page.getByText('已完成 · 2 个结果',{exact:true}).waitFor()
  assert.equal(await page.locator('.generation-canvas-v2-node').count(),3,'App restart preserves receipt and output identities')
  const report={root,scope,checks:['canvas creation menu','connection settings','canvas Run','all output cards','no duplicate on refresh','project switch isolation','application restart recovery']}
  fs.writeFileSync(path.join(output,'canvas-acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
} catch(error) {
  if(page && !page.isClosed()) await page.screenshot({path:path.join(output,'canvas-failure.png')}).catch(()=>{})
  throw error
} finally { if(app) await app.close() }
