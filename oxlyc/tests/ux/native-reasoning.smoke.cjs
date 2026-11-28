// Short real native calls; no user settings or role profiles are changed.
const fs=require('node:fs');
const {resolveQoderAgentEntry,runQoderAgentText,checkQoderAgentLogin}=require('../../dist-electron/ai/qoderAgent/workerLaunch.js');
const {qoderReasoningEfforts}=require('../../dist-electron/ai/qoderAgent/reasoning.js');
const {resolveWorkBuddyEntry}=require('../../dist-electron/ai/workbuddyAgent/installationDiscovery.js');
const {checkWorkBuddyLogin,runWorkBuddyAgentText}=require('../../dist-electron/ai/workbuddyAgent/workerLaunch.js');
(async()=>{
 const result=[];
 for(const id of ['qoder','workbuddy']){
   const entry=id==='qoder'?resolveQoderAgentEntry():resolveWorkBuddyEntry('E:/WorkBuddy/WorkBuddy.exe');
   const status=await (id==='qoder'?checkQoderAgentLogin(entry):checkWorkBuddyLogin(entry));
   if(!status.loggedIn)throw new Error(id+' login not ready');
   const efforts=id==='qoder'?await qoderReasoningEfforts(entry):status.reasoningEfforts;
   if(!efforts?.includes('low'))throw new Error(id+' did not advertise reasoning');
   const model=id==='qoder'?'Auto':'hy3',run=id==='qoder'?runQoderAgentText:runWorkBuddyAgentText;
   if(!status.models?.includes(model))throw new Error(id+' model unavailable');
   let text='';await run(entry,{model,reasoningEffort:'low',prompt:'Only reply: NATIVE_EFFORT_OK',timeoutMs:90000},frame=>{if(frame.type==='text')text+=frame.text});
   if(!text.includes('NATIVE_EFFORT_OK'))throw new Error(id+' unexpected native result');
   result.push({provider:id,model,reasoningEffort:'low',text,passed:true});
   console.log('PASS: '+id+' real native text with explicit low effort');
 }
 fs.mkdirSync('.artifacts/native-reasoning',{recursive:true});fs.writeFileSync('.artifacts/native-reasoning/result.json',JSON.stringify({generationRequests:2,results:result},null,2));
})().catch(error=>{console.error(error.message);process.exitCode=1});
