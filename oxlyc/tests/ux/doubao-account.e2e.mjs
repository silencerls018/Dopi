// Production settings UI/preload/IPC with isolated app data. Generation is tested separately.
import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),root=process.cwd();
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-doubao-ui-')),data=path.join(temp,'data');
const output=path.join(root,'.artifacts/doubao-validation');fs.mkdirSync(data,{recursive:true});fs.mkdirSync(output,{recursive:true});
const entry=path.join(temp,'main.cjs');
fs.writeFileSync(entry,`
const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_,w)=>{w.hide();w.webContents.setBackgroundThrottling(false)});
const base=${JSON.stringify(path.join(root,'dist-electron'))};
const off=async()=>({installed:false,loggedIn:false,enabled:false,running:false,checkState:'unavailable',message:'',model:'',models:[]});
for(const [name,fn] of [['qoder','getQoderAgentStatus'],['workbuddy','getWorkBuddyAgentStatus'],['codex','getCodexAgentStatus'],['antigravity','getAntigravityAgentStatus']])require(base+'/ai/'+name+'Agent/service.js')[fn]=off;
const runtime=require(base+'/ai/doubaoAgent/runtime.js');
runtime.discoverDoubaoLocation=async()=>({executablePath:'C:/fixture/Doubao.exe',dataDir:'C:/fixture/User Data'});
runtime.probeDoubao=async()=>({account:'isolated-ui',version:'2.32.6',models:[{id:'快速',nativeId:'0',name:'快速',isDefault:true,protocol:{key:'0',ndt:0,provider:''}},{id:'专家',nativeId:'3',name:'专家',protocol:{key:'3',ndt:3,provider:''}}]});
runtime.runDoubao=async()=>{throw Error('UI test must not generate')};
require(base+'/main.js');
`);
const env={...process.env,OXLYC_E2E:'1',OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1',OXLYC_DISABLE_CAPABILITY_CORE:'1',OXLYC_CAPABILITY_DIR:path.join(temp,'capability'),OXLYC_ELECTRON_USER_DATA_DIR:data,OXLYC_SETTINGS_DIR:data,OXLYC_PROJECTS_DIR:path.join(temp,'projects'),HERMES_HOME:path.join(temp,'hermes'),OXLYC_HERMES_PYTHON:path.join(temp,'absent-python.exe')};
delete env.ELECTRON_RUN_AS_NODE;delete env.VITE_DEV_SERVER_URL;delete env.OXLYC_DESKTOP_DEV;
const app=await electron.launch({executablePath:require('electron'),args:[entry,`--user-data-dir=${data}`],cwd:root,env});
let page;const errors=[];
try {
  page=await app.firstWindow();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));await page.waitForLoadState('domcontentloaded');
  await page.evaluate(async()=>{
    localStorage.setItem('oxlyc:locale:v1','zh-CN');localStorage.setItem('oxlyc-color-scheme','dark');
    for(const k of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1'])localStorage.setItem(k,'seen');
    await window.oxlycDesktop.projects.create({id:'doubao-account-test',name:'豆包接入验收',version:2,payload:{generationCanvas:{nodes:[],edges:[],groups:[],selectedNodeIds:[]}}});location.hash='/studio?projectId=doubao-account-test';
  });await page.reload();
  await page.getByRole('button',{name:'设置',exact:true}).click();
  const settings=page.getByRole('dialog',{name:'设置',exact:true});
  await settings.getByRole('tab',{name:'模型与服务',exact:true}).click();
  const accountTab=page.locator('[data-account-tab="doubao"]');await accountTab.click();
  const panel=page.locator('[data-account-panel="doubao"]');await panel.getByRole('button',{name:'刷新登录与模型',exact:true}).click();
  const enable=panel.getByRole('switch',{name:'启用 豆包',exact:true,includeHidden:true});await enable.waitFor({state:'attached'});
  await panel.locator('#doubao-model-select').selectOption('专家');
  await panel.locator(`label[for="${await enable.getAttribute('id')}"]`).click();await page.waitForFunction(()=>window.oxlycDesktop.doubaoAgent.status().then(s=>s.enabled&&s.running));
  assert.equal(await panel.locator('#doubao-model-select').inputValue(),'专家');
  assert.equal(await panel.getByRole('switch',{includeHidden:true}).count(),1); // Network remains managed by Doubao itself.
  assert.equal(await panel.locator('[data-native-media-settings]').count(),0);
  assert.ok((await panel.innerText()).includes('实验性'));
  const state=await page.evaluate(()=>window.oxlycDesktop.roleProfiles.textApis());
  assert.equal(state.selected,null);assert.equal(state.effective,null);
  assert.ok(state.choices.some(item=>item.vendorKey==='doubao-agent'&&item.available));
  await settings.getByText('账号已接入，请选择默认文本模型；也可以在各 BOT 中单独选择。',{exact:true}).waitFor();
  await page.screenshot({path:path.join(output,'account-settings.png')});
  await panel.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'account-panel.png')});
  await page.reload();await page.getByRole('button',{name:'设置',exact:true}).click();
  await page.getByRole('dialog',{name:'设置',exact:true}).getByRole('tab',{name:'模型与服务',exact:true}).click();await page.locator('[data-account-tab="doubao"]').click();
  await page.waitForFunction(()=>window.oxlycDesktop.doubaoAgent.status().then(s=>s.model==='专家'&&s.enabled));
  const result={passed:true,productionRenderer:true,isolatedSettings:true,models:['快速','专家'],refreshEnableModelPersist:true,defaultUnchanged:true,noGeneration:true,errors};
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'ui-result.json'),JSON.stringify(result,null,2));console.log('PASS Doubao account UI, refresh, enable, model persistence, no automatic default.');
}catch(error){if(page){await page.screenshot({path:path.join(output,'ui-failure.png')}).catch(()=>{});fs.writeFileSync(path.join(output,'ui-failure.txt'),await page.locator('body').innerText().catch(()=>''));}throw error;}
finally{await app.close();}
