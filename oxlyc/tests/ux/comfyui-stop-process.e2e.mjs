// Real Windows venv process trees; synthetic HTTP server, no models or original environment edits.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require=createRequire(import.meta.url)
const {launchComfyRuntime}=require('../../dist-electron/comfyui/runtimeLauncher.js')
const {stopRuntime}=require('../../dist-electron/comfyui/runtimeStop.js')
const {probeRuntime}=require('../../dist-electron/comfyui/runtimeProcess.js')
const python=process.env.COMFYUI_STOP_TEST_PYTHON||JSON.parse(fs.readFileSync('.artifacts/comfyui-local/minimax-acceptance.json','utf8')).python
assert(fs.existsSync(python))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-stop-process-')),directory=path.join(root,'source');fs.mkdirSync(directory)
fs.writeFileSync(path.join(directory,'main.py'),`import json,sys,os
from http.server import BaseHTTPRequestHandler,HTTPServer
from pathlib import Path
Path('backend.pid').write_text(str(os.getpid()))
class Handler(BaseHTTPRequestHandler):
 def do_GET(self):
  payload={'system':{'comfyui_version':'stop-process-fixture','argv':sys.argv},'devices':[]} if self.path=='/system_stats' else {'EmptyImage':{},'SaveImage':{},'LoadImage':{}} if self.path=='/object_info' else {'queue_running':[],'queue_pending':[]}
  self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps(payload).encode())
HTTPServer(('127.0.0.1',int(sys.argv[sys.argv.index('--port')+1])),Handler).serve_forever()
`)
const specs=['one','two'].map((name,index)=>({root:path.join(root,name),directory,python,port:32220+index}))
for(const spec of specs)fs.mkdirSync(spec.root)
try{
  for(const spec of specs)spec.port=await launchComfyRuntime(spec,new AbortController().signal,()=>{})
  const firstPid=Number(fs.readFileSync(path.join(specs[0].root,'backend.pid'),'utf8'))
  assert.equal((await stopRuntime(specs[0],false)).stopped,true)
  assert(await probeRuntime('http://127.0.0.1:'+specs[1].port),'Another service sharing the exact same Python and main.py remains running')
  assert.throws(()=>process.kill(firstPid,0),'The venv backend child is gone, not only its launcher')
  assert.equal((await stopRuntime(specs[1],false)).stopped,true)
  const report={root,python,checks:['Real Windows venv parent and base-interpreter child stopped','Separate service using the same Python and main.py preserved','Both owned synthetic services cleaned up']}
  fs.writeFileSync('.artifacts/comfyui-local/stop-process-acceptance.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
}finally{
  for(const spec of specs)if(await probeRuntime('http://127.0.0.1:'+spec.port))await stopRuntime(spec,false)
}
