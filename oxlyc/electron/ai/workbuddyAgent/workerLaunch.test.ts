import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type WorkBuddyEntry } from './installationDiscovery';
import { buildWorkBuddyArgv, buildWorkBuddyEnv, checkWorkBuddyLogin, describeWorkBuddyFailure, runWorkBuddyAgentText, runWorkBuddyDecision } from './workerLaunch';
import { selectChatTools } from '../qoderAgent/toolBridge';

const roots: string[] = [];
function fakeEntry(probe: { authenticated?: boolean; initialModels?: Array<{ modelId: string; name?: string }> } = {}): WorkBuddyEntry {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-workbuddy-unit-'));
  roots.push(dir);
  vi.spyOn(os, 'homedir').mockReturnValue(dir);
  const script = path.join(dir, 'fake-cli.cjs');
  fs.writeFileSync(script, `
const fs=require('node:fs'),path=require('node:path'),probeCase=${JSON.stringify(probe)};
fs.writeFileSync(path.join(__dirname,'launch.json'),JSON.stringify({argv:process.argv.slice(2),cwd:process.cwd(),config:process.env.CODEBUDDY_CONFIG_DIR,productConfigPath:process.env.ACC_PRODUCT_CONFIG_PATH,hasInjectedKey:!!process.env.CODEBUDDY_AUTH_TOKEN}));
let request='',probeRequests=[];
const rl=require('node:readline').createInterface({input:process.stdin});
rl.on('line',line=>{request+=line;if(process.argv.includes('--acp')){probeRequests.push(JSON.parse(line));fs.writeFileSync(path.join(__dirname,'probe-requests.json'),JSON.stringify(probeRequests));}});
if(process.argv.includes('--acp')) {
 const synced=new Promise(resolve=>setTimeout(resolve,120));
 rl.on('line',line=>{const m=JSON.parse(line);if(m.id===1)console.log(JSON.stringify({jsonrpc:'2.0',id:1,result:{protocolVersion:1}}));
 else if(m.id===2){if(probeCase.authenticated===false)return console.log(JSON.stringify({jsonrpc:'2.0',id:2,error:{code:-32000,message:'Authentication required'}}));const reply=()=>console.log(JSON.stringify({jsonrpc:'2.0',id:2,result:{sessionId:'login-only',configOptions:[{id:'thought_level',options:[{value:'low'},{value:'high'},{value:'enabled'},{value:'unrecognized'}]}],models:{availableModels:probeCase.initialModels||(process.argv.includes('--verbose')?[{modelId:'auto',name:'Auto'},{modelId:'test-model',name:'Current model',description:'Native model description'}]:[{modelId:'bundled-old-model'}])}}}));process.argv.includes('--verbose')?synced.then(reply):reply();}
 });
} else {
 rl.on('close',()=>{
  if(process.argv.includes('wait-model'))return setTimeout(()=>{},60000);
  console.log(JSON.stringify({type:'stream_event',event:{type:'message_start'}}));
  console.log(JSON.stringify({type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'synthetic response'}}}));
  console.log(JSON.stringify({type:'assistant',message:{content:[{type:'text',text:'synthetic response'}]}}));
  const schemaIndex=process.argv.indexOf('--json-schema');
  if(process.argv.includes('format-repair-model')||process.argv.includes('unrepaired-model')){
   const event=value=>console.log(JSON.stringify({type:'stream_event',event:{index:1,...value}}));
   event({type:'content_block_start',content_block:{type:'tool_use',name:'StructuredOutput',input:{}}});
   event({type:'content_block_delta',delta:{type:'input_json_delta',partial_json:'<invoke name="tool_calls">'}});
   event({type:'content_block_stop'});
   console.log(JSON.stringify({type:'assistant',message:{content:[{type:'tool_use',name:'StructuredOutput',input:{content:'unvalidated plan','invoke name="tool_calls"':{item:[]}}}]}}));
   if(process.argv.includes('unrepaired-model')){
    console.log(JSON.stringify({type:'result',subtype:'error',is_error:true,errors:['format validation failed']}));return;
   }
  }
  if(process.argv.includes('raw-tool-model')){
   const event=value=>console.log(JSON.stringify({type:'stream_event',event:{index:1,...value}}));
   event({type:'content_block_start',content_block:{type:'tool_use',name:'write_file',input:{}}});
   event({type:'content_block_delta',delta:{type:'input_json_delta',partial_json:'{"path":"BOT_'}});
   event({type:'content_block_delta',delta:{type:'input_json_delta',partial_json:'OWNED","content":"real arguments"}'}});
   event({type:'content_block_stop'});
   console.log(JSON.stringify({type:'result',is_error:true,errors:['Tool write_file not found in agent cli.']}));
   return;
  }
  if(schemaIndex>=0){
   const schema=JSON.parse(process.argv[schemaIndex+1]);
   const names=schema.properties.tool_calls.items.properties.name.enum;
   const value={content:'validated reply',tool_calls:process.argv.includes('invalid-model')?[{name:'Write',arguments:{}}]:names.map(name=>({name,arguments:{value:'actual BOT arguments'}}))};
   console.log(JSON.stringify({type:'result',subtype:process.argv.includes('error-model')?'error':'success',is_error:process.argv.includes('error-model'),result:'native prose must not become an action',structured_output:value}));
  }else console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:'synthetic response'}));
  fs.writeFileSync(path.join(__dirname,'request.json'),request);
 });
}
`);
  return { hostExe: process.env.DOPI_TEST_NODE_RUNTIME || process.execPath, runtimeScript: script, installDir: dir };
}
afterEach(async () => {
  // Child close owns cleanup; allow its close event to release Windows handles.
  await new Promise(resolve => setTimeout(resolve, 100));
  vi.restoreAllMocks();
  for (const dir of roots.splice(0)) {
    if (path.dirname(path.resolve(dir)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture root');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('WorkBuddy native CLI isolation and protocol', () => {
  it.each([true, false])('checks official authentication (%s) using only standard ACP', async authenticated => {
    const entry = fakeEntry({ authenticated });
    const state = await checkWorkBuddyLogin(entry);
    expect(state.loggedIn).toBe(authenticated);
    expect(state.checkState).toBe(authenticated ? 'ready' : 'needs-login');
    const sent = JSON.parse(fs.readFileSync(path.join(entry.installDir, 'probe-requests.json'), 'utf8'));
    expect(sent.map((request: { method: string }) => request.method)).toEqual(['initialize', 'session/new']);
  });
  it('removes inherited credentials, config overrides and proxy variables from the child environment', () => {
    const env = buildWorkBuddyEnv('C:/isolated', { CODEBUDDY_AUTH_TOKEN: 'fake-secret', CODEBUDDY_API_KEY: 'fake-key',
      ACC_PRODUCT_CONFIG_V3: 'fake-identity', OPENAI_API_KEY: 'other-provider', NODE_OPTIONS: '--fake', HTTPS_PROXY: 'http://127.0.0.1:1', PATH: 'system-path' });
    expect(env.CODEBUDDY_AUTH_TOKEN).toBeUndefined();
    expect(env.CODEBUDDY_API_KEY).toBeUndefined();
    expect(env.ACC_PRODUCT_CONFIG_V3).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.HTTPS_PROXY).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env).toMatchObject({ NODE_USE_SYSTEM_CA: '1', CODEBUDDY_API_KEY_DISABLED: '1', PATH: 'system-path' });
    expect(env.CODEBUDDY_CONFIG_DIR).toBeUndefined();
    expect(env.WORKBUDDY_CONFIG_DIR).toBeUndefined();
    expect(env.ACC_PRODUCT_CONFIG_PATH).toBeUndefined();
    expect(env.DISABLE_AUTOUPDATER).toBe('1');
    expect(env.no_proxy).toBe(env.NO_PROXY);
  });
  it('keeps user bypasses and applies explicit proxy preferences to native probes and generation', () => {
    const base = { HTTPS_PROXY: 'http://stale.test:1234', http_proxy: 'http://other.test:5678', ALL_PROXY: 'socks5://stale.test:9999', NO_PROXY: 'private.test', no_proxy: 'internal.test' };
    const automatic = buildWorkBuddyEnv('fixture', base);
    expect(Object.keys(automatic).filter(key => /^(https?_proxy|all_proxy|ftp_proxy)$/i.test(key))).toEqual([]);
    expect(automatic.NO_PROXY?.split(',')).toEqual(expect.arrayContaining(['private.test', 'internal.test', '127.0.0.1']));
    const custom = buildWorkBuddyEnv('fixture', base, { mode: 'custom', customUrl: 'proxy.test:8080' });
    expect(custom.HTTPS_PROXY).toBe('http://proxy.test:8080');
    expect(custom.HTTP_PROXY).toBe(custom.HTTPS_PROXY);
    expect(custom.http_proxy).toBeUndefined();
    expect(custom.ALL_PROXY).toBeUndefined();
    expect(custom.NO_PROXY).not.toContain('copilot.tencent.com');
    expect(custom.NO_PROXY).toContain('localhost');
    const direct = buildWorkBuddyEnv('fixture', base, { mode: 'off', customUrl: '' });
    expect(Object.keys(direct).filter(key => /^(https?_proxy|all_proxy)$/i.test(key))).toEqual([]);
    expect(base.HTTPS_PROXY).toBe('http://stale.test:1234');
  });
  it('uses WorkBuddy flags and a system file instead of Qoder SDK auth or a long command line', () => {
    const args = buildWorkBuddyArgv(fakeEntry(), { model: 'auto', reasoningEffort: 'high', systemFile: 'system.md', mcpFile: 'tools.json' });
    expect(args).toContain('--system-prompt-file');
    expect(args).toContain('--allowedTools');
    expect(args).toContain('mcp__hermes__*');
    expect(args).toContain('none');
    expect(args).not.toContain('--append-system-prompt-file');
    expect(args).not.toContain('--dangerously-skip-permissions');
    expect(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2)).toEqual(['--effort', 'high']);
  });
  it('reads standard ACP session metadata without generation or private RPC', async () => {
    const entry = fakeEntry();
    expect(await checkWorkBuddyLogin(entry)).toMatchObject({ installed: true, loggedIn: true, checkState: 'ready', models: ['auto', 'test-model'],
      modelOptions: [{ id: 'auto', name: 'Auto' }, { id: 'test-model', name: 'Current model', description: 'Native model description' }], reasoningEfforts: ['low', 'high'] });
    const launch = JSON.parse(fs.readFileSync(path.join(entry.installDir, 'launch.json'), 'utf8'));
    expect(launch.argv).toContain('--acp');
    expect(launch.argv).toContain('--verbose');
    expect(launch.argv).not.toContain('--print');
    expect(launch.cwd).not.toBe(process.cwd());
    expect(launch.hasInjectedKey).toBe(false);
    const requests = JSON.parse(fs.readFileSync(path.join(entry.installDir, 'probe-requests.json'), 'utf8'));
    expect(requests.map((request: { method: string }) => request.method)).toEqual(['initialize', 'session/new']);
    expect(requests[0].params.clientInfo.name).toBe('oxlyc');
  });
  it('does not duplicate streamed text from the full assistant frame', async () => {
    const frames: string[] = [];
    const entry = fakeEntry();
    await runWorkBuddyAgentText(entry, { prompt: 'test', systemPromptAppend: 'role'.repeat(20000), model: 'auto', reasoningEffort: 'high' }, frame => { if (frame.type === 'text') frames.push(frame.text); });
    expect(frames).toEqual(['synthetic response']);
    const args = JSON.parse(fs.readFileSync(path.join(entry.installDir, 'launch.json'), 'utf8')).argv;
    expect(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2)).toEqual(['--effort', 'high']);
  });
  it('returns original BOT/Skill/MCP calls without exposing native execution or partial plans', async () => {
    const entry = fakeEntry(), text: string[] = [];
    const tools = ['write_file', 'skill_view', 'tool_search', 'tool_call', 'memory'].map(name => ({
      type: 'function' as const, function: { name, parameters: { type: 'object', properties: { value: { type: 'string' } } } },
    }));
    const calls = await runWorkBuddyDecision(entry, 'real prior tool result + user request', 'role'.repeat(20000),
      value => text.push(value), new AbortController().signal, 2000, selectChatTools(tools, 'required'), 'auto', undefined, 'max');
    expect(calls?.map(call => call.function.name)).toEqual(tools.map(tool => tool.function.name));
    expect(calls?.every(call => call.function.arguments === '{"value":"actual BOT arguments"}')).toBe(true);
    expect(text).toEqual(['validated reply']);
    const args: string[] = JSON.parse(fs.readFileSync(path.join(entry.installDir, 'launch.json'), 'utf8')).argv;
    expect(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2)).toEqual(['--tools', 'StructuredOutput']);
    expect(args.slice(args.indexOf('--mcp-config'), args.indexOf('--mcp-config') + 2)).toEqual(['--mcp-config', '{"mcpServers":{}}']);
    expect(args).not.toContain('--allowedTools');
    expect(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2)).toEqual(['--effort', 'max']);
    expect(args.join('').length).toBeLessThan(5000);
  });
  it('rejects native names and failed decisions before publishing any user-visible plan', async () => {
    const entry = fakeEntry(), onText = vi.fn();
    const selection = selectChatTools([{ type: 'function', function: { name: 'write_file' } }], 'auto');
    await expect(runWorkBuddyDecision(entry, 'test', '', onText, new AbortController().signal, 2000, selection, 'invalid-model'))
      .rejects.toThrow('未提供的工具');
    await expect(runWorkBuddyDecision(entry, 'test', '', onText, new AbortController().signal, 2000, selection, 'error-model'))
      .rejects.toThrow('调用失败');
    expect(onText).not.toHaveBeenCalled();
    expect(() => buildWorkBuddyArgv(entry, { jsonSchema: {}, mcpFile: 'native-tools.json' })).toThrow('不能同时');
  });
  it('captures a complete short-name proposal before native tool lookup can cause an internal retry', async () => {
    const text: string[] = [];
    const calls = await runWorkBuddyDecision(fakeEntry(), 'test', '', value => text.push(value),
      new AbortController().signal, 2000, selectChatTools([{ type: 'function', function: { name: 'write_file' } }], 'required'), 'raw-tool-model');
    expect(calls?.[0].function).toEqual({ name: 'write_file', arguments: '{"path":"BOT_OWNED","content":"real arguments"}' });
    expect(text).toEqual([]);
  });
  it('waits through native format repair and publishes only the validated decision', async () => {
    const onText = vi.fn(), selection = selectChatTools([{ type: 'function', function: { name: 'terminal' } }], 'required');
    const calls = await runWorkBuddyDecision(fakeEntry(), 'test', '', onText, new AbortController().signal, 2000, selection, 'format-repair-model');
    expect(calls?.[0].function).toEqual({ name: 'terminal', arguments: '{"value":"actual BOT arguments"}' });
    expect(onText.mock.calls).toEqual([['validated reply']]);
    onText.mockClear();
    await expect(runWorkBuddyDecision(fakeEntry(), 'test', '', onText, new AbortController().signal, 2000, selection, 'unrepaired-model'))
      .rejects.toThrow('缺少 content 或 tool_calls');
    expect(onText).not.toHaveBeenCalled();
  });
  it('cancels a structured decision without publishing incomplete tool calls', async () => {
    const abort = new AbortController(), onText = vi.fn();
    const running = runWorkBuddyDecision(fakeEntry(), 'test', '', onText, abort.signal, 2000,
      selectChatTools([{ type: 'function', function: { name: 'terminal' } }], 'required'), 'wait-model');
    setTimeout(() => abort.abort(), 100);
    await expect(running).rejects.toThrow('已取消');
    expect(onText).not.toHaveBeenCalled();
  });
  it('cancels a live worker instead of waiting for its deadline', async () => {
    const abort = new AbortController();
    const running = runWorkBuddyAgentText(fakeEntry(), { prompt: 'test', model: 'wait-model', signal: abort.signal }, () => {});
    setTimeout(() => abort.abort(), 100);
    await expect(running).rejects.toThrow('已取消');
  });
  it('keeps timeout separate from a missing login', async () => {
    const entry = fakeEntry();
    fs.writeFileSync(entry.runtimeScript!, 'setTimeout(()=>{},60000);');
    expect(await checkWorkBuddyLogin(entry, 100)).toMatchObject({ installed: true, loggedIn: false, checkState: 'error' });
    expect(await checkWorkBuddyLogin(null)).toMatchObject({ installed: false, checkState: 'unavailable' });
  });
  it('keeps login separate from an empty model inventory and exposes the CLI default', async () => {
    const state = await checkWorkBuddyLogin(fakeEntry({ initialModels: [] }));
    expect(state).toMatchObject({ loggedIn: true, checkState: 'ready', models: ['auto'] });
    expect(state.modelWarning).toContain('模型目录');
  });
  it('does not send the removed desktop auto ID to the official CLI', () => {
    expect(buildWorkBuddyArgv(fakeEntry(), { model: 'auto' })).not.toContain('--model');
    expect(buildWorkBuddyArgv(fakeEntry(), { model: 'explicit-model' })).toContain('explicit-model');
  });
  it('redacts credentials in generic diagnostics and identifies auth/quota/network failures', () => {
    expect(describeWorkBuddyFailure('server failed token=synthetic-secret')).not.toContain('synthetic-secret');
    expect(describeWorkBuddyFailure('authentication required')).toContain('登录');
    expect(describeWorkBuddyFailure('quota exceeded')).toContain('额度');
    expect(describeWorkBuddyFailure('ECONNRESET')).toContain('网络');
  });
});
