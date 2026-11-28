import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWorkBuddyStreamDecisionWorker } from './workerLaunch';
import type { NativeDecisionWorker } from '../nativeDecisionSessions';
import type { ToolSelection } from '../qoderAgent/toolBridge';

const roots: string[] = [];
const workers: NativeDecisionWorker[] = [];
const tools: ToolSelection = { required: false, tools: [{ type: 'function', function: { name: 'read_file' } }] };
function fixture(model = 'normal') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-persistent-workbuddy-unit-'));
  roots.push(root);
  const script = path.join(root, 'cli.cjs');
  fs.writeFileSync(script, `
const fs=require('node:fs'),path=require('node:path');
fs.writeFileSync(path.join(__dirname,'launch.json'), JSON.stringify({argv:process.argv.slice(2),pid:process.pid}));
const send=frame=>console.log(JSON.stringify(frame));
let turn=0;
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 fs.appendFileSync(path.join(__dirname,'inputs.jsonl'),line+'\\n'); ++turn;
 if(process.argv.includes('wait'))return;
 if(process.argv.includes('transport-error')) { send({type:'error',error:'fetch failed ECONNRESET'}); return; }
 if(!process.argv.includes('--json-schema')) {
  send({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'streamed'}}});
  send({type:'assistant',message:{content:[{type:'text',text:'streamed'}]}});
  send({type:'result',subtype:'success',is_error:false,result:'streamed'}); return;
 }
 if(process.argv.includes('raw')) {
  send({type:'assistant',message:{content:[{type:'tool_use',name:'read_file',input:{path:'actual'}}]}});
  send({type:'result',subtype:'error',is_error:true,errors:['Tool read_file not found']}); return;
 }
 const output={content:'validated-'+turn,tool_calls:turn===1?[{name:'read_file',arguments:{path:'actual'}}]:[]};
 if(process.argv.includes('invalid'))output.tool_calls=[{name:'unknown_native_tool',arguments:{}}];
 if(process.argv.includes('repair'))send({type:'assistant',message:{content:[{type:'tool_use',name:'StructuredOutput',input:{content:'NOT_VALIDATED',tool_calls:'<invoke>'}}]}});
 if(process.argv.includes('error')) { send({type:'result',subtype:'error',is_error:true,errors:['upstream failure']}); return; }
 send({type:'assistant',message:{content:[{type:'tool_use',name:'StructuredOutput',input:output}]}});
 if(process.argv.includes('no-result'))return;
 send({type:'result',subtype:process.argv.includes('error')?'error':'success',is_error:process.argv.includes('error'),errors:['upstream failure'],structured_output:output});
});
`);
  const worker = createWorkBuddyStreamDecisionWorker({ hostExe: process.execPath, runtimeScript: script, installDir: root }, 'role', tools, model, 'low');
  workers.push(worker);
  return { worker, root };
}
afterEach(async () => {
  await Promise.all(workers.splice(0).map(worker => worker.close()));
  for (const root of roots.splice(0)) {
    if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture root');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('WorkBuddy compatible decision process', () => {
  it('captures a validated formatter decision without waiting for native completion and keeps execution disabled', async () => {
    const { worker, root } = fixture('no-result');
    const text: string[] = [];
    const first = await worker.run('INITIAL_HISTORY', tools, value => text.push(value), new AbortController().signal, 2000);
    expect(first.calls[0].function).toEqual({ name: 'read_file', arguments: '{"path":"actual"}' });
    expect(first.reusable).toBe(false);
    expect(worker.alive).toBe(false);
    await expect(worker.run('REAL_HERMES_RESULT', tools, () => {}, new AbortController().signal, 2000)).rejects.toThrow('会话已关闭');
    expect(text).toEqual(['validated-1']);
    const input = fs.readFileSync(path.join(root, 'inputs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    expect(input[0].message.content[0].text).toContain('INITIAL_HISTORY');
    expect(input).toHaveLength(1);
    const { argv } = JSON.parse(fs.readFileSync(path.join(root, 'launch.json'), 'utf8'));
    expect(argv.slice(argv.indexOf('--tools'), argv.indexOf('--tools') + 2)).toEqual(['--tools', 'StructuredOutput']);
    expect(argv.slice(argv.indexOf('--mcp-config'), argv.indexOf('--mcp-config') + 2)).toEqual(['--mcp-config', '{"mcpServers":{}}']);
    expect(argv).not.toContain('--allowedTools');
    expect(argv[argv.indexOf('--session-id') + 1]).toMatch(/^[a-f0-9-]{36}$/);
  });
  it('retains short-name compatibility but closes before the CLI attempts an original BOT action', async () => {
    const { worker } = fixture('raw');
    const output = await worker.run('task', tools, () => {}, new AbortController().signal, 2000);
    expect(output.calls[0].function.name).toBe('read_file');
    expect(output.reusable).toBe(false);
    expect(worker.alive).toBe(false);
  });
  it('waits for corrected formatter output and never publishes invalid prose', async () => {
    const { worker } = fixture('repair');
    const text: string[] = [];
    await worker.run('task', tools, value => text.push(value), new AbortController().signal, 2000);
    expect(text).toEqual(['validated-1']);
    expect(worker.alive).toBe(false);
  });
  it.each(['invalid', 'error'])('rejects %s output and does not publish or retain it', async model => {
    const { worker } = fixture(model);
    const text: string[] = [];
    await expect(worker.run('task', tools, value => text.push(value), new AbortController().signal, 2000)).rejects.toThrow();
    expect(text).toEqual([]);
    expect(worker.alive).toBe(false);
  });
  it('kills a timed-out request without leaving a usable process', async () => {
    const { worker } = fixture('wait');
    await expect(worker.run('task', tools, () => {}, new AbortController().signal, 80)).rejects.toThrow('超时');
    expect(worker.alive).toBe(false);
  });
  it('rejects native transport error frames immediately instead of waiting for a result', async () => {
    const { worker } = fixture('transport-error');
    await expect(worker.run('task', tools, () => {}, new AbortController().signal, 2000)).rejects.toThrow('无法连接模型服务');
    expect(worker.alive).toBe(false);
  });
});
