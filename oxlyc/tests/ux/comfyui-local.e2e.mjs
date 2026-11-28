// Reuse an existing directory/Python directly. No launcher, download, pip or account token.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
const require=createRequire(import.meta.url)
const {ComfyRuntimeManager}=require('../../dist-electron/comfyui/runtimeManager.js')
const {inspectLocalRuntime}=require('../../dist-electron/comfyui/localRuntimePaths.js')
const {discoverExistingRuntimes}=require('../../dist-electron/comfyui/runtimeDiscovery.js')
const {readLocalBinding}=require('../../dist-electron/comfyui/localRuntime.js')
const selected=process.env.COMFYUI_LOCAL_TEST_PATH||(await discoverExistingRuntimes()).find(item=>item.layout==='MiniMax 后端')?.directory
assert(selected,'Set COMFYUI_LOCAL_TEST_PATH to an existing installation')
const candidate=inspectLocalRuntime(selected,process.env.COMFYUI_LOCAL_TEST_PYTHON)
assert(candidate.python,'A complete existing Python environment is required')
const isMiniMax=candidate.layout==='MiniMax 后端'
if(isMiniMax){
  const running=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','@(Get-Process -Name "MiniMax Design" -ErrorAction SilentlyContinue).Count'],{encoding:'utf8',windowsHide:true}).trim()
  assert.equal(running,'0','Close MiniMax before this acceptance test; the test will not close it for you')
}
const settings=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-local-accept-'))
const artifact=path.resolve('.artifacts/comfyui-local');fs.mkdirSync(artifact,{recursive:true})
function digestTree(directory,contents=false){
  const hash=crypto.createHash('sha256')
  const scan=folder=>{for(const item of fs.readdirSync(folder,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    if(item.name==='.git')continue
    const file=path.join(folder,item.name);if(item.isSymbolicLink()){hash.update(path.relative(directory,file)+fs.readlinkSync(file));continue}
    if(item.isDirectory())scan(file);else{const stat=fs.statSync(file);hash.update(path.relative(directory,file)+':'+stat.size+':'+stat.mtimeMs);if(contents)hash.update(fs.readFileSync(file))}
  }};scan(directory);return hash.digest('hex')
}
const pythonRoot=path.basename(path.dirname(candidate.python)).toLowerCase()==='scripts'?path.dirname(path.dirname(candidate.python)):path.dirname(candidate.python)
const before={source:digestTree(candidate.directory,true),python:digestTree(pythonRoot),models:candidate.models.map(dir=>[dir,digestTree(dir)])}
const manager=new ComfyRuntimeManager(settings,path.join(settings,'unused-install'))
manager.useLocal({directory:selected,python:process.env.COMFYUI_LOCAL_TEST_PYTHON,mode:process.env.COMFYUI_LOCAL_TEST_MODE||'auto'})
const timer=setInterval(()=>fs.writeFileSync(path.join(artifact,'progress.json'),JSON.stringify(manager.state(),null,2)),1000)
try{
  const state=await manager.settled();assert.equal(state.phase,'ready',state.message)
  const binding=readLocalBinding(settings);assert(binding);assert.equal(binding.directory,candidate.directory);assert.equal(binding.python,candidate.python)
  const base=state.baseUrl,stats=await fetch(base+'/system_stats').then(r=>r.json())
  assert(stats.system.argv.includes(path.join(binding.root,'data')))
  assert(!stats.system.argv.includes('--enable-manager'))
  const prompt={ '1':{class_type:'EmptyImage',inputs:{width:64,height:64,batch_size:2,color:0x14352a}},'2':{class_type:'SaveImage',inputs:{images:['1',0],filename_prefix:'local-directory-acceptance'}} }
  const submitted=await fetch(base+'/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})}).then(r=>r.json());assert(submitted.prompt_id,JSON.stringify(submitted))
  let history
  for(let i=0;i<80;i++){history=(await fetch(base+'/history/'+submitted.prompt_id).then(r=>r.json()))[submitted.prompt_id];if(history)break;await new Promise(resolve=>setTimeout(resolve,500))}
  assert.equal(history?.status?.status_str,'success',JSON.stringify(history));assert.equal(history.outputs['2'].images.length,2)
  for(const image of history.outputs['2'].images)assert(fs.existsSync(path.join(binding.root,'data','output',image.subfolder,image.filename)))
  assert.equal(digestTree(candidate.directory,true),before.source,'Source files and bytecode unchanged')
  assert.equal(digestTree(pythonRoot),before.python,'Original Python environment unchanged')
  for(const [dir,digest]of before.models)assert.equal(digestTree(dir),digest,'Original models unchanged')
  const restored=new ComfyRuntimeManager(settings,path.join(settings,'unused-install'));restored.useLocal();assert.equal((await restored.settled()).baseUrl,base)
  const report={settings,source:candidate.directory,python:candidate.python,data:binding.root,base,backend:stats.system.comfyui_version,miniMaxClosed:isMiniMax,
    checks:['Existing source and Python reused directly','Original launcher not started','No download or pip installation','Two real model-free outputs in Oxlyc data','Source hash and Python/model metadata unchanged','Saved local selection restores and reuses process']}
  fs.writeFileSync(path.join(artifact,isMiniMax?'minimax-acceptance.json':'generic-acceptance.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}finally{clearInterval(timer)}
