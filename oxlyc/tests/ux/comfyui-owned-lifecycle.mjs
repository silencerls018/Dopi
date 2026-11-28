// Isolated real Electron -> selected Python -> controlled HTTP service. No GPU/model work.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), repo = process.cwd(), python = process.argv[2]
assert(python && path.isAbsolute(python))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-owned-lifecycle-'))
const settings = path.join(root, 'settings'), runtime = path.join(settings, 'comfyui-local', 'e'.repeat(20)), directory = path.join(root, 'ComfyUI')
fs.mkdirSync(directory, { recursive: true }); fs.mkdirSync(runtime, { recursive: true })
fs.writeFileSync(path.join(directory, 'main.py'), `import sys,json,ctypes,argparse
from http.server import BaseHTTPRequestHandler,HTTPServer
p=argparse.ArgumentParser(); p.add_argument('--port',type=int); args,_=p.parse_known_args()
class Handler(BaseHTTPRequestHandler):
 def do_GET(self):
  route=self.path
  value={'system':{'comfyui_version':'lifecycle-fixture','argv':sys.argv},'devices':[],'console':ctypes.windll.kernel32.GetConsoleWindow()} if route=='/system_stats' else ({'EmptyImage':{},'LoadImage':{},'SaveImage':{}} if route=='/object_info' else ({'queue_running':[[0,'fixture-running',{},{}]],'queue_pending':[]} if route=='/queue' else {}))
  self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(json.dumps(value).encode())
HTTPServer(('127.0.0.1',args.port),Handler).serve_forever()
`)
const entry = path.join(root, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow}=require('electron');app.setPath('userData',${JSON.stringify(path.join(root, 'user'))});
app.whenReady().then(async()=>{
 const {launchComfyRuntime}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/runtimeLauncher.js'))});
 const {ComfyRuntimeManager}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/runtimeManager.js'))});
 const {WorkflowStore}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/workflowStore.js'))});
 const {WorkflowRuns}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/workflowRuns.js'))});
 const {WorkflowEditors,registerWorkflowEditorQuit}=require(${JSON.stringify(path.join(repo, 'dist-electron/comfyui/workflowEditor.js'))});
 const manager=new ComfyRuntimeManager(${JSON.stringify(settings)},${JSON.stringify(runtime)});
 const store=new WorkflowStore(()=>${JSON.stringify(root)}),runs=new WorkflowRuns(store,()=>${JSON.stringify(root)}),editors=new WorkflowEditors(store,runs);
 registerWorkflowEditorQuit(editors,()=>true,()=>manager.shutdown());
 let port;
 const receipt=${JSON.stringify(path.join(runtime, 'runtime-process.json'))};
 if(require('fs').existsSync(receipt)) {
   const saved=JSON.parse(require('fs').readFileSync(receipt,'utf8'));
   const address=await manager.resumeKnownService('http://127.0.0.1:'+saved.port);
   if(!address)throw Error('Known environment did not restart');port=Number(new URL(address).port);
 } else port=await launchComfyRuntime({root:${JSON.stringify(runtime)},directory:${JSON.stringify(directory)},python:${JSON.stringify(python)},port:29680},new AbortController().signal,()=>{});
 global.fixture={port};const win=new BrowserWindow({show:false});await win.loadURL('data:text/html,Owned lifecycle fixture');
});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app, base
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: repo, env })
  await app.firstWindow(); const port = await app.evaluate(() => global.fixture.port); base = `http://127.0.0.1:${port}`
  const stats = await fetch(base + '/system_stats').then(r => r.json()); assert.equal(stats.console, 0)
  assert.equal((await fetch(base + '/queue').then(r => r.json())).queue_running.length, 1)
  // Closing a work surface is covered in the native frontend test; this explicitly quits the whole app.
  const exited = app.waitForEvent('close', { timeout: 45000 })
  await app.evaluate(({ app }) => { app.quit() }).catch(() => {})
  await exited
  await assert.rejects(fetch(base + '/system_stats', { signal: AbortSignal.timeout(1500) }))
  assert(fs.existsSync(path.join(runtime, 'backend.log'))); assert(fs.existsSync(path.join(directory, 'main.py')))
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: repo, env })
  await app.firstWindow(); const nextPort = await app.evaluate(() => global.fixture.port)
  const resumed = await fetch(`http://127.0.0.1:${nextPort}/system_stats`).then(r => r.json()); assert.equal(resumed.console, 0)
  const closed = app.waitForEvent('close', { timeout: 45000 }); await app.evaluate(({ app }) => { app.quit() }).catch(() => {}); await closed
  await assert.rejects(fetch(`http://127.0.0.1:${nextPort}/system_stats`, { signal: AbortSignal.timeout(1500) }))
  console.log(JSON.stringify({ passed: true, console: 0, runningJobStoppedOnAppQuit: true, knownEnvironmentResumedWithoutScan: true, runtimeFilesRetained: true, root }))
} finally {
  if (app) await app.close().catch(() => {})
}
