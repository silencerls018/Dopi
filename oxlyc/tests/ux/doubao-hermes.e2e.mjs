// Real Hermes builds the wire request. Set OXLYC_DOUBAO_LIVE_TEST=1 for real account + host tool execution.
import {_electron as electron} from 'playwright';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),root=process.cwd();
const live=process.env.OXLYC_DOUBAO_LIVE_TEST==='1';
const selectedModel=live?(process.env.OXLYC_DOUBAO_TEST_MODEL||'快速'):'快速';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-doubao-hermes-'));
const marker=live?`DOUBAO_HOST_READ_${Date.now()}`:'DOUBAO_HERMES_OK',fixtureFile=path.join(temp,'readback.txt');
if(live)fs.writeFileSync(fixtureFile,marker);
const output=path.join(root,'.artifacts/doubao-validation');
const transportFile=path.join(temp,'transport.json'),calls=[],decisions=path.join(temp,'decisions.jsonl');
const proxy=http.createServer((req,res)=>{void(async()=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);
  let record;
  if(req.url.endsWith('/chat/completions')){const p=JSON.parse(body);record={model:p.model,reasoning:p.reasoning,reasoning_effort:p.reasoning_effort,stream:p.stream,tools:p.tools?.length,hasReadFile:p.tools?.some(t=>t.function?.name==='read_file'),toolResults:p.messages?.filter(m=>m.role==='tool').length,containsHostReadback:p.messages?.some(m=>m.role==='tool'&&JSON.stringify(m.content).includes(marker))};calls.push(record);}
  const {baseUrl}=JSON.parse(fs.readFileSync(transportFile,'utf8'));
  const response=await fetch(baseUrl+req.url.replace(/^\/v1/,''),{method:req.method,headers:{'content-type':'application/json',authorization:req.headers.authorization||''},...(body.length?{body}: {})});
  if(record)record.status=response.status;
  const text=await response.text();res.writeHead(response.status,{'content-type':response.headers.get('content-type')||'application/json'});res.end(text);if(record)record.completed=true;
 })().catch(e=>{res.writeHead(500);res.end(String(e));});});
await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
const proxyUrl=`http://127.0.0.1:${proxy.address().port}/v1`,entry=path.join(temp,'main.cjs');
fs.writeFileSync(entry,`
const {app,BrowserWindow}=require('electron');const fs=require('fs');app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_,w)=>w.hide());
const base=${JSON.stringify(path.join(root,'dist-electron'))};
const runtime=require(base+'/ai/doubaoAgent/runtime.js');
const actualRun=runtime.runDoubao;
if(!${live}){
runtime.discoverDoubaoLocation=async()=>({executablePath:'C:/fixture/Doubao.exe',dataDir:'C:/fixture/User Data'});
runtime.probeDoubao=async()=>({account:'fixture',version:'2.32.6',models:[{id:'快速',name:'快速',nativeId:'0',isDefault:true,protocol:{key:'0',ndt:0,provider:''}}]});
}
runtime.runDoubao=async(...args)=>{const model=args[2],prompt=args[3];const result=${live}?await actualRun(...args):{text:'{"content":"DOUBAO_HERMES_OK","tool_calls":[]}'};fs.appendFileSync(${JSON.stringify(decisions)},JSON.stringify({model,promptLength:prompt.length,promptContainsHostReadback:prompt.includes(${JSON.stringify(marker)}),reply:result.text})+'\\n');return result};
const service=require(base+'/ai/doubaoAgent/service.js');
service.startDoubaoAgentBackendAtBoot=async()=>{
 const configured=await service.configureDoubaoAgent({model:${JSON.stringify(selectedModel)}});if(!configured.ok)throw Error(configured.error);
 const enabled=await service.setDoubaoAgentEnabled(true,{port:0});if(!enabled.ok)throw Error(enabled.error);
 fs.writeFileSync(${JSON.stringify(transportFile)},JSON.stringify({baseUrl:enabled.status.baseUrl}));
 const catalog=require(base+'/catalog/catalogStore.js');catalog.upsertModelCatalogVendor({key:'doubao-agent',name:'豆包',enabled:true,authType:'bearer',providerKind:'openai-compatible',baseUrlHint:${JSON.stringify(proxyUrl)}});
 catalog.setDefaultTextApi({vendorKey:'doubao-agent',modelKey:'doubao-agent'},true);
};
require(base+'/main.js');`);
const deployment=JSON.parse(fs.readFileSync(path.join(root,'../.runtime/hermes-deployment.json'),'utf8'));
const env={...process.env,OXLYC_E2E:'1',OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1',OXLYC_CAPABILITY_DIR:path.join(temp,'capability'),
 OXLYC_ELECTRON_USER_DATA_DIR:path.join(temp,'user-data'),OXLYC_SETTINGS_DIR:path.join(temp,'settings'),OXLYC_PROJECTS_DIR:path.join(temp,'projects'),
 HERMES_HOME:path.join(temp,'hermes'),OXLYC_HERMES_PROFILE:'oxlyc',
 OXLYC_HERMES_PYTHON:path.resolve(root,'../.runtime',deployment.venvDirectory,'Scripts/python.exe'),
 OXLYC_HERMES_SOURCE_DIR:path.resolve(root,'../.runtime/hermes-agent-sources',deployment.sha)};
