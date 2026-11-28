// Isolated Electron/preload/renderer test. Official installation and sign-in are
// simulated at the IPC boundary; this never touches real accounts or software.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url), root = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-cli-setup-ui-'));
const data = path.join(temp, 'data'); fs.mkdirSync(data);
const entry = path.join(temp, 'main.cjs');
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};
app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
global.__cliCalls=[];global.__cliStates={};global.__failQoder=true;
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 const match=channel.match(/^oxlyc:(qoder|workbuddy|codex|antigravity|doubao)-agent:(.+)$/);
 if(match){const [,id,action]=match;const state=global.__cliStates[id]||={installed:false,loggedIn:false,enabled:false,running:false,models:['auto'],model:'auto',checkState:'unavailable'};
  if(action==='status')return {...state};
  if(action==='models')return {ok:true,status:{...state}};
  global.__cliCalls.push({id,action});
  if(action==='login'){
   await new Promise(resolve=>setTimeout(resolve,300));
   if(id==='qoder'&&global.__failQoder){global.__failQoder=false;return {ok:false,error:'fixture official download failed'}};
   Object.assign(state,{installed:true,loggedIn:true,checkState:'ready'});return {ok:true,status:{...state}};
  }
  if(action==='set-enabled'){const enabled=args[1]?.enabled===true;Object.assign(state,{enabled,running:enabled});return {ok:true,status:{...state}}}
 }
 if(channel==='oxlyc:native-media:status')return {provider:args[1],version:'',capabilities:[]};
 return listener(...args);
});
require(${JSON.stringify(path.join(root,'dist-electron/main.js'))});
`);
const env={...process.env,OXLYC_E2E:'1',OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1',OXLYC_DISABLE_CAPABILITY_CORE:'1',
 OXLYC_ELECTRON_USER_DATA_DIR:data,OXLYC_SETTINGS_DIR:data,OXLYC_PROJECTS_DIR:path.join(temp,'projects'),
 HERMES_HOME:path.join(temp,'hermes'),OXLYC_HERMES_PYTHON:path.join(temp,'missing.exe')};
delete env.ELECTRON_RUN_AS_NODE;delete env.VITE_DEV_SERVER_URL;delete env.OXLYC_DESKTOP_DEV;
let app;
try{
 app=await electron.launch({executablePath:require('electron'),args:[entry,`--user-data-dir=${data}`],cwd:root,env,timeout:60000});
 const page=await app.firstWindow();page.setDefaultTimeout(30000);await page.waitForLoadState('domcontentloaded');
 await page.evaluate(()=>window.oxlycDesktop.projects.create({name:'自动安装入口验证'}));
 await page.evaluate(()=>{localStorage.setItem('oxlyc:locale:v1','zh-CN');for(const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1'])localStorage.setItem(key,'seen');location.hash='/studio'});
 await page.reload();await page.getByRole('button',{name:'设置',exact:true}).click();
 await page.getByRole('tab',{name:'模型与服务',exact:true}).click();await page.getByRole('tab',{name:'账号登录',exact:true}).click();
 assert.deepEqual(await app.evaluate(()=>global.__cliCalls),[],'Reading settings must not install or sign in');
 for(const [id,name] of [['workbuddy','WorkBuddy'],['qoder','Qoder'],['codex','Codex'],['antigravity','Antigravity']]){
  await page.locator('[data-account-login-settings]').getByRole('tab',{name,exact:true}).click();
  const panel=page.locator(`[data-account-panel="${id}"]`),toggle=panel.getByRole('switch').first();
  const clickToggle=async()=>{const inputId=await toggle.getAttribute('id');await panel.locator(`label[for="${inputId}"]`).click()};
  await panel.getByRole('button',{name:'安装并登录',exact:true}).waitFor();
  await clickToggle();
  if(id==='qoder'){
   await panel.getByText('fixture official download failed',{exact:true}).waitFor();
   assert.equal(await toggle.isChecked(),false);
   await clickToggle();
  }
  await page.waitForFunction(id=>{const el=document.querySelector(`[data-account-panel="${id}"] input[role="switch"]`);return el?.checked&&!el.disabled},id);
  const installed=await app.evaluate((_,id)=>global.__cliStates[id],id);assert.equal(installed.running,true);
  await clickToggle();await page.waitForFunction(id=>!globalThis.document.querySelector(`[data-account-panel="${id}"] input[role="switch"]`)?.disabled,id);
  await clickToggle();await page.waitForFunction(id=>!globalThis.document.querySelector(`[data-account-panel="${id}"] input[role="switch"]`)?.disabled,id);
  const calls=await app.evaluate((_,id)=>global.__cliCalls.filter(call=>call.id===id),id);
  assert.equal(calls.filter(call=>call.action==='login').length,id==='qoder'?2:1,'Existing installation/sign-in must be reused');
 }
 await page.locator('[data-account-login-settings]').getByRole('tab',{name:'豆包',exact:true}).click();
 assert.equal(await page.locator('[data-account-panel="doubao"]').getByRole('button',{name:'安装并登录',exact:true}).count(),0);
 const output=path.join(root,'.artifacts/native-cli-install-20261110');fs.mkdirSync(output,{recursive:true});
 await page.screenshot({path:path.join(output,'setup-ui.png')});
 console.log(JSON.stringify({passed:true,providers:4,retry:true,reused:true,readOnlyDetection:true}));
}finally{
 if(app)await app.close();
 if(path.dirname(path.resolve(temp))!==path.resolve(os.tmpdir()))throw new Error('Unexpected test root');
 fs.rmSync(temp,{recursive:true,force:true});
}
