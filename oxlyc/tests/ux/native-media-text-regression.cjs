// Real native text calls with isolated Oxlyc settings. No media/tools requested.
const fs=require('fs'),path=require('path'),os=require('os');const {app}=require('electron');
const root=path.resolve(__dirname,'../..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-media-text-'));
process.env.OXLYC_SETTINGS_DIR=path.join(temp,'settings');app.setPath('userData',path.join(temp,'user-data'));
const load=f=>require(path.join(root,'dist-electron',f+'.js'));
app.whenReady().then(async()=>{
 const results=await Promise.all(['qoder','workbuddy','codex','antigravity'].map(async provider=>{
  const start=Date.now(),item={provider,ok:false,text:''};const signal=AbortSignal.timeout(180000),selection={required:false,tools:[]};
  try{await load('ai/nativeMedia/inventory').mediaLogin(provider,true);const entry=load('ai/nativeMedia/inventory').mediaEntry(provider);if(!entry)throw Error('not installed');
   const prompt='Reply with exactly TEXT_OK. Do not call tools or create any files.';const onText=text=>{item.text+=text};
   if(provider==='codex')await load('ai/codexAgent/workerLaunch').runCodexText(entry.hostExe,prompt,'',onText,signal,120000,selection);
   else if(provider==='antigravity')await load('ai/antigravityAgent/workerLaunch').runAntigravityText(entry,prompt,'',onText,signal,120000,selection);
   else{const input={prompt,systemPromptAppend:'',signal,timeoutMs:120000,model:provider==='qoder'?'Efficient':'auto'};const frame=f=>{if(f.type==='text'||f.type==='fallback_text')onText(f.text)};
    if(provider==='qoder')await load('ai/qoderAgent/workerLaunch').runQoderAgentText(entry,input,frame);else await load('ai/workbuddyAgent/workerLaunch').runWorkBuddyAgentText(entry,input,frame);}
   item.ok=item.text.trim()==='TEXT_OK';
  }catch(e){item.error=e.message}item.elapsedMs=Date.now()-start;console.log(JSON.stringify(item));return item;
 }));fs.mkdirSync(path.join(root,'.artifacts/native-media'),{recursive:true});fs.writeFileSync(path.join(root,'.artifacts/native-media/text-regression.json'),JSON.stringify({temp,results},null,2));app.exit(results.every(r=>r.ok)?0:1);
}).catch(e=>{console.error(e);app.exit(1)});
