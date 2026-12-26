import { writeNativeTextCompatibility } from '../../settings/nativeTextCompatibility';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readCatalog, setDefaultTextApi, upsertModelCatalogVendor, upsertModelCatalogModel, upsertModelCatalogVendorApiKey } from '../../catalog/catalogStore';
import { resolveCatalogTextApi, resolveGeneralApiRuntimeWithCatalog } from '../../catalog/generalApiRuntime';
import { readBotSelection, syncSavedBotModel, writeBotSelection } from '../../bots/botModelConfig';
import { writeClientPath } from '../clientDiscovery/clientPaths';
import { configureDoubaoAgent, getDoubaoAgentStatus, readDoubaoSettings, refreshDoubaoAgentModels, setDoubaoAgentEnabled, type DoubaoOptions } from './service';
import type { DoubaoInventory } from './runtime';
vi.mock('electron', async original => ({
  ...await original<typeof import('electron')>(),
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async (value: string) => Buffer.from('fixture:' + value),
    decryptStringAsync: async (bytes: Buffer) => ({ result: bytes.toString().slice('fixture:'.length), shouldReEncrypt: false }),
  },
}));
let root: string;
const fixture: DoubaoInventory = {account:'fixture-account',version:'2.32.6',models:[
  {id:'快速',name:'快速',nativeId:'0',isDefault:true,protocol:{key:'0',ndt:0,provider:''}},
  {id:'专家',name:'专家',nativeId:'3',protocol:{key:'3',ndt:3,provider:''}},
]};
let seen: Array<{model: string; prompt: string}>;
let options: DoubaoOptions;
function snapshot() {
  const base=path.join(root,'profiles');
  return Object.fromEntries(fs.readdirSync(base,{recursive:true,withFileTypes:true}).filter(row=>row.isFile()).map(row=>{
    const file=path.join(row.parentPath,row.name);return [path.relative(base,file),fs.readFileSync(file).toString('base64')];
  }));
}
beforeEach(async ()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),'oxlyc-doubao-isolation-')); seen=[];
  vi.stubEnv('OXLYC_SETTINGS_DIR',path.join(root,'settings')); writeNativeTextCompatibility(true);
  upsertModelCatalogVendor({key:'existing-provider',name:'Existing',enabled:true,authType:'bearer',baseUrlHint:'https://existing.example/v1'});
  await upsertModelCatalogVendorApiKey('existing-provider',{apiKey:'existing-test-key',enabled:true});
  upsertModelCatalogModel({vendorKey:'existing-provider',modelKey:'existing-model',kind:'text',enabled:true});
  setDefaultTextApi({vendorKey:'existing-provider',modelKey:'existing-model'});
  for(const bot of ['director','custom-bot']) {
    const home=path.join(root,'profiles',bot);fs.mkdirSync(path.join(home,'sessions'),{recursive:true});
    fs.writeFileSync(path.join(home,'config.yaml'),'# retain custom settings\nmodel:\n  default: existing-model\n');
    fs.writeFileSync(path.join(home,'state.db'),Buffer.from([0,128,255,5]));
    fs.writeFileSync(path.join(home,'sessions/old.jsonl'),'{"role":"user","content":"keep history"}\n');
    writeBotSelection(home,{source:'local',vendorKey:'existing-provider',modelKey:'existing-model'});
  }
  options={port:0,location:()=>({executablePath:path.join(root,'Doubao.exe'),dataDir:path.join(root,'doubao-user-data')}),
    probe:async()=>fixture, run:async(_entry,_inventory,model,prompt)=>{seen.push({model,prompt});return {text:`reply-${model}`};}};
});
afterEach(async()=>{
  await setDoubaoAgentEnabled(false,options);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if(path.dirname(path.resolve(root))!==path.resolve(os.tmpdir())) throw new Error('Unexpected fixture root');
  fs.rmSync(root,{recursive:true,force:true});
});
async function request(model: string, prompt: string, extra: Record<string,unknown>={}) {
  const status=await getDoubaoAgentStatus(options,false,true);
  const response=await fetch(`${status.baseUrl}/chat/completions`,{method:'POST',headers:{'content-type':'application/json',Authorization:`Bearer ${readDoubaoSettings().token}`},
    body:JSON.stringify({model,messages:[{role:'user',content:prompt}],...extra})});
  return {response,body:await response.json()};
}
it('discovery, enable, refresh and disable preserve existing settings, BOT choices and chat bytes',async()=>{
  const before=snapshot(), catalog=readCatalog();
  await getDoubaoAgentStatus(options,true);
  expect(fs.existsSync(path.join(root,'settings/doubao-agent.json'))).toBe(false);
  expect((await setDoubaoAgentEnabled(true,options)).ok).toBe(true);
  const status=await getDoubaoAgentStatus(options,false,true);
  const unauthorized=await fetch(`${status.baseUrl}/models`);expect(unauthorized.status).toBe(401);
  const listed=await (await fetch(`${status.baseUrl}/models`,{headers:{Authorization:`Bearer ${readDoubaoSettings().token}`}})).json();
  expect(listed.data.map((row: {id:string})=>row.id)).toEqual(['doubao-agent','快速','专家']);
  const token=readDoubaoSettings().token;
  expect((await refreshDoubaoAgentModels(true,options)).ok).toBe(true);
  expect(snapshot()).toEqual(before);
  expect(readCatalog().defaultTextModel).toEqual(catalog.defaultTextModel);
  expect(readCatalog().botModelRevision).toBe(catalog.botModelRevision);
  expect(readCatalog().apiKeysByVendor['existing-provider']).toEqual(catalog.apiKeysByVendor['existing-provider']);
  expect(readCatalog().models.filter(row=>row.vendorKey!=='doubao-agent')).toEqual(catalog.models.filter(row=>row.vendorKey!=='doubao-agent'));
  await setDoubaoAgentEnabled(false,options);
  expect(snapshot()).toEqual(before);
  expect((await setDoubaoAgentEnabled(true,options)).ok).toBe(true);
  expect(readDoubaoSettings().token).toBe(token);
});
it('honors standard per-BOT model selection independently of the account default',async()=>{
  await setDoubaoAgentEnabled(true,options);
  expect((await request('doubao-agent','global')).body.choices[0].message.content).toBe('reply-快速');
  expect((await request('专家','individual')).body.choices[0].message.content).toBe('reply-专家');
  expect(seen.map(row=>row.model)).toEqual(['快速','专家']);
  expect(readDoubaoSettings().model).toBe('快速');
  const body=(await request('专家','B')).body;
  expect(body.choices[0].message.content).toBe('reply-专家');
  expect(seen.at(-1)?.prompt).not.toContain('individual');
  expect((await request('missing-model','bad')).response.status).toBe(422);
  expect(seen).toHaveLength(3);
});
it('rejects malformed decisions before opening an SSE response, without calling any tools',async()=>{
  options.run=async()=>({text:'I will use read_project now.'});
  await setDoubaoAgentEnabled(true,options);
  const result=await request('专家','read project',{stream:true,tools:[{type:'function',function:{name:'read_project',parameters:{type:'object'}}}]});
  expect(result.response.status).toBe(422);
  expect(result.response.headers.get('content-type')).toContain('application/json');
  expect(result.body.error.code).toBe('invalid_output');
  expect(seen).toHaveLength(0);
});
it('rejects unsupported media before submitting to Doubao',async()=>{
  await setDoubaoAgentEnabled(true,options);
  const result=await request('专家','media',{messages:[{role:'user',content:[{type:'text',text:'Describe this'},{type:'image_url',image_url:{url:'https://example.invalid/image.png'}}]}]});
  expect(result.response.status).toBe(422);
  expect(result.body.error.code).toBe('unsupported_input');
  expect(seen).toHaveLength(0);
});
it('only reports upstream acceptance after both receipt identities arrive and omits prompt contents',async()=>{
  const log=vi.spyOn(console,'info').mockImplementation(()=>{});
  options.run=async(_entry,_inventory,_model,_prompt,_signal,_timeout,onReceipt)=>{
    onReceipt?.({conversationId:'owned-conversation'});
    expect(log.mock.calls.filter(([line])=>String(line).includes('豆包已受理'))).toHaveLength(0);
    onReceipt?.({conversationId:'owned-conversation',runId:'owned-run'});
    onReceipt?.({conversationId:'owned-conversation',runId:'owned-run'});
    return {text:'done'};
  };
  await setDoubaoAgentEnabled(true,options);
  expect((await request('专家','private fixture prompt')).response.status).toBe(200);
  expect(log.mock.calls.filter(([line])=>String(line).includes('豆包已受理'))).toHaveLength(1);
  expect(JSON.stringify(log.mock.calls)).not.toContain('private fixture prompt');
});
it('shows configured and detected paths separately, without sharing cached accounts across desktop installations', async () => {
  let executablePath = 'D:/tools/Doubao.exe';
  writeClientPath('doubao', executablePath);
  options.location = async () => ({ executablePath, dataDir: path.join(root, 'doubao-user-data') });
  expect((await setDoubaoAgentEnabled(true, options)).ok).toBe(true);
  executablePath = 'E:/新的位置/Doubao.exe';
  expect(await getDoubaoAgentStatus(options, false, true)).toMatchObject({
    executablePath: 'D:/tools/Doubao.exe', resolvedPath: executablePath, installed: true, loggedIn: false, models: [],
  });
  expect((await request('快速', 'do not send')).response.status).toBe(422);
  expect(seen).toHaveLength(0);
  writeClientPath('doubao', '');
  expect((await refreshDoubaoAgentModels(true, options)).status).toMatchObject({
    executablePath: '', resolvedPath: executablePath, loggedIn: true,
  });
  expect((await request('快速', 'after refresh')).response.status).toBe(200);
});
it('drops a stale probe after the executable disappears and allows a clean probe after reinstallation', async () => {
  const location = options.location;
  let finish!: (value: DoubaoInventory) => void;
  const probe = vi.fn(async () => fixture).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  options.probe = probe;
  const pending = getDoubaoAgentStatus(options);
  await vi.waitFor(() => expect(probe).toHaveBeenCalledOnce());
  options.location = async () => null;
  expect((await getDoubaoAgentStatus(options)).installed).toBe(false);
  finish(fixture);
  await pending;
  options.location = location;
  expect((await getDoubaoAgentStatus(options, false, true)).loggedIn).toBe(false);
  expect((await getDoubaoAgentStatus(options)).loggedIn).toBe(true);
  expect(probe).toHaveBeenCalledTimes(2);
});
it('uses existing global/BOT persistence and keeps explicit disabled choices without fallback',async()=>{
  await setDoubaoAgentEnabled(true,options);
  const home=path.join(root,'profiles/director'), history=fs.readFileSync(path.join(home,'state.db'));
  const ref={vendorKey:'doubao-agent',modelKey:'doubao-model-3'};
  expect(resolveCatalogTextApi(readCatalog(),ref)?.model).toBe('专家');
  setDefaultTextApi(ref,true);syncSavedBotModel(home);
  expect(readBotSelection(home)).toMatchObject({...ref,model:'专家',source:'global'});
  const before=snapshot();
  await setDoubaoAgentEnabled(false,options);
  expect(readCatalog().defaultTextModel).toEqual(ref);
  expect(resolveGeneralApiRuntimeWithCatalog(readCatalog)).toBeNull();
  expect(snapshot()).toEqual(before);expect(fs.readFileSync(path.join(home,'state.db'))).toEqual(history);
});
it('rejects unavailable models and failed account detection without changing other configuration',async()=>{
  const before=snapshot(), catalog=readCatalog();
  expect((await setDoubaoAgentEnabled(true,{...options,probe:async()=>{throw new Error('needs login');}})).ok).toBe(false);
  expect(snapshot()).toEqual(before);expect(readCatalog().defaultTextModel).toEqual(catalog.defaultTextModel);
  await getDoubaoAgentStatus(options,true);
  expect((await configureDoubaoAgent({model:'invalid'},options)).ok).toBe(false);
});
it('refreshes expired model metadata on a request after a compatible desktop update',async()=>{
  await setDoubaoAgentEnabled(true,options);
  vi.spyOn(Date,'now').mockReturnValue(Date.now()+31000);
  const updated={...fixture,version:'99.0.1',models:fixture.models.map(model=>({...model,protocol:{...model.protocol,extraParams:{memory_profile:'new-profile'}}}))};
  options.probe=async()=>updated;
  const run=vi.fn<NonNullable<DoubaoOptions['run']>>(async()=>({text:'updated'}));options.run=run;
  expect((await request('快速','after update')).response.status).toBe(200);
  expect(run.mock.calls[0]?.[1]).toBe(updated);
});
it('requires refresh when the account changes during automatic inventory renewal',async()=>{
  await setDoubaoAgentEnabled(true,options);
  vi.spyOn(Date,'now').mockReturnValue(Date.now()+31000);
  options.probe=async()=>({...fixture,account:'another-account'});
  expect((await request('快速','must not send')).response.status).toBe(401);
  expect((await request('快速','still must not send')).response.status).toBe(422);
  expect(seen).toHaveLength(0);
  await refreshDoubaoAgentModels(true,options);
  expect((await request('快速','after refresh')).response.status).toBe(200);
});
it('validates proposals before returning tool_calls to Hermes',async()=>{
  options.run=async()=>({text:'{"content":"","tool_calls":[{"name":"read_project","arguments":{"id":"fixture"}}]}'});
  await setDoubaoAgentEnabled(true,options);
  const tools=[{type:'function',function:{name:'read_project',parameters:{type:'object'}}}];
  const result=await request('专家','read project',{tools,tool_choice:'required'});
  expect(result.body.choices[0].finish_reason).toBe('tool_calls');
  expect(result.body.choices[0].message.tool_calls[0].function.name).toBe('read_project');
});
it.each([{reasoning:{effort:'medium'}},{reasoning_effort:'medium'},{reasoning:{enabled:false}},{reasoning_effort:'high'}])('accepts Hermes reasoning defaults without changing the selected Doubao model: %j',async extra=>{
  await setDoubaoAgentEnabled(true,options);
  const before=readDoubaoSettings(), profiles=snapshot();
  const result=await request('专家','reasoning transport compatibility',extra);
  expect(result.response.status).toBe(200);
  expect(result.body.choices[0].message.content).toBe('reply-专家');
  expect(seen[0].model).toBe('专家');
  expect(readDoubaoSettings()).toEqual(before);
  expect(snapshot()).toEqual(profiles);
});
