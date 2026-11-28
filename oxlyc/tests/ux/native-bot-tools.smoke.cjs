// Real installed models, ordinary OpenAI BOT endpoints, real read-only Blender.
// File/terminal checks are confined to this run's temporary directory.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const root = process.cwd();
const source = process.env.NATIVE_TOOLS_SOURCE === '1';
if (source) require('tsx/cjs');
const load = file => require(path.join(root, source ? 'electron' : 'dist-electron', file + (source ? '.ts' : '.js')));
const { startQoderAgentServer } = load('ai/qoderAgent/chatServer');
const { QoderContinuousSessions } = load('ai/qoderAgent/continuousSession');
const { resolveQoderAgentEntry } = load('ai/qoderAgent/workerLaunch');
const { resolveWorkBuddyEntry } = load('ai/workbuddyAgent/installationDiscovery');
const { runWorkBuddyDecision } = load('ai/workbuddyAgent/workerLaunch');
const { resolveAntigravityAgentEntry, runAntigravityText } = load('ai/antigravityAgent/workerLaunch');
const settings = path.join(os.homedir(), 'AppData', 'Roaming', 'Oxlyc');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-tools-smoke-'));
const output = path.join(root, '.artifacts', 'native-bot-tools');
const diagnosticFile = path.join(temp, 'tool-result.txt');
const command = 'Write-Output BOT_TERMINAL_OK';
const readScene = () => new Promise((resolve, reject) => {
  const socket = net.createConnection({ host: '127.0.0.1', port: 9876 });
  let buffer = Buffer.alloc(0), settled = false;
  const finish = (error, result) => { if (settled) return; settled = true; socket.destroy(); error ? reject(error) : resolve(result); };
  socket.setTimeout(15000, () => finish(new Error('Blender read-only diagnostic timed out')));
  socket.once('error', error => finish(error));
  socket.once('connect', () => socket.write(JSON.stringify({ type: 'execute', strict_json: true,
    code: 'import bpy\nresult = {"blender_version": bpy.app.version_string, "object_count": len(bpy.context.scene.objects), "frame_current": bpy.context.scene.frame_current, "dirty": bpy.data.is_dirty}',
  }) + '\0'));
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]); const end = buffer.indexOf(0); if (end < 0) return;
    try { const response = JSON.parse(buffer.subarray(0, end)); assert.equal(response.status, 'ok'); finish(null, response.result); }
    catch (error) { finish(error); }
  });
});
const tool = (name, description, properties = {}, required = []) => ({ type: 'function', function: { name, description,
  parameters: { type: 'object', properties, required, additionalProperties: false } } });
