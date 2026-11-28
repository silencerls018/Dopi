// Real Electron + compiled default service + synthetic native ACP CLI. The MCP
// facade must park a tool proposal until the outer driver supplies a real read.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const cp = require('node:child_process'), assert = require('node:assert/strict');
if (!process.argv.includes('--child')) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = cp.spawn(require('electron'), [__filename, '--child'], { env, windowsHide: true, stdio: 'inherit' });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app } = require('electron');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-acp-loop-'));
  process.env.OXLYC_SETTINGS_DIR = path.join(temp, 'settings'); fs.mkdirSync(process.env.OXLYC_SETTINGS_DIR);
  process.env.HERMES_HOME = process.env.HERMES_ROOT_PROFILE_HOME = path.join(temp, 'hermes');
  app.setPath('userData', process.env.OXLYC_SETTINGS_DIR); app.setAppPath(process.cwd());
  const script = path.join(temp, 'native.cjs');
  fs.writeFileSync(script, `
const fs=require('node:fs'),path=require('node:path');
const argv=process.argv.slice(2),root=__dirname;
const config=JSON.parse(fs.readFileSync(argv[argv.indexOf('--mcp-config')+1],'utf8')).mcpServers.hermes;
const send=frame=>console.log(JSON.stringify({jsonrpc:'2.0',...frame}));
const update=value=>send({method:'session/update',params:{sessionId:'fixture',update:value}});
fs.writeFileSync(path.join(root,'launch.json'),JSON.stringify({argv:argv.filter((_,i)=>argv[i-1]!=='--mcp-config'),pid:process.pid}));
require('node:readline').createInterface({input:process.stdin}).on('line',async line=>{
 const r=JSON.parse(line); fs.appendFileSync(path.join(root,'inputs.jsonl'),JSON.stringify({method:r.method})+'\\n');
 if(r.method==='initialize')send({id:r.id,result:{protocolVersion:1}});
 if(r.method==='session/new')send({id:r.id,result:{sessionId:'fixture',models:{currentModelId:'fixture-model'}}});
 if(r.method!=='session/prompt')return;
 update({sessionUpdate:'tool_call',toolCallId:'native-proposal',_meta:{'codebuddy.ai/toolName':'mcp__hermes__fixture_read'}});
 const response=await fetch(config.url,{method:'POST',headers:config.headers,body:JSON.stringify({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'fixture_read',arguments:{}}})});
 const result=await response.json();
 fs.writeFileSync(path.join(root,'receipt.json'),JSON.stringify(result.result));
 update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'READ_OK:'+JSON.parse(result.result.content[0].text).content}});
 send({id:r.id,result:{stopReason:'end_turn'}});
});
`);
  const processes = [], spawn = cp.spawn;
  cp.spawn = function(command, args, options) {
    const child = spawn.call(this, command, args, options);
    if (args[0] === script) {
      const item = { pid: child.pid, closed: false }; processes.push(item);
      child.once('close', () => { item.closed = true; });
    }
    return child;
  };
  const evidence = { realElectron: true, compiledDefaultService: true, accountGenerationTurns: 0,
    processes, passed: false }; let service, options;
  app.whenReady().then(async () => {
    service = require(path.join(process.cwd(), 'dist-electron/ai/workbuddyAgent/service.js'));
    options = { port: 0, resyncProfiles: () => {}, requestTimeoutMs: 5000,
      resolveEntry: () => ({ hostExe: process.execPath, runtimeScript: script, installDir: temp }),
      probe: async () => ({ installed: true, loggedIn: true, checkState: 'ready', message: '', models: ['fixture-model'], reasoningEfforts: ['low'] }) };
    const configured = await service.configureWorkBuddyAgent({ model: 'fixture-model', reasoningEffort: 'low' }, options);
    assert(configured.ok, configured.error);
    const opened = await service.setWorkBuddyAgentEnabled(true, options); assert(opened.ok);
    const tools = [{ type: 'function', function: { name: 'fixture_read', parameters: { type: 'object', properties: {} } } }];
    const messages = [{ role: 'system', content: 'fixture role' }, { role: 'user', content: 'read the diagnostic marker' }];
    const request = async choice => {
      const response = await fetch(opened.status.baseUrl + '/chat/completions', { method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + service.readWorkBuddySettings().token },
        body: JSON.stringify({ model: 'workbuddy-agent', messages, tools, tool_choice: choice }) });
      const body = await response.json(); assert.equal(response.status, 200, body.error?.message); return body.choices[0].message;
    };
    const proposal = await request('required'); assert.equal(proposal.tool_calls.length, 1);
    assert.equal(proposal.tool_calls[0].function.name, 'fixture_read');
    assert(!fs.existsSync(path.join(temp, 'receipt.json')), 'Facade invented a tool result before Hermes supplied one');
    assert.equal(processes.length, 1); assert.equal(processes[0].closed, false);
    const markerFile = path.join(temp, 'marker.txt'); fs.writeFileSync(markerFile, 'ACTUAL_DIAGNOSTIC_RECEIPT');
    messages.push(proposal, { role: 'tool', tool_call_id: proposal.tool_calls[0].id,
      content: JSON.stringify({ content: fs.readFileSync(markerFile, 'utf8'), readOnly: true }) });
    const reply = await request('auto'); assert.equal(reply.content, 'READ_OK:ACTUAL_DIAGNOSTIC_RECEIPT'); assert(!reply.tool_calls?.length);
    await service.setWorkBuddyAgentEnabled(false, options);
    assert.equal(processes.length, 1); assert(processes[0].closed);
    const methods = fs.readFileSync(path.join(temp, 'inputs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line).method);
    assert.equal(methods.filter(method => method === 'session/prompt').length, 1);
    const argv = JSON.parse(fs.readFileSync(path.join(temp, 'launch.json'), 'utf8')).argv;
    assert(argv.includes('--acp')); assert(!argv.includes('--print')); assert(!argv.includes('--json-schema'));
    assert.equal(argv[argv.indexOf('--tools') + 1], '');
    evidence.parkedUntilRealReceipt = true; evidence.nativePrompts = 1; evidence.outerTurns = 2; evidence.passed = true;
    console.log('PASS compiled WorkBuddy ACP: one process, parked proposal, actual outer receipt, no second prompt/history, shutdown awaited');
  }).catch(error => { evidence.error = error.message; console.error(error.message); }).finally(async () => {
    if (service && options) await service.setWorkBuddyAgentEnabled(false, options).catch(() => {});
    const out = path.join(process.cwd(), '.artifacts/native-session-speed'); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'acp-tool-loop-offline-result.json'), JSON.stringify(evidence, null, 2));
    if (path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-acp-loop-'))
      await fs.promises.rm(temp, { recursive: true, force: true }).catch(() => {});
    app.exit(evidence.passed ? 0 : 1);
  });
}
