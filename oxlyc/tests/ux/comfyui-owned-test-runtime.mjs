import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// Test cleanup only. Never stops arbitrary ComfyUI/Python processes or the user's MiniMax.
export async function stopOwnedTestRuntime(root) {
  const absolute = path.resolve(root)
  assert(absolute.includes(path.join('.tmp', 'comfy-')), 'Only test runtime roots may be stopped')
  const file=path.join(absolute,'current.json')
  if(!fs.existsSync(file))return
  const record=JSON.parse(fs.readFileSync(file,'utf8'))
  assert(record.owner==='oxlyc-comfyui'&&record.root===absolute)
  const base=`http://127.0.0.1:${record.port}`
  const queue=await fetch(base+'/queue',{signal:AbortSignal.timeout(3000)}).then(r=>r.json()).catch(()=>null)
  if(!queue)return
  assert.equal(queue.queue_running.length,0);assert.equal(queue.queue_pending.length,0)
  const executable=path.join(absolute,'r',record.release,'python','python.exe')
  const script='$taskPython=$env:OXLYC_TEST_PYTHON; @(Get-CimInstance Win32_Process -Filter "name=\'python.exe\'" | Where-Object { $_.ExecutablePath -eq $taskPython } | Select-Object ProcessId,CommandLine) | ConvertTo-Json -Compress'
  const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,env:{...process.env,OXLYC_TEST_PYTHON:executable}}).trim()
  if(!raw)return
  const parsed=JSON.parse(raw), list=Array.isArray(parsed)?parsed:[parsed]
  for(const processInfo of list){
    assert(processInfo.CommandLine.includes(path.join(absolute,'data')))
    assert(processInfo.CommandLine.includes(path.join(absolute,'r',record.release,'comfyui-backend','ComfyUI','main.py')))
    process.kill(processInfo.ProcessId)
  }
}
