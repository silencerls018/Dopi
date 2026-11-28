// Real source/Python copies only. Never start the original bundle or modify its environment.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { validateRuntimeCopy } from '../helpers/comfyuiRuntimeCopy.ts'
const require=createRequire(import.meta.url)
const {binding,root}=JSON.parse(fs.readFileSync(process.env.COMFYUI_ASSET_TEST_RECORD||'.artifacts/comfyui-local/copy-accept-location.json'))
process.env.SIMPLEAI_USERHOME=path.join(root,'data','user');process.env.SIMPLEAI_MODELS_ROOT=path.join(root,'data','models')
Object.assign(binding,require('../../dist-electron/comfyui/localRuntimePaths.js').inspectLocalRuntime(binding.directory,binding.python))
assert(root.startsWith(path.resolve('..','.tmp').replace(/\\/g,'/'))||path.resolve(root).startsWith(path.resolve('..','.tmp')+path.sep),'Test-owned root required')
const copy=JSON.parse(fs.readFileSync(path.join(root,'copy-result.json')))
assert(copy.directory.startsWith(path.join(root,'copies')))
const {auditRuntimeDependencies}=require('../../dist-electron/comfyui/localRuntimeDependencies.js')
const {validateLocalPython,writeSharedModelPaths}=require('../../dist-electron/comfyui/localRuntime.js')
const {launchComfyRuntime}=require('../../dist-electron/comfyui/runtimeLauncher.js')
const {runtimeWorkflowSources}=require('../../dist-electron/comfyui/workflowLibrary.js')
const {rememberRuntimeRoot}=require('../../dist-electron/comfyui/runtimeServices.js')
const {ComfyRuntimeManager}=require('../../dist-electron/comfyui/runtimeManager.js')
const signal=new AbortController().signal,settings=path.join(root,'settings');fs.mkdirSync(settings,{recursive:true})
const manager=new ComfyRuntimeManager(settings,path.join(root,'unused'))
function digest(directory){const h=crypto.createHash('sha256');function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){if(e.name==='.git')continue;const file=path.join(dir,e.name);if(e.isSymbolicLink()){h.update(file+fs.readlinkSync(file));continue}if(e.isDirectory())walk(file);else{const s=fs.statSync(file);h.update(file+':'+s.size+':'+s.mtimeMs)}}}walk(directory);return h.digest('hex')}
const output=path.resolve('.artifacts/comfyui-local'),baseline=JSON.parse(fs.readFileSync(path.join(root,'baseline.json')))
let base
try{
 await validateRuntimeCopy(copy,root,signal)
 const audit=await auditRuntimeDependencies(copy,root,signal);fs.writeFileSync(path.join(output,'assets-dependencies.json'),JSON.stringify(audit,null,2));assert.equal(audit.issues.length,0,JSON.stringify(audit))
 const {help}=await validateLocalPython(copy.directory,copy.python,root,signal)
 const modelConfig=writeSharedModelPaths({...binding,customNodePaths:copy.customNodePaths})
 const spec={root,directory:copy.directory,python:copy.python,sourceDirectory:binding.directory,sourcePython:binding.python,port:28220,database:help.includes('--database-url'),extraArgs:['--cpu','--extra-model-paths-config',modelConfig]}
 const port=await launchComfyRuntime(spec,signal,state=>fs.writeFileSync(path.join(output,'assets-live-progress.json'),JSON.stringify(state)))
 base=`http://127.0.0.1:${port}`;rememberRuntimeRoot(settings,root)
 const info=await fetch(base+'/object_info').then(r=>r.json()),extensions=await fetch(base+'/extensions').then(r=>r.json())
 const nodes=['Krea2OstrisEditModelPatch','NO8DABPreview']
 for(const name of nodes)assert(info[name],`Missing screenshot node: ${name}`)
 assert(Object.keys(info).some(name=>/DetailDaemon/i.test(name)),'Detail Daemon registration')
 assert(Object.keys(info).some(name=>/^easy /.test(name)),'Easy Use registration')
 const rgthree=extensions.filter(name=>/rgthree/i.test(name));assert(rgthree.length,'rgthree frontend extension')
 for(const name of rgthree)assert((await fetch(base+name)).ok,'Load extension '+name)
 const old=await fetch('http://127.0.0.1:28188/object_info').then(r=>r.json())
 for(const [node,field]of [['CheckpointLoaderSimple','ckpt_name'],['UNETLoader','unet_name'],['CLIPLoader','clip_name'],['VAELoader','vae_name'],['LoraLoader','lora_name']]){
   const before=old[node]?.input?.required?.[field]?.[0]||[],after=info[node]?.input?.required?.[field]?.[0]||[]
   for(const name of before)assert(after.includes(name),`${node} lost existing model ${name}`)
 }
 assert(runtimeWorkflowSources({...spec,port}).length,'Original workflow libraries remain discoverable')
 const prompt={'1':{class_type:'EmptyImage',inputs:{width:64,height:64,batch_size:1,color:0x14352a}},'2':{class_type:'SaveImage',inputs:{images:['1',0],filename_prefix:'isolated-plugins'}}}
 const queued=await fetch(base+'/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})}).then(r=>r.json());assert(queued.prompt_id,JSON.stringify(queued))
 let history;for(let i=0;i<60;i++){history=(await fetch(base+'/history/'+queued.prompt_id).then(r=>r.json()))[queued.prompt_id];if(history)break;await new Promise(resolve=>setTimeout(resolve,500))}
 assert.equal(history?.status?.status_str,'success')
 const inspection=await manager.inspect(undefined,[],false);assert.equal(inspection.services[0].directory,binding.directory);assert.equal(inspection.services[0].canStop,true)
 assert.equal(digest(binding.directory),baseline.core,'Original core/plugins/workflow metadata unchanged')
 assert.equal(digest(path.dirname(binding.python)),baseline.python,'Original Python metadata unchanged')
 for(const [folder,value]of baseline.models)assert.equal(digest(folder),value,'Original model metadata unchanged')
 const report={root,settings,base,source:binding.directory,copy,nodes:Object.keys(info).length,extensions:extensions.length,checks:['Screenshot nodes registered','rgthree extensions served','Previously listed models retained','Original workflow library provenance','Real model-free output','Source Python/core/models metadata unchanged','Owned stop identity'],keepRunning:process.env.COMFYUI_ASSET_KEEP_RUNNING==='1'}
 fs.writeFileSync(path.join(output,'assets-live-acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}finally{if(base&&process.env.COMFYUI_ASSET_KEEP_RUNNING!=='1')assert((await manager.stop(base)).stopped)}
