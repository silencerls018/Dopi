// Public IPC timings with real native catalogs and isolated user preferences; no inference.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-settings-latency-'))
const userData = path.join(temp, 'data'), output = path.join(root, '.artifacts/native-settings-latency')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const mode = process.env.OXLYC_LATENCY_MODE || 'after', entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow,ipcMain}=require('electron');app.setAppPath(${JSON.stringify(root)});
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
BrowserWindow.prototype.show=function(){this.setBounds({x:-12000,y:-12000,width:1500,height:1000});this.showInactive()};BrowserWindow.prototype.maximize=function(){};
for(const id of ['workbuddy','codex']){const s=require(${JSON.stringify(root)}+'/dist-electron/ai/'+id+'Agent/service.js'),key=id==='codex'?'setCodexAgentEnabled':'setWorkBuddyAgentEnabled',fn=s[key];s[key]=enabled=>fn(enabled,{port:0})}
let codexWrites=0;const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async (...args)=>{
 if(${JSON.stringify(mode)}==='after'&&((channel==='oxlyc:codex-agent:configure'&&[3,4].includes(++codexWrites))||channel==='oxlyc:codex-agent:set-enabled'))await new Promise(resolve=>setTimeout(resolve,600));
 if(${JSON.stringify(mode)}==='after'&&channel==='oxlyc:codex-agent:configure'&&codexWrites===4)return {ok:false,error:'验证：保存失败'};
 if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return {installed:false,loggedIn:false};
 if(channel==='oxlyc:capability:mcp-info-async')return {tokenReady:false,rpcRunning:false,server:{command:'',args:[]},clients:{claude:{installed:false},codex:{installed:false},cursor:{installed:false}}};
 return listener(...args);
});
require(${JSON.stringify(root)}+'/dist-electron/main.js');
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp,'projects'),
  HERMES_HOME: path.join(temp,'hermes'), OXLYC_HERMES_PYTHON: path.join(temp,'missing-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({executablePath:require('electron'),args:[entry,`--user-data-dir=${userData}`],cwd:root,env,timeout:60000})
const child = app.process()
try {
 const page=await app.firstWindow();page.setDefaultTimeout(45000);await page.waitForLoadState('domcontentloaded')
 const rows=await page.evaluate(async () => {
  const result=[]
  for(const id of ['qoder','workbuddy','codex']){
   const api=window.oxlycDesktop[id+'Agent'],status=await api.status(true)
   if(!status.loggedIn)throw new Error(id+' login unavailable')
   if(id==='codex'){const loaded=await api.models(true);if(!loaded.ok)throw new Error('Codex catalog unavailable')}
   for(const [action,input] of [['model',{model:id==='codex'?'gpt-6-luna':id==='qoder'?'Auto':'auto'}],['reasoning',{reasoningEffort:'low'}]]){
    const start=performance.now(),saved=await api.configure(input),elapsedMs=performance.now()-start
    if(!saved.ok)throw new Error(id+' configuration rejected')
    result.push({provider:id,action,elapsedMs,selection:saved.status?.model,reasoningEffort:saved.status?.reasoningEffort})
   }
  }
  return result
 })
 let responsiveness
 if(mode==='after'){
  await page.evaluate(()=>window.oxlycDesktop.projects.create({name:'设置响应验证'}))
  await page.evaluate(()=>{localStorage.setItem('oxlyc:locale:v1','zh-CN');for(const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1'])localStorage.setItem(key,'seen');location.hash='/studio'})
  await page.reload();await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('tab',{name:'AI 与模型',exact:true}).click()
  const accounts=page.locator('[data-account-login-settings]');await accounts.getByRole('tab',{name:'Codex',exact:true}).click()
  await page.waitForFunction(()=>!document.getElementById('codex-model-select').disabled)
  const card=accounts.locator('[data-account-panel="codex"]'),select=card.locator('#codex-model-select')
  const previous=await select.inputValue(),next=await select.locator('option').evaluateAll((options,old)=>options.find(option=>option.value&&option.value!==old)?.value,previous)
  await page.evaluate(()=>{window.latencyFrames=[];let last=performance.now();window.latencyRecording=true;const tick=now=>{window.latencyFrames.push(now-last);last=now;if(window.latencyRecording)requestAnimationFrame(tick)};requestAnimationFrame(tick)})
  await select.selectOption(next)
  assert.equal(await select.inputValue(),next,'The new choice appears while its response is still pending')
  await card.getByText('正在保存，下一次调用生效…',{exact:true}).waitFor()
  const start=Date.now();await accounts.getByRole('tab',{name:'WorkBuddy',exact:true}).click();await accounts.getByRole('tab',{name:'Codex',exact:true}).click()
  const navigationMs=Date.now()-start
  await card.getByText('已保存，下一次调用生效。',{exact:true}).waitFor()
  const effort=card.locator('#codex-reasoning-select'),previousEffort=await effort.inputValue()
  const changedEffort=await effort.locator('option').evaluateAll((options,old)=>options.find(option=>option.value&&option.value!==old)?.value,previousEffort)
  await effort.selectOption(changedEffort)
  assert.equal(await effort.inputValue(),changedEffort)
  await card.getByText('验证：保存失败',{exact:true}).waitFor()
  await page.waitForFunction(()=>!document.getElementById('codex-reasoning-select').disabled)
  assert.equal(await effort.inputValue(),previousEffort,'A rejected save restores the previous confirmed setting')
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('正在启用',{exact:true}).waitFor();await card.getByRole('progressbar',{name:'正在启用',exact:true}).waitFor()
  assert.equal(await card.getByRole('switch').isChecked(),true,'The switch reacts immediately, before native startup completes')
  await card.getByText('已开启并监听',{exact:true}).waitFor()
  const frames=await page.evaluate(()=>{window.latencyRecording=false;return window.latencyFrames})
  assert(frames.length>10&&Math.max(...frames)<250,'The renderer continues rendering while background work is pending')
  responsiveness={immediateModelFeedback:true,navigationMs,frameCount:frames.length,maxFrameGapMs:Math.max(...frames),enableProgress:true,rejectedSaveRestoresSelection:true,delayedResponseMs:600}
 }
 fs.writeFileSync(path.join(output,mode+'.json'),JSON.stringify({mode,rows,generationRequests:0,responsiveness},null,2))
 console.log(JSON.stringify(rows,null,2))
 if(mode==='after'){
  const baselinePath=path.join(output,'before.json')
  if(fs.existsSync(baselinePath))for(const row of rows){const before=JSON.parse(fs.readFileSync(baselinePath,'utf8')).rows.find(old=>old.provider===row.provider&&old.action===row.action);assert(row.elapsedMs<before.elapsedMs/2,'Repeated native detection should be removed: '+row.provider+' '+row.action)}
 }
}catch(error){console.error(error);process.exitCode=1}
finally{await Promise.race([app.close().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,8000))]);if(child.exitCode===null)child.kill();process.exit(process.exitCode||0)}
