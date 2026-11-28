import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export async function stopLocalTestRuntime(settings) {
  const root=path.resolve(settings)
  assert(/oxlyc-(?:local-accept|comfy-setup)-/.test(path.dirname(root))||/oxlyc-local-accept-/.test(root),'Only isolated test settings are eligible')
  const file=path.join(root,'comfyui-local.json');if(!fs.existsSync(file))return
  const binding=JSON.parse(fs.readFileSync(file,'utf8'))
  assert(path.dirname(binding.root)===path.join(root,'comfyui-local'))
  const stats=await fetch(`http://127.0.0.1:${binding.port}/system_stats`,{signal:AbortSignal.timeout(2000)}).then(r=>r.json()).catch(()=>null)
  if(!stats)return
  assert(stats.system.argv.includes(path.join(binding.root,'data')))
  const queue=await fetch(`http://127.0.0.1:${binding.port}/queue`).then(r=>r.json());assert.equal(queue.queue_running.length,0);assert.equal(queue.queue_pending.length,0)
  const script='$taskPython=$env:OXLYC_TEST_PYTHON; @(Get-CimInstance Win32_Process -Filter "name=\'python.exe\'" | Where-Object { $_.ExecutablePath -eq $taskPython } | Select-Object ProcessId,CommandLine) | ConvertTo-Json -Compress'
  const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,encoding:'utf8',env:{...process.env,OXLYC_TEST_PYTHON:binding.python}}).trim()
  if(!raw)return
  const parsed=JSON.parse(raw), list=Array.isArray(parsed)?parsed:[parsed], data=path.join(binding.root,'data')
  const owned=list.filter(item=>item.CommandLine.includes('--base-directory '+data+' ')||item.CommandLine.includes('--base-directory "'+data+'"'))
  assert.equal(owned.length,1,'Match by data directory as well as shared Python; never stop the original launcher service')
  execFileSync(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(owned[0].ProcessId),'/T','/F'],{windowsHide:true,stdio:'pipe'})
}
