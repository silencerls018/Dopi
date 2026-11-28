import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWorkBuddyDecisionWorker, runWorkBuddyAcpText } from './workerLaunch';
import { QoderContinuousSessions } from '../qoderAgent/continuousSession';
import type { NativeDecisionWorker } from '../nativeDecisionSessions';
import type { ToolSelection } from '../qoderAgent/toolBridge';

const roots: string[] = [], workers: NativeDecisionWorker[] = [];
const tools: ToolSelection = { required: true, tools: [{ type: 'function', function: { name: 'read_file' } }] };
function fixture(mode = 'normal', selection = tools) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-acp-workbuddy-unit-'));
  roots.push(root);
  const script = path.join(root, 'cli.cjs');
  fs.writeFileSync(script, `
const fs=require('node:fs'),path=require('node:path');
const argv=process.argv.slice(2),mode=argv[argv.indexOf('--model')+1];
fs.writeFileSync(path.join(__dirname,'launch.json'),JSON.stringify({argv,pid:process.pid,system:fs.readFileSync(argv[argv.indexOf('--system-prompt-file')+1],'utf8')}));
const send=frame=>console.log(JSON.stringify({jsonrpc:'2.0',...frame}));
const reply=(id,result)=>send({id,result});
const update=(value,sessionId='fixture-session')=>send({method:'session/update',params:{sessionId,update:value}});
let turn=0;
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 fs.appendFileSync(path.join(__dirname,'inputs.jsonl'),line+'\\n');
 const r=JSON.parse(line); if(!r.method)return;
 if(r.method==='initialize'){if(mode==='init-wait')return;reply(r.id,{protocolVersion:1});return;}
 if(r.method==='session/new'){reply(r.id,{sessionId:'fixture-session',models:{currentModelId:mode==='model-error'?'other-model':mode}});return;}
 if(r.method==='session/set_model'){
  if(mode==='model-error'){send({id:r.id,error:{code:-32602,message:'unsupported model'}});return;}
  reply(r.id,{modelId:r.params.modelId});return;
 }
 if(r.method==='session/set_config_option'){reply(r.id,{configOptions:[{id:'thought_level',currentValue:mode==='effort-mismatch'?'high':r.params.value}]});return;}
 if(r.method!=='session/prompt')return; ++turn;
 if(mode==='slow-progress'){
  let count=0;const timer=setInterval(()=>{
   update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'private progress'}});
   if(++count===4){clearInterval(timer);update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'finished'}});reply(r.id,{stopReason:'end_turn'});}
  },250);return;
 }
 if(mode==='wait')return;
 if(mode==='peer'){send({id:r.id,method:'fs/write_text_file',params:{path:'NEVER_EXECUTE'}});return;}
 if(mode==='native-tool'){update({sessionUpdate:'tool_call',toolCallId:'unsafe',rawInput:{}});return;}
 update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'FOREIGN_DATA'}},'foreign-session');
 let text=mode==='text'?'plain reply':JSON.stringify({content:turn===1?'':'receipt used',tool_calls:turn===1?[{name:mode==='unknown'?'Bash':'read_file',arguments:mode==='bad-args'?'{}':{path:'actual'}}]:[]});
 if(mode==='invalid')text='not JSON';
 if(mode==='fenced')text=String.fromCharCode(96).repeat(3)+'json\\n'+text+'\\n'+String.fromCharCode(96).repeat(3);
 for(const chunk of [text.slice(0,7),text.slice(7)])update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:chunk}});
 fs.writeFileSync(path.join(__dirname,'output-ready'),'yes');
 setTimeout(()=>{
  if(mode==='upstream-error'){send({id:r.id,error:{code:-32000,message:'network failed'}});return;}
  reply(r.id,{stopReason:mode==='refusal'?'refusal':mode==='cancelled'?'cancelled':'end_turn'});
 },80);
});
`);
  const entry = { hostExe: process.execPath, runtimeScript: script, installDir: root };
  const worker = createWorkBuddyDecisionWorker(entry,
    'ROLE_AUTHORITY', selection, mode, 'low');
  workers.push(worker);
  const inputs = () => fs.readFileSync(path.join(root, 'inputs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  return { worker, root, inputs, entry };
}
afterEach(async () => {
  await Promise.all(workers.splice(0).map(worker => worker.close()));
  for (const root of roots.splice(0)) {
    if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture root');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('WorkBuddy native ACP decisions', () => {
  it('forwards ACP reasoning through the production transport to renew the outer session deadline', async () => {
    const selection = { required: false, tools: [] };
    const { entry } = fixture('slow-progress', selection);
    const pool = new QoderContinuousSessions({ label: 'WorkBuddy', runWorker: runWorkBuddyAcpText, log: () => {} });
    const text: string[] = [], startedAt = performance.now();
    try {
      await pool.run(entry, 'task', 'role', chunk => text.push(chunk), new AbortController().signal, 600,
        selection, 'slow-progress', [{ role: 'user', content: 'task' }]);
      expect(performance.now() - startedAt).toBeGreaterThan(600);
      expect(text).toEqual(['finished']);
    } finally { await pool.close(); }
  });
  it('initializes one isolated native session and reuses it after native completion', async () => {
    const { worker, root, inputs } = fixture(); const text: string[] = [];
    const first = await worker.run('INITIAL_HISTORY', tools, chunk => text.push(chunk), new AbortController().signal, 3000);
    expect(first.calls[0].function).toEqual({ name: 'read_file', arguments: '{"path":"actual"}' });
    expect(first.reusable).toBe(true); expect(worker.alive).toBe(true); expect(text).toEqual([]);
    const next = await worker.run('REAL_HERMES_RECEIPT', { ...tools, required: false }, chunk => text.push(chunk), new AbortController().signal, 3000);
    expect(next).toMatchObject({ content: 'receipt used', calls: [], reusable: true }); expect(text).toEqual(['receipt used']);
    const sent = inputs();
    expect(sent.map(item => item.method)).toEqual(['initialize', 'session/new', 'session/prompt', 'session/prompt']);
    expect(sent[0].params.clientCapabilities).toEqual({}); expect(sent[1].params.mcpServers).toEqual([]);
    expect(sent[2].params.sessionId).toBe(sent[3].params.sessionId);
    expect(sent[3].params.prompt[0].text).toContain('REAL_HERMES_RECEIPT'); expect(sent[3].params.prompt[0].text).not.toContain('INITIAL_HISTORY');
    const launch = JSON.parse(fs.readFileSync(path.join(root, 'launch.json'), 'utf8'));
    expect(launch.argv).toContain('--acp'); expect(launch.argv).not.toContain('--print'); expect(launch.argv).not.toContain('--json-schema');
    expect(launch.argv[launch.argv.indexOf('--tools') + 1]).toBe('');
    expect(launch.argv[launch.argv.indexOf('--effort') + 1]).toBe('low');
    expect(launch.argv[launch.argv.indexOf('--mcp-config') + 1]).toBe('{"mcpServers":{}}');
    expect(launch.system).toContain('ROLE_AUTHORITY'); expect(launch.system).not.toContain('调用它返回本轮决策');
  });
  it('does not publish JSON fragments before a successful native end_turn', async () => {
    const { worker, root } = fixture(); let finished = false;
    const pending = worker.run('task', tools, () => {}, new AbortController().signal, 3000).then(value => { finished = true; return value; });
    const deadline = Date.now() + 2000;
    while (!fs.existsSync(path.join(root, 'output-ready')) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
    expect(fs.existsSync(path.join(root, 'output-ready'))).toBe(true);
    expect(finished).toBe(false); expect((await pending).calls).toHaveLength(1);
  });
  it('accepts a whole fenced JSON response without guessing parameters', async () => {
    const { worker } = fixture('fenced'); expect((await worker.run('task', tools, () => {}, new AbortController().signal, 3000)).calls).toHaveLength(1);
  });
  it.each(['invalid', 'unknown', 'bad-args', 'refusal', 'cancelled', 'upstream-error', 'model-error'])
    ('rejects %s and discards the state without publishing proposals', async mode => {
      const { worker, inputs } = fixture(mode); const text: string[] = [];
      await expect(worker.run('task', tools, value => text.push(value), new AbortController().signal, 3000)).rejects.toThrow();
      expect(worker.alive).toBe(false); expect(text).toEqual([]);
      if (mode === 'model-error') expect(inputs().some(item => item.method === 'session/prompt')).toBe(false);
    });
  it.each(['peer', 'native-tool'])('blocks %s before any client-side operation', async mode => {
    const { worker } = fixture(mode);
    await expect(worker.run('task', tools, () => {}, new AbortController().signal, 3000)).rejects.toThrow(/原生/); expect(worker.alive).toBe(false);
  });
  it('streams ordinary text but excludes another session', async () => {
    const selection = { required: false, tools: [] }; const { worker, inputs } = fixture('text', selection); const text: string[] = [];
    expect(await worker.run('task', selection, chunk => text.push(chunk), new AbortController().signal, 3000)).toMatchObject({ content: 'plain reply', calls: [] });
    expect(text.join('')).toBe('plain reply'); expect(inputs().filter(item => item.method === 'session/prompt')).toHaveLength(1);
  });
  it.each(['wait', 'init-wait'])('cancels %s, including unfinished startup', async mode => {
    const { worker } = fixture(mode); const controller = new AbortController(); const pending = worker.run('task', tools, () => {}, controller.signal, 3000);
    setTimeout(() => controller.abort(), 100); await expect(pending).rejects.toThrow('已取消'); expect(worker.alive).toBe(false);
  });
  it('bounds an unfinished native turn and rejects concurrent use', async () => {
    const { worker } = fixture('wait'); const pending = worker.run('task', tools, () => {}, new AbortController().signal, 200);
    await expect(worker.run('other', tools, () => {}, new AbortController().signal, 3000)).rejects.toThrow('已有请求');
    await expect(pending).rejects.toThrow('超时'); expect(worker.alive).toBe(false);
  });
});
