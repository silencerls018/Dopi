// Real Electron IPC + Hermes, isolated files, with an explicitly unavailable model.
import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),root=process.cwd();
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-offline-model-'));
const output=path.join(root,'.artifacts/doubao-validation');
const settings=path.join(temp,'settings');fs.mkdirSync(settings,{recursive:true});
const requests=[];
const server=http.createServer((req,res)=>{requests.push(req.url);res.writeHead(503);res.end('Offline fixture');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const endpoint=`http://127.0.0.1:${server.address().port}/v1`;
fs.writeFileSync(path.join(settings,'model-catalog.json'),JSON.stringify({version:8,
 vendors:[{key:'offline-fixture',name:'Offline model',enabled:false,authType:'none',providerKind:'openai-compatible',baseUrlHint:endpoint}],
 models:[{vendorKey:'offline-fixture',modelKey:'saved-model',kind:'text',enabled:false}],apiKeysByVendor:{},mappings:[],
 defaultTextModel:{vendorKey:'offline-fixture',modelKey:'saved-model'},defaultTextModelSource:'user',botModelRevision:1}));
const entry=path.join(temp,'main.cjs');
fs.writeFileSync(entry,`const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_,w)=>w.hide());globalThis.__offlineRequire=require;require(${JSON.stringify(path.join(root,'dist-electron/main.js'))});`);
const deployment=JSON.parse(fs.readFileSync(path.join(root,'../.runtime/hermes-deployment.json'),'utf8'));
const env={...process.env,OXLYC_E2E:'1',OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1',OXLYC_DISABLE_CAPABILITY_CORE:'1',OXLYC_CAPABILITY_DIR:path.join(temp,'capability'),
 OXLYC_ELECTRON_USER_DATA_DIR:path.join(temp,'user-data'),OXLYC_SETTINGS_DIR:settings,OXLYC_PROJECTS_DIR:path.join(temp,'projects'),
 HERMES_HOME:path.join(temp,'hermes'),OXLYC_HERMES_PROFILE:'oxlyc',
 OXLYC_HERMES_PYTHON:path.resolve(root,'../.runtime',deployment.venvDirectory,'Scripts/python.exe'),
 OXLYC_HERMES_SOURCE_DIR:path.resolve(root,'../.runtime/hermes-agent-sources',deployment.sha)};
delete env.ELECTRON_RUN_AS_NODE;delete env.VITE_DEV_SERVER_URL;delete env.OXLYC_DESKTOP_DEV;
let app;
try{
 app=await electron.launch({executablePath:require('electron'),args:[entry],cwd:root,env});
 const page=await app.firstWindow();await page.waitForLoadState('domcontentloaded');
 await page.evaluate(()=>window.oxlycDesktop.projects.create({id:'offline-regression',name:'Offline regression',payload:{}}));
 const directory=await app.evaluate((_electron,root)=>globalThis.__offlineRequire(root+'/dist-electron/projects/repository.js').projectDirById('offline-regression'),root);
 const home=path.join(directory,'.oxlyc/hermes-bots-native');fs.mkdirSync(home,{recursive:true});
 const choice=JSON.stringify({version:1,source:'global',vendorKey:'offline-fixture',modelKey:'saved-model',globalRevision:1,selectionId:'retained-selection'});
 fs.writeFileSync(path.join(home,'.oxlyc-bot-model-selection.json'),choice);
 fs.writeFileSync(path.join(home,'config.yaml'),`model:\n  default: saved-model\n  provider: custom\n  base_url: ${endpoint}\n`);
 fs.writeFileSync(path.join(home,'.env'),'OPENAI_API_KEY=offline-fixture\n');
 const call=async(method,params={})=>{
  const result=await page.evaluate(({method,params})=>window.oxlycDesktop.bots.desktop('offline-regression',{kind:'rpc',profile:'default',method,params,timeoutMs:60000}),{method,params});
  if(result?.__oxlycRpcError)throw Error(result.__oxlycRpcError.message);
  return result;
 };
 await call('profiles.list');
 const session=await call('session.create');assert.ok(session.session_id);
 const history=await call('session.list');
 await call('session.resume',{session_id:session.session_id});
 await assert.rejects(call('prompt.submit',{session_id:session.session_id,text:'This must not reach a model.'}),/机器人默认模型当前不可用/);
 assert.deepEqual(await call('session.list'),history);
 assert.equal(fs.readFileSync(path.join(home,'.oxlyc-bot-model-selection.json'),'utf8'),choice);
 const discoveryPaths=new Set(['/api/v1/models','/api/tags','/v1/props','/props','/version','/v1/models','/models','/api/show']);
 assert.ok(requests.every(url=>discoveryPaths.has(url)), 'only native provider discovery is allowed');
 const result={passed:true,realElectron:true,realHermes:true,offlineBootstrap:true,historyReadable:true,selectionUnchanged:true,modelRequests:0,discoveryRequests:requests.length};
 fs.writeFileSync(path.join(output,'offline-ui-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await app?.close();await new Promise(resolve=>server.close(resolve));}