delete env.ELECTRON_RUN_AS_NODE;delete env.VITE_DEV_SERVER_URL;delete env.OXLYC_DESKTOP_DEV;delete env.OXLYC_DISABLE_CAPABILITY_CORE;
let app;
let logs='';
try{
 app=await electron.launch({executablePath:require('electron'),args:[entry],cwd:root,env});
 app.process().stderr.on('data',chunk=>{logs+=String(chunk);});
 app.process().stdout.on('data',chunk=>{logs+=String(chunk);});
 const page=await app.firstWindow();await page.waitForLoadState('domcontentloaded');
 await page.evaluate(()=>window.oxlycDesktop.projects.create({id:'doubao-hermes',name:'Doubao Hermes regression',payload:{}}));
 const call=async(method,params={})=>{
  const value=await page.evaluate(({method,params})=>window.oxlycDesktop.bots.desktop('doubao-hermes',{kind:'rpc',profile:'film-director',method,params,timeoutMs:60000}),{method,params});
  if(value?.__oxlycRpcError)throw Error(value.__oxlycRpcError.message);return value;
 };
 const session=await call('session.create');
 await call('prompt.submit',{session_id:session.session_id,text:live?`这是一个独立的接入验收：请使用本次工具列表里的 read_file 读取文件 ${fixtureFile}，然后只回复文件里的完整文本。文件内容未在提示词中提供，必须等待真实的工具结果，禁止猜测或伪造。`:'无需调用工具。请只回复 DOUBAO_HERMES_OK。'});
 const until=Date.now()+150000;let replied=false;
 while(Date.now()<until){const failed=calls.find(c=>c.status>=400);if(failed)throw Error('Doubao account request failed: HTTP '+failed.status);const result=await call('session.resume',{session_id:session.session_id});if(result.messages?.some(m=>m.role==='assistant'&&JSON.stringify(m.content).includes(marker))){replied=true;break;}await new Promise(resolve=>setTimeout(resolve,250));}
 assert.equal(replied,true,'real Hermes must receive an assistant reply with the exact marker');
 // Native title generation starts just after the main response; drain it before
 // closing Electron so the test cannot cancel its own auxiliary account request.
 const drainUntil=Date.now()+60000;let stableSince=Date.now(),lastCount=calls.length;
 while(Date.now()<drainUntil){if(calls.length!==lastCount||calls.some(c=>!c.completed)){lastCount=calls.length;stableSince=Date.now();}if(Date.now()-stableSince>3000)break;await new Promise(resolve=>setTimeout(resolve,200));}
 assert.ok(calls.every(c=>c.completed),'all account requests including auxiliary title generation must finish');
 if(live){assert.ok(calls[0].hasReadFile);assert.ok(calls.some(c=>c.containsHostReadback),'Hermes must return the real read_file result to Doubao');}
 else assert.equal(calls.filter(call=>call.stream).length,1,'one main turn, excluding native title requests');
 const observed=fs.readFileSync(decisions,'utf8').trim().split('\n').map(JSON.parse);assert.equal(observed.length,calls.length);assert.ok(observed.every(row=>row.model===selectedModel));
 if(live)assert.equal(observed[0].promptContainsHostReadback,false,'the first decision must not already know the file marker');
 assert.ok(calls.every(row=>row.status===200));
 assert.ok(calls[0].reasoning?.effort || calls[0].reasoning_effort,'exercise the Hermes-generated reasoning parameter');
 const result={passed:true,realHermes:true,fixtureDoubao:!live,selectedModel,isolatedSettings:true,hostReadFileRoundTrip:live,requestCount:calls.length,wire:calls,decisions:observed.map(({reply,...row})=>({...row,replyLength:reply.length}))};
 fs.writeFileSync(path.join(output,live?`hermes-wire-live-${selectedModel==='快速'?'fast':selectedModel==='自动'?'auto':'other'}-result.json`:'hermes-wire-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(error){fs.writeFileSync(path.join(output,'hermes-wire-failure.log'),String(error)+'\n'+JSON.stringify(calls)+'\n'+logs);console.error('Fixture evidence:',temp,JSON.stringify(calls),logs.slice(-3500));throw error;}
finally{await app?.close();await new Promise(resolve=>proxy.close(resolve));}