const tools = [
  tool('blender_get_objects_summary', 'Read the CURRENT running Blender scene; returns actual object_count and version. No modifications.'),
  tool('write_file', 'Write the diagnostic file. Call once with content BOT_FILE_OK.', { path: { type: 'string' }, content: { type: 'string' } }, ['path', 'content']),
  tool('read_file', 'Read the diagnostic file AFTER write_file succeeds.', { path: { type: 'string' } }, ['path']),
  tool('terminal', 'Run the PowerShell diagnostic command once.', { command: { type: 'string' } }, ['command']),
];
const execute = async call => {
  const args = JSON.parse(call.function.arguments);
  switch (call.function.name) {
    case 'blender_get_objects_summary': return readScene();
    case 'write_file': assert.equal(path.resolve(args.path), diagnosticFile); assert.equal(args.content, 'BOT_FILE_OK'); fs.writeFileSync(diagnosticFile, args.content); return { success: true };
    case 'read_file': assert.equal(path.resolve(args.path), diagnosticFile); return { content: fs.readFileSync(diagnosticFile, 'utf8') };
    case 'terminal': assert.equal(args.command, command); return { stdout: cp.execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8', windowsHide: true }).trim() };
    default: throw new Error('Unexpected diagnostic tool');
  }
};
const requested = process.argv.slice(2);
const providers = requested.length ? requested : ['antigravity', 'qoder', 'workbuddy'];
const evidence = { source, realModels: true, realBlender: true, sceneWrites: 0, temporaryDirectory: temp, results: [] };
(async () => {
  fs.mkdirSync(output, { recursive: true });
  evidence.before = await readScene();
  for (const provider of providers) {
    const config = JSON.parse(fs.readFileSync(path.join(settings, provider + '-agent.json'), 'utf8'));
    const entry = provider === 'antigravity' ? resolveAntigravityAgentEntry() : provider === 'qoder' ? resolveQoderAgentEntry()
      : resolveWorkBuddyEntry(config.executablePath || '', ['E:/WorkBuddy/WorkBuddy.exe']);
    assert(entry, provider + ' installation missing');
    const sessions = provider === 'qoder' ? new QoderContinuousSessions({ label: provider, log: () => {} }) : undefined;
    const started = await startQoderAgentServer({ port: 0, backendName: provider, modelKey: provider + '-agent',
      allowHermesPlaceholder: false, resolveEntry: () => entry, getModel: () => config.model, getReasoningEffort: () => 'low',
      requestTimeoutMs: 180000, ...(sessions ? { sessions } : { runAgent: provider === 'workbuddy' ? runWorkBuddyDecision : runAntigravityText }),
    });
    assert(started.ok, started.error); const handle = started.handle;
    const item = { provider, model: config.model, calls: [], responses: [], passed: false };
    evidence.results.push(item);
    const messages = [{ role: 'user', content: `This is a BOT tool integration diagnostic. Use ONLY the provided BOT tools, never your native tools. Perform these in order: (1) read the CURRENT Blender scene via blender_get_objects_summary; (2) write_file path ${JSON.stringify(diagnosticFile)} with content BOT_FILE_OK; (3) read_file the same path; (4) terminal with command ${JSON.stringify(command)}. You must actually call all four tools. After real results return, reply exactly: BOT_TOOLS_OK count=<actual object_count> file=BOT_FILE_OK terminal=BOT_TERMINAL_OK. Do not do any other work.` }];
    try {
      for (let turn = 0; turn < 8; turn++) {
        const response = await fetch(handle.baseUrl + '/chat/completions', { method: 'POST', headers: {
          'content-type': 'application/json', authorization: 'Bearer ' + handle.token,
        }, body: JSON.stringify({ model: provider + '-agent', messages, tools, tool_choice: turn === 0 ? 'required' : 'auto' }) });
        const body = await response.json(); assert.equal(response.status, 200, JSON.stringify(body));
        const message = body.choices[0].message; messages.push(message);
        item.responses.push({ finish_reason: body.choices[0].finish_reason, content: message.content });
        if (!message.tool_calls?.length) { item.finalText = message.content || ''; break; }
        for (const call of message.tool_calls) {
          const result = await execute(call); item.calls.push({ name: call.function.name, result });
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
          console.log(provider + ': real ' + call.function.name + ' result returned to model');
        }
      }
      for (const expected of tools.map(t => t.function.name)) assert(item.calls.some(call => call.name === expected), provider + ' did not call ' + expected);
      assert(item.finalText?.includes('BOT_TOOLS_OK') && item.finalText.includes('BOT_FILE_OK') && item.finalText.includes('BOT_TERMINAL_OK'), provider + ' failed result continuation');
      const scene = item.calls.find(call => call.name === 'blender_get_objects_summary').result;
      assert(item.finalText.includes(String(scene.object_count)), provider + ' did not use the real scene count');
      item.passed = true; console.log('PASS: ' + provider + ' (' + config.model + ') Blender/file/terminal + real result continuation');
    } finally { await handle.close(); }
  }
  evidence.after = await readScene();
  assert.deepEqual(evidence.after, evidence.before, 'Blender scene state changed during the diagnostic');
  evidence.passed = true;
})().catch(error => { evidence.error = error.message; process.exitCode = 1; console.error(error.message); }).finally(() => {
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, providers.join('-') + (source ? '-source' : '-build') + '.json'), JSON.stringify(evidence, null, 2));
  // Preserve the evidence; remove only this run's verified temporary directory.
  if (path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-bot-tools-smoke-')) fs.rmSync(temp, { recursive: true, force: true });
});
