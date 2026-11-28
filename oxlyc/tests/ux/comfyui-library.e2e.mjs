// Real full editor against an already-running service. No execution, installation or source mutations.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
const require=createRequire(import.meta.url),repo=process.cwd()
const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-library-ui-'))
const base=process.env.COMFYUI_LIBRARY_TEST_URL||'http://127.0.0.1:28189'
const settings=process.env.COMFYUI_LIBRARY_SETTINGS||path.join(process.env.APPDATA,'Oxlyc')
// Explicit read-only sources allow UI regression against a borrowed service with no matching owned receipt.
const testSources=process.env.COMFYUI_LIBRARY_TEST_SOURCES?JSON.parse(process.env.COMFYUI_LIBRARY_TEST_SOURCES):null
const fixture=path.join(root,'library');fs.mkdirSync(fixture)
const graph={last_node_id:1,last_link_id:0,nodes:[{id:1,type:'EmptyImage',pos:[100,100],size:[300,160],flags:{},order:0,mode:0,inputs:[],outputs:[{name:'IMAGE',type:'IMAGE',links:null}],properties:{'Node name for S&R':'EmptyImage'},widgets_values:[64,64,1,0]}],links:[],groups:[],config:{},extra:{},version:0.4}
fs.writeFileSync(path.join(fixture,'Oxlyc 图形验证.json'),JSON.stringify(graph))
fs.writeFileSync(path.join(fixture,'Oxlyc API 验证.json'),JSON.stringify({'1':{class_type:'EmptyImage',inputs:{width:88,height:64,batch_size:1,color:0}}}))
const personalUploads=path.join(root,'uploads');fs.mkdirSync(personalUploads)
const personalFiles=Array.from({length:10},(_,i)=>{const file=path.join(personalUploads,`个人工作流${i+1}.json`);fs.writeFileSync(file,JSON.stringify(graph));return file})
for(const name of ['a','b'])fs.mkdirSync(path.join(root,name))
const entry=path.join(root,'main.cjs')
fs.writeFileSync(entry,`const {app,BrowserWindow}=require('electron');
app.setPath('userData',${JSON.stringify(path.join(root,'user'))});
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.focus=function(){};
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.whenReady().then(async()=>{
 const {WorkflowStore}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/workflowStore.js'))});
 const {WorkflowRuns}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/workflowRuns.js'))});
 const {WorkflowEditors,registerWorkflowEditorQuit}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/workflowEditor.js'))});
 const {ComfyRuntimeManager}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/runtimeManager.js'))});
 const {PersonalWorkflowLibrary}=require(${JSON.stringify(path.join(repo,'dist-electron/comfyui/workflowPersonalLibrary.js'))});
 const personal=new PersonalWorkflowLibrary(${JSON.stringify(path.join(root,'personal-settings'))});personal.import(${JSON.stringify(personalFiles)});
 const manager=new ComfyRuntimeManager(${JSON.stringify(settings)},${JSON.stringify(root)});
 const resolve=id=>require('path').join(${JSON.stringify(root)},id),store=new WorkflowStore(resolve),runs=new WorkflowRuns(store,resolve);
 const sources=[...(${JSON.stringify(testSources)}||await manager.workflowSources(${JSON.stringify(base)})),personal.source()];
 const editors=new WorkflowEditors(store,runs,async()=>[...sources,{directory:${JSON.stringify(fixture)},label:'验收环境/工作流'}]);
 registerWorkflowEditorQuit(editors);
 global.audit={store,runs,editors,sources,a:{projectId:'a',canvasId:'canvas',nodeId:'node'},b:{projectId:'b',canvasId:'canvas',nodeId:'node'}};
 new BrowserWindow({show:false}).loadURL('data:text/html,Library acceptance');
});`)
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE
const output=path.join(repo,'.artifacts/comfyui-library');fs.mkdirSync(output,{recursive:true})
const hashes=sources=>{
 const result={};const visit=directory=>{for(const item of fs.readdirSync(directory,{withFileTypes:true})){
   if(item.isSymbolicLink())continue;const file=path.join(directory,item.name)
   if(item.isDirectory())visit(file);else if(item.isFile()&&/\.json$/i.test(item.name))result[file]=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
 }};for(const source of sources)visit(source.directory);return result
}
let app
try{
 app=await electron.launch({executablePath:require('electron'),args:[entry],env,cwd:repo});await app.firstWindow()
 const sources=await app.evaluate(()=>global.audit.sources);assert(sources.length,'Verified local installation sources')
 const before=hashes(sources)
 await app.evaluate(async(_electron,base)=>{const {store,editors,a,b}=global.audit;for(const scope of [a,b])store.update(scope,doc=>({...doc,baseUrl:base}));await editors.open(a)},base)
 const editor=(await app.windows()).find(page=>page.url().startsWith('http://127.0.0.1:'));assert(editor)
 editor.setDefaultTimeout(15000)
 if(process.env.COMFYUI_LIBRARY_ASSERT_CUSTOM==='1'){
   const types=['Label (rgthree)','Krea2OstrisEditModelPatch','NO8DABPreview']
   const registered=await editor.evaluate(types=>types.map(type=>({type,registered:!!window.LiteGraph?.registered_node_types?.[type]})),types)
   assert(registered.every(item=>item.registered),JSON.stringify(registered))
   fs.writeFileSync(path.join(output,'custom-node-registration.json'),JSON.stringify(registered,null,2))
 }
 const listed=await editor.evaluate(async()=>{const r=await fetch('/api/userdata?dir=workflows&recurse=true&full_info=true');if(!r.ok)throw Error(await r.text());return r.json()})
 assert.equal(listed.length,Object.keys(before).length+2)
 fs.writeFileSync(path.join(output,'initial.txt'),await editor.locator('body').ariaSnapshot())
 await editor.screenshot({path:path.join(output,'initial.png')})
 await editor.getByRole('button',{name:'工作流（w）',exact:true}).click()
 fs.writeFileSync(path.join(output,'sidebar.txt'),await editor.locator('body').ariaSnapshot())
 await editor.screenshot({path:path.join(output,'library-sidebar.png')})
 await editor.getByRole('treeitem',{name:'我的工作流',exact:true}).click()
 await editor.getByRole('treeitem',{name:'个人工作流1',exact:true}).dblclick()
 await editor.waitForFunction(()=>window.app.graph._nodes.length===1)
 await editor.screenshot({path:path.join(output,'personal-sidebar.png')})
 await app.evaluate(async(_electron,graph)=>{const {editors,a}=global.audit;await editors.useTemplate(a,graph,'模板选择验证.json')},graph)
 assert.equal(await editor.evaluate(()=>window.app.extensionManager.workflow.openWorkflows.length),1,'Selecting a personal template while open keeps one active workflow')
 assert.equal(await editor.evaluate(()=>window.app.extensionManager.workflow.activeWorkflow.filename),'模板选择验证','Template filename becomes the node tab name')
 console.log(JSON.stringify({root,sources,count:listed.length,stage:'sidebar'},null,2))
 await editor.getByRole('treeitem',{name:'环境工作流',exact:true}).click()
 await editor.getByRole('treeitem',{name:'验收环境',exact:true}).click()
 await editor.getByRole('treeitem',{name:'工作流',exact:true}).click()
 fs.writeFileSync(path.join(output,'expanded.txt'),await editor.locator('body').ariaSnapshot())
 for(const label of ['Oxlyc 图形验证','Oxlyc API 验证']){
   await editor.getByRole('treeitem',{name:label,exact:true}).dblclick()
   await editor.waitForFunction(()=>window.app.graph._nodes.length===1)
 }
 await editor.waitForFunction(()=>window.app.graph.getNodeById(1)?.widgets.find(widget=>widget.name==='width')?.value===88)
 fs.writeFileSync(path.join(output,'opened.txt'),await editor.locator('body').ariaSnapshot())
 assert.equal(await editor.evaluate(()=>window.app.graph.getNodeById(1).widgets.find(widget=>widget.name==='width').value),88,'Native API importer retains widget values')
 assert.equal(await editor.evaluate(()=>window.app.extensionManager.workflow.openWorkflows.length),1,'Native sidebar graph/API selection replaces the previous tab')
 const sourceName='workflows/'+listed.find(item=>item.path.endsWith('个人工作流10.json')).path
 const original=await editor.evaluate(async name=>(await fetch('/api/userdata/'+encodeURIComponent(name))).text(),sourceName)
 await editor.evaluate(async name=>{const r=await fetch('/api/userdata/'+encodeURIComponent(name),{method:'POST',body:JSON.stringify(window.app.graph.serialize())});if(!r.ok)throw Error(await r.text())},sourceName)
 await app.evaluate(async()=>{const {editors,b}=global.audit;await editors.open(b)})
 const second=(await app.windows()).find(page=>page!==editor&&page.url().startsWith('http://127.0.0.1:'))
 assert.equal(await second.evaluate(async name=>(await fetch('/api/userdata/'+encodeURIComponent(name))).text(),sourceName),original,'Other project reads source, not first project edits')
 assert.deepEqual(hashes(sources),before,'All original installation workflow hashes unchanged')
 await app.evaluate(async()=>{const {editors,a}=global.audit;await editors.capture(a)})
 const saved=await app.evaluate(()=>{const {store,a}=global.audit;return store.read(a)})
 assert.equal(saved.graph.nodes.length,1,'Opened library workflow is autosaved in project')
 const report={root,sources,sourceFiles:Object.keys(before).length,checks:[testSources?'Explicit read-only installation libraries with borrowed service':'Automatic verified installation libraries','Original directory hierarchy and filenames','Native graph/API imports and single-tab replacement','API widget value retention','Project-only save overrides','Cross-project isolation','Source SHA-256 unchanged','Project draft capture']}
 report.checks.push('Ten personal templates coexist with the environment library in the native sidebar', 'Personal template selection keeps a single named tab; subsequent graph/API selection remains saveable')
 fs.writeFileSync(path.join(output,'acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}catch(error){
 console.error('Library acceptance:',error)
 for(const page of await app.windows()) if(page.url().startsWith('http://127.0.0.1:')) console.error(await page.evaluate(()=>{
   const app=window.app,store=app?.extensionManager?.workflow
   return{active:store?.activeWorkflow?.path,opened:store?.openWorkflows?.map(w=>({path:w.path,loaded:w.isLoaded})),busy:store?.isBusy,spinner:app?.extensionManager?.spinner,pending:app?.pendingGraphLoads?.size,loading:store?.activeWorkflow?.changeTracker?.constructor.isLoadingGraph}
 }).catch(()=>null))
 await app.evaluate(({app})=>app.exit(1)).catch(()=>{});throw error
}finally{if(app&&!app.process().exitCode){
 const processInfo=app.process();let timer
 try{await Promise.race([app.close(),new Promise((resolve,reject)=>{timer=setTimeout(()=>{try{process.kill(processInfo.pid,0);reject(Error('Isolated editor did not exit'))}catch(error){if(error.code==='ESRCH')resolve();else reject(error)}},10000)})])}finally{clearTimeout(timer)}
}}
