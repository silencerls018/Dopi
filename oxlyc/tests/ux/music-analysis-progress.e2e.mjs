// Real music Electron window and production loopback transport. Synthetic model
// updates only; no account, paid generation or user's application is touched.
import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-progress-'))
const artifacts = path.resolve('.artifacts/music-analysis-progress'); mkdirSync(artifacts, { recursive: true })
const entry = path.join(temp, 'entry.cjs')
writeFileSync(entry, `const {app,ipcMain}=require('electron');
app.setPath('userData',${JSON.stringify(temp)});app.setPath('sessionData',${JSON.stringify(temp)});
app.setPath('music',${JSON.stringify(temp)});
process.env.OXLYC_SETTINGS_DIR=${JSON.stringify(temp)};
const {startQoderAgentServer}=require(${JSON.stringify(path.resolve('dist-electron/ai/qoderAgent/chatServer.js'))});
globalThis.pending=[];globalThis.received=[];
 const server=startQoderAgentServer({port:0,backendName:'WorkBuddy',resolveEntry:()=>({hostExe:'fixture',installDir:'fixture'}),getModels:()=>['fixture-model'],
 runAgent:(_e,_p,_s,onText,signal,timeout,_tools,_model,_messages,_effort,observer)=>new Promise((resolve,reject)=>{
 const call={onText,signal,timeout,observer,resolve,reject};globalThis.pending.push(call);globalThis.received.push(call);
 signal.addEventListener('abort',()=>reject(Error('已取消')),{once:true});observer.onActivity({phase:'reasoning'});
 })});
 globalThis.oxlycMusicIntegration={credentials:async()=>{const started=await server;if(!started.ok)throw Error(started.error);return {endpoint:started.handle.baseUrl+'/chat/completions',apiKey:started.handle.token,model:'workbuddy-agent',nativeVendor:'workbuddy-agent',nativeModel:'fixture-model',protocol:'openai-compatible'}}};
 ipcMain.handle('music:shared-settings',()=>({settings:{}}));ipcMain.handle('music:canvas-context',()=>({colorScheme:'dark'}));
 const originalFetch=globalThis.fetch;
 globalThis.fetch=(url,options)=>{if(new URL(url).hostname!=='127.0.0.1')throw Error('External network blocked by fixture');return originalFetch(url,options)};
 require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))});`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  const page = await app.firstWindow(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.locator('#script').fill('英雄登场，器乐配乐')
  await page.locator('#analyze').click()
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('模型正在推理'))
  assert.equal(await page.locator('#cancelAnalysis').isVisible(), true)
  assert.equal(await app.evaluate(() => globalThis.received[0].timeout), 0)
  await page.screenshot({ path: path.join(artifacts, 'reasoning.png') })
  await page.locator('#cancelAnalysis').click()
  await page.waitForFunction(() => !document.getElementById('analyze').disabled)
  assert.match(await page.locator('#status').innerText(), /已取消/)
  assert.equal(await app.evaluate(() => globalThis.received[0].signal.aborted), true)
  assert.equal(await page.locator('#cancelAnalysis').isVisible(), false)
  await app.evaluate(() => { globalThis.pending = [] })
  await page.locator('#analyze').click()
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('模型正在推理'))
  await app.evaluate(() => { const call = globalThis.pending.shift(); call.onText(JSON.stringify({ input_kind: 'brief', intent: '英雄配乐', reference_queries: [] })); call.resolve() })
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('音乐方向 ·'))
  await app.evaluate(() => { const call = globalThis.pending.shift(); call.onText(JSON.stringify({ title: '英雄配乐', beat_map: [{ start_second: 0, end_second: 60 }],
    concept_options: Array.from({ length: 3 }, (_, i) => ({ name: '方向 ' + (i + 1), fit_reason: '配合登场', search_queries: ['epic'], generation_prompt: 'Heroic orchestral music' })) })); call.resolve() })
  await page.waitForFunction(() => document.getElementById('status').textContent.includes('分析完成'))
  assert.equal(await page.locator('#cancelAnalysis').isVisible(), false)
  const trace = await page.evaluate(() => window.musicApp.workflowTrace())
  assert.equal(trace.trace.filter(step => step.status === 'received').length, 2)
  assert.equal(trace.trace.filter(step => step.status === 'received').every(step => step.firstProgressMs >= 0 && step.firstTextMs >= 0), true)
  assert.deepEqual(errors, [])
  writeFileSync(path.join(artifacts, 'result.json'), JSON.stringify({ ok: true, tests: ['real progress transport', 'cancel original request', 'two-stage analysis and save', 'phase timings'], trace: trace.trace }, null, 2))
  console.log('PASS: real Electron music progress, cancellation and two-stage completion; synthetic provider only')
} finally { await app?.close() }
