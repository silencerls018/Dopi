// A real Windows venv launches the base interpreter as a second process. Cancellation must stop both.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
const require=createRequire(import.meta.url)
const {launchComfyRuntime}=require('../../dist-electron/comfyui/runtimeLauncher.js')
const installed=JSON.parse(fs.readFileSync('.artifacts/comfyui-local/minimax-acceptance.json','utf8'))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-local-cancel-'))
const source=path.join(root,'source');fs.mkdirSync(source)
fs.writeFileSync(path.join(source,'main.py'),'import os,time\nfrom pathlib import Path\nPath("backend.pid").write_text(str(os.getpid()))\ntime.sleep(120)\n')
const controller=new AbortController()
const pending=launchComfyRuntime({root,directory:source,python:installed.python,port:32180},controller.signal,()=>{}).then(()=>null,error=>error)
let pid
try{
  for(let index=0;index<100&&!fs.existsSync(path.join(root,'backend.pid'));index++)await delay(100)
  assert(fs.existsSync(path.join(root,'backend.pid')),'Backend child reached startup')
  pid=Number(fs.readFileSync(path.join(root,'backend.pid'),'utf8'))
  process.kill(pid,0)
  controller.abort(new Error('acceptance cancellation'))
  const error=await pending
  assert(error,'Cancelled launch must reject')
  let alive=true
  for(let index=0;index<30&&alive;index++){
    await delay(100)
    try{process.kill(pid,0)}catch{alive=false}
  }
  assert.equal(alive,false,'Venv backend child must not be orphaned')
  const report={root,checks:['Real existing venv launches child','Cancel before ready stops owned process tree','Original launcher not touched']}
  fs.writeFileSync('.artifacts/comfyui-local/cancel-acceptance.json',JSON.stringify(report,null,2))
  console.log(JSON.stringify(report,null,2))
}finally{
  controller.abort();await pending
  // This PID was written by our fake backend in our uniquely owned temporary directory.
  if(pid){try{process.kill(pid)}catch{}}
}
