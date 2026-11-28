// Real Electron + the already-running MiniMax runtime. No installation, model download or paid model call.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-comfy-e2e-'))
const base = process.env.COMFYUI_TEST_URL || 'http://127.0.0.1:18188'
const get = async route => { const r = await fetch(base + route); assert(r.ok, route); return r.json() }
const stats = await get('/system_stats')
const settingsBefore = await get('/settings')
const workflowListBefore = await get('/userdata?dir=workflows&recurse=true&full_info=true').catch(() => [])
for (const id of ['project-a', 'project-b']) fs.mkdirSync(path.join(temp, id))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');
app.setPath('userData',${JSON.stringify(path.join(temp, 'userData'))});
BrowserWindow.prototype.show=function(){}; BrowserWindow.prototype.focus=function(){};
app.whenReady().then(()=>{
 const {WorkflowStore}=require(${JSON.stringify(path.resolve('dist-electron/comfyui/workflowStore.js'))});
 const {WorkflowRuns}=require(${JSON.stringify(path.resolve('dist-electron/comfyui/workflowRuns.js'))});
 const {WorkflowEditors}=require(${JSON.stringify(path.resolve('dist-electron/comfyui/workflowEditor.js'))});
 const resolve=id=>require('path').join(${JSON.stringify(temp)},id);
 const store=new WorkflowStore(resolve), runs=new WorkflowRuns(store,resolve), editors=new WorkflowEditors(store,runs);
 global.audit={store,runs,editors,a:{projectId:'project-a',canvasId:'canvas',nodeId:'node'},b:{projectId:'project-b',canvasId:'canvas',nodeId:'node'}};
 new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}}).loadURL('data:text/html,ComfyUI acceptance');
});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], env, cwd: process.cwd() })
  await app.firstWindow()
  await app.evaluate(async (_electron, base) => {
    const {store,editors,a,b}=global.audit
    for(const scope of [a,b]) store.update(scope,doc=>({...doc,baseUrl:base}))
    await editors.open(a)
  }, base)
  const editor = (await app.windows()).find(p => p.url().startsWith('http://127.0.0.1:'))
  assert(editor, 'Full ComfyUI editor loaded')
  const errors = []; editor.on('pageerror', error => errors.push(error.message))
  const graph = { last_node_id:2,last_link_id:1,version:0.4,groups:[],config:{},extra:{},
    nodes:[
      {id:1,type:'EmptyImage',pos:[100,100],size:[300,160],flags:{},order:0,mode:0,inputs:[],outputs:[{name:'IMAGE',type:'IMAGE',links:[1]}],properties:{'Node name for S&R':'EmptyImage'},widgets_values:[64,64,2,0x27433a]},
      {id:2,type:'SaveImage',pos:[500,100],size:[300,300],flags:{},order:1,mode:0,inputs:[{name:'images',type:'IMAGE',link:1}],outputs:[],properties:{'Node name for S&R':'SaveImage'},widgets_values:['oxlyc/acceptance-'+path.basename(temp)]}],
    links:[[1,1,0,2,0,'IMAGE']] }
  await app.evaluate(async (_electron, graph) => { const {editors,a}=global.audit; await editors.replace(a,graph) }, graph)
  // Deliberately edit the live graph without clicking Save: Run must use this exact current state.
  await editor.evaluate(() => { window.app.graph.getNodeById(1).widgets.find(w=>w.name==='width').value=72 })
  await app.evaluate(async () => { const {editors,a}=global.audit; await editors.run(a) })
  let record
  for(let i=0;i<40;i++) {
    record = await app.evaluate(async () => { const {runs,store,a}=global.audit; await runs.refresh(a); return store.read(a) })
    if(record.runs[0]?.state === 'completed') break
    if(record.runs[0]?.state === 'failed') throw new Error(record.runs[0].error)
    await new Promise(resolve=>setTimeout(resolve,500))
  }
  assert.equal(record.runs[0]?.state,'completed', JSON.stringify(record.runs))
  assert.equal(record.runs[0].outputs.length,2,'All batch results imported')
  const jobs = await editor.evaluate(async () => (await fetch('/api/jobs')).json())
  assert.deepEqual(jobs.jobs.map(job => job.id),[record.runs[0].promptId],'Editor job history contains only this workflow')
  for(const output of record.runs[0].outputs) {
    assert(output.url?.startsWith('oxlyc-local://asset/project-a/'))
    const relative = new URL(output.url).pathname.split('/').slice(2).map(decodeURIComponent).join('/')
    const bytes = fs.readFileSync(path.join(temp,'project-a',relative))
    assert.equal(bytes.readUInt32BE(16),72,'Unsaved editor width used')
    const remote = Buffer.from(await (await fetch(base+'/view?'+new URLSearchParams({filename:output.filename,subfolder:output.subfolder,type:output.storageType}))).arrayBuffer())
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),crypto.createHash('sha256').update(remote).digest('hex'),'Original output bytes retained')
  }
  await editor.evaluate(async () => {
    const response=await fetch('/api/userdata/'+encodeURIComponent('workflows/oxlyc-isolated.json'),{method:'POST',body:JSON.stringify(window.app.graph.serialize())}); if(!response.ok) throw Error('save failed')
    await fetch('/api/settings',{method:'POST',body:JSON.stringify({'oxlyc.acceptance':true})})
  })
  await app.evaluate(async () => { const {editors,b,store}=global.audit; if(store.read(b).graph) throw Error('Cross-project draft leak'); await editors.open(b) })
  const second=(await app.windows()).find(p=>p.url().startsWith('http://127.0.0.1:')&&p!==editor)
  assert.equal(await second.evaluate(()=>window.app.graph._nodes.length),0)
  assert.equal(await second.evaluate(async()=> (await fetch('/api/userdata/'+encodeURIComponent('workflows/oxlyc-isolated.json'))).status),404)
  assert.deepEqual(await get('/settings'),settingsBefore,'MiniMax settings untouched')
  assert.deepEqual(await get('/userdata?dir=workflows&recurse=true&full_info=true').catch(()=>[]),workflowListBefore,'MiniMax workflows untouched')
  await app.evaluate(async()=>{ const {editors,a}=global.audit; const editor=await editors.open(a,false); await editor.capture(); editor.win.close() })
  await new Promise(resolve=>setTimeout(resolve,250))
  await app.evaluate(async()=>{ const {editors,a}=global.audit; await editors.open(a) })
  const reopened=(await app.windows()).find(p=>p.url().startsWith('http://127.0.0.1:')&&p!==second)
  assert.equal(await reopened.evaluate(()=>window.app.graph.getNodeById(1).widgets.find(w=>w.name==='width').value),72,'Draft restored after editor recreation')
  const uploaded = await reopened.evaluate(async source => {
    const response=await fetch('/view?'+new URLSearchParams({filename:source.filename,subfolder:source.subfolder,type:source.storageType}))
    const form=new FormData();form.set('image',new File([await response.blob()],'acceptance-input.png',{type:'image/png'}));form.set('overwrite','true')
    const result=await fetch('/upload/image',{method:'POST',body:form});if(!result.ok)throw Error('Input upload failed');return result.json()
  },record.runs[0].outputs[0])
  assert(uploaded.subfolder.startsWith('oxlyc/'),'Uploaded inputs are isolated from MiniMax existing inputs')
  const inputGraph=structuredClone(graph)
  inputGraph.nodes[0]={id:1,type:'LoadImage',pos:[100,100],size:[300,300],flags:{},order:0,mode:0,inputs:[],outputs:[{name:'IMAGE',type:'IMAGE',links:[1]},{name:'MASK',type:'MASK',links:null}],properties:{},widgets_values:[uploaded.subfolder+'/'+uploaded.name,'image']}
  await app.evaluate(async(_electron,graph)=>{const {editors,a}=global.audit;await editors.replace(a,graph);await editors.run(a)},inputGraph)
  let inputResult
  for(let i=0;i<40;i++){
    inputResult=await app.evaluate(async()=>{const {runs,store,a}=global.audit;await runs.refresh(a);return store.read(a).runs[0]})
    if(['completed','failed'].includes(inputResult.state))break
    await new Promise(resolve=>setTimeout(resolve,500))
  }
  assert.equal(inputResult.state,'completed',inputResult.error)
  assert.equal(inputResult.outputs.length,1,'Uploaded image executes through LoadImage -> SaveImage')
  fs.mkdirSync('.artifacts/comfyui-workflow',{recursive:true})
  const report={backendVersion:stats.system.comfyui_version,outputs:record.runs[0].outputs.length,promptId:record.runs[0].promptId,isolatedDirectory:temp,checks:['editor','unsaved graph execution','batch outputs','original hashes','project isolation','userdata isolation','draft recovery','scoped jobs API','isolated input upload','LoadImage execution'],pageErrors:errors}
  fs.writeFileSync('.artifacts/comfyui-workflow/acceptance.json',JSON.stringify(report,null,2))
  console.log(JSON.stringify(report,null,2))
} finally { if(app) await app.close() }
