// Stop only the isolated acceptance runtime, occupy its old port, and verify restart/data preservation.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
const require=createRequire(import.meta.url)
const {ComfyRuntimeManager}=require('../../dist-electron/comfyui/runtimeManager.js')
const report=JSON.parse(fs.readFileSync('.artifacts/comfyui-install/acceptance.json','utf8'))
const manager=new ComfyRuntimeManager(report.settings,report.root)
let record=manager.installed()
assert(record&&record.root===report.root&&record.root.includes(path.join('.tmp','comfy-fresh-')))
manager.start();const initial=await manager.settled();assert.equal(initial.phase,'ready',initial.message)
record=manager.installed()
const oldBase=`http://127.0.0.1:${record.port}`
const queue=await fetch(oldBase+'/queue').then(r=>r.json())
assert.equal(queue.queue_running.length,0);assert.equal(queue.queue_pending.length,0)
const expectedPython=path.join(record.root,'r',record.release,'python','python.exe')
const script='$taskPython=$env:OXLYC_TEST_PYTHON; Get-CimInstance Win32_Process -Filter "name=\'python.exe\'" | Where-Object { $_.ExecutablePath -eq $taskPython } | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress'
const processes=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,env:{...process.env,OXLYC_TEST_PYTHON:expectedPython}}))
const list=Array.isArray(processes)?processes:[processes]
assert.equal(list.length,1);assert(list[0].CommandLine.includes(path.join(record.root,'data')))
const sentinel=path.join(record.root,'data','models','oxlyc-acceptance-preserve.txt')
fs.writeFileSync(sentinel,'original-model-data-sentinel')
const outputs=fs.readdirSync(path.join(record.root,'data','output'))
process.kill(list[0].ProcessId)
await new Promise(resolve=>setTimeout(resolve,1200))
const occupied=http.createServer((_req,res)=>{res.writeHead(503);res.end('another service')})
await new Promise((resolve,reject)=>{occupied.once('error',reject);occupied.listen(record.port,'127.0.0.1',resolve)})
try{
  manager.start();const state=await manager.settled()
  assert.equal(state.phase,'ready',state.message)
  assert.notEqual(state.baseUrl,oldBase)
  assert.equal(fs.readFileSync(sentinel,'utf8'),'original-model-data-sentinel')
  assert.deepEqual(fs.readdirSync(path.join(record.root,'data','output')),outputs)
  assert.equal((await fetch(oldBase)).status,503,'Other service on occupied port is untouched')
  const next={root:record.root,base:state.baseUrl,checks:['Stopped only isolated test Python','Port conflict chooses free port','Existing models and outputs preserved','Managed runtime restarts from saved installation']}
  fs.writeFileSync('.artifacts/comfyui-install/restart-acceptance.json',JSON.stringify(next,null,2));console.log(JSON.stringify(next,null,2))
}finally{await new Promise(resolve=>occupied.close(resolve))}
