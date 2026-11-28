// Compiled production services in a separate Electron process. Four short real
// outer generation turns maximum; native internal requests/retries are not
// counted. Only this run's fixture file is read by the outer driver.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const cp = require('node:child_process'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const root = process.cwd();
if (!process.argv.includes('--child')) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = cp.spawn(require('electron'), [__filename, '--child', ...process.argv.slice(2)],
    { cwd: root, env, windowsHide: true, stdio: 'inherit' });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app } = require('electron');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-reuse-'));
  const isolated = path.join(temp, 'settings'); fs.mkdirSync(isolated);
  const realSettings = path.join(os.homedir(), 'AppData', 'Roaming', 'Oxlyc');
  const requested = process.argv.slice(process.argv.indexOf('--child') + 1);
  const providers = requested.length ? requested : ['workbuddy', 'antigravity'];
  const saved = Object.fromEntries(providers.map(provider => {
    const file = path.join(realSettings, provider + '-agent.json');
    const bytes = fs.readFileSync(file);
    return [provider, { file, hash: crypto.createHash('sha256').update(bytes).digest('hex'), config: JSON.parse(bytes) }];
  }));
  const markerFile = path.join(temp, 'marker.txt');
  fs.writeFileSync(markerFile, 'SESSION_MARKER_' + crypto.randomBytes(8).toString('hex'));
  process.env.OXLYC_SETTINGS_DIR = isolated;
  process.env.HERMES_HOME = process.env.HERMES_ROOT_PROFILE_HOME = path.join(temp, 'hermes');
  app.setPath('userData', isolated); app.setAppPath(root);
  const out = path.join(root, '.artifacts', 'native-session-reuse'); fs.mkdirSync(out, { recursive: true });
  const evidence = { realElectron: true, compiledDefaultServices: true, accountGenerationTurns: 0,
    toolExecutor: 'outer diagnostic driver reading its own temporary fixture; no real BOT task or Blender access',
    results: [], passed: false };
  const originalSpawn = cp.spawn;
  cp.spawn = function (command, args = [], options) {
    const child = originalSpawn.call(this, command, args, options);
    if (!(args.includes('--print') && /WorkBuddy/i.test(command)) && !(/agy(\.exe)?$/i.test(command) && args.includes('--input-format'))) return child;
    const item = evidence.results.at(-1);
    if (!item) return child;
    const trace = { pid: child.pid, schema: args.includes('--json-schema'), partial: [], closed: false,
      nativeTools: args.includes('--tools') ? args[args.indexOf('--tools') + 1] : 'agy built-ins cannot be disabled',
      emptyMcp: args.includes('--mcp-config') ? args[args.indexOf('--mcp-config') + 1] === '{"mcpServers":{}}' : undefined,
      automaticPermissionBypass: args.includes('--dangerously-skip-permissions') };
    item.generations.push(trace);
    let inputAt = Date.now(), first = true, buffer = '';
    const write = child.stdin.write;
    child.stdin.write = function (chunk) {
      try {
        const request = JSON.parse(String(chunk));
        const text = request.message?.content?.[0]?.text ?? request.message?.content;
        if (typeof text === 'string') {
          inputAt = Date.now(); first = true; evidence.accountGenerationTurns++;
          trace.partial.push({ inputChars: text.length, oldHistoryRepeated: text.includes('HISTORY_ONLY_FIRST_REQUEST') });
        }
      } catch { /* no raw content or credentials in evidence */ }
      return write.apply(this, arguments);
    };
    child.stdout.on('data', chunk => {
      buffer += chunk.toString(); let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        let frame; try { frame = JSON.parse(line); } catch { continue; }
        const turn = trace.partial.at(-1); if (!turn) continue;
        const kind = frame.event?.type || frame.event || frame.type || 'unknown';
        turn.frames ??= {}; turn.frames[kind] = (turn.frames[kind] || 0) + 1;
        if (frame.type === 'error') {
          const detail = String(frame.error || frame.message || '');
          turn.errorCategory = /ECONN|ENOTFOUND|ETIMEDOUT|fetch failed|network/i.test(detail) ? 'network'
            : /auth|401|login/i.test(detail) ? 'auth' : /quota|credits|429/i.test(detail) ? 'quota' : 'other';
        }
        if (first) { turn.firstNativeFrameMs = Date.now() - inputAt; first = false; }
        if (frame.type === 'result' || frame.event === 'result') {
          turn.nativeResultMs = Date.now() - inputAt;
          const usage = frame.usage ?? frame.result?.usage;
          if (usage) turn.usage = Object.fromEntries(Object.entries(usage).filter(([, value]) => typeof value === 'number'));
        }
      }
    });
    child.once('close', () => { trace.closed = true; });
    return child;
  };
  const info = console.info;
  console.info = (...args) => {
    if (args[0] === '[native-decision-session]') {
      try { evidence.results.at(-1)?.sessionEvents.push(JSON.parse(args[1])); } catch { /* diagnostic only */ }
    }
    info(...args);
  };
  const tool = { type: 'function', function: { name: 'diagnostic_read_marker',
    description: 'Ask the OUTER driver to read its temporary fixture marker. Returns the actual file content; no arguments.',
    parameters: { type: 'object', properties: {}, additionalProperties: false } } };
  const services = [];
  app.whenReady().then(async () => {
    for (const provider of providers) {
      const item = { provider, model: saved[provider].config.model, effort: saved[provider].config.reasoningEffort,
        generations: [], sessionEvents: [], responses: [], passed: false };
      evidence.results.push(item);
      let service, options, disable;
      try {
        if (provider === 'workbuddy') {
          service = require(path.join(root, 'dist-electron/ai/workbuddyAgent/service.js'));
          const { resolveWorkBuddyEntry } = require(path.join(root, 'dist-electron/ai/workbuddyAgent/installationDiscovery.js'));
          const entry = resolveWorkBuddyEntry(saved[provider].config.executablePath || '', ['E:/WorkBuddy/WorkBuddy.exe']);
          assert(entry, 'WorkBuddy missing');
          options = { port: 0, resolveEntry: () => entry, resyncProfiles: () => {} };
          const status = await service.getWorkBuddyAgentStatus(true, options); assert(status.loggedIn, status.message);
          item.loginReady = true;
          const configured = await service.configureWorkBuddyAgent({ executablePath: entry.hostExe,
            model: item.model, reasoningEffort: item.effort }, options); assert(configured.ok, configured.error);
          disable = () => service.setWorkBuddyAgentEnabled(false, { ...options, probe: async () => ({ installed: true,
            loggedIn: true, checkState: 'ready', message: '', models: [item.model] }) });
        } else {
          service = require(path.join(root, 'dist-electron/ai/antigravityAgent/service.js'));
          options = { port: 0, resyncProfiles: () => {} };
          const ready = await service.refreshAntigravityAgentModels(true, options); assert(ready.ok, ready.error);
          item.loginReady = ready.status.loggedIn;
          const configured = await service.configureAntigravityAgent({ model: item.model }, options); assert(configured.ok, configured.error);
          disable = () => service.setAntigravityAgentEnabled(false, options);
        }
        services.push(disable);
        const enabled = provider === 'workbuddy' ? await service.setWorkBuddyAgentEnabled(true, options) : await service.setAntigravityAgentEnabled(true, options);
        assert(enabled.ok, enabled.error);
        const settings = provider === 'workbuddy' ? service.readWorkBuddySettings() : service.readAntigravityAgentSettings();
        const messages = [{ role: 'system', content: 'You are a diagnostic decision model. Use only the supplied BOT tool proposals, executed by the outer driver. Never use native CLI tools.' },
          { role: 'user', content: 'HISTORY_ONLY_FIRST_REQUEST. Propose exactly one diagnostic_read_marker call. Wait for the real result. Then reply exactly SESSION_REUSE_OK marker=<the exact returned content>. Do not guess the marker, do not call any other tool, do not repeat a successful call.' }];
        for (let turn = 0; turn < 2; turn++) {
          const startedAt = Date.now();
          const response = await fetch(enabled.status.baseUrl + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(120000),
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + settings.token },
            body: JSON.stringify({ model: provider + '-agent', tools: [tool], messages, tool_choice: turn === 0 ? 'required' : 'auto',
              ...(item.effort ? { reasoning_effort: item.effort } : {}) }) });
          const body = await response.json(); assert.equal(response.status, 200, body.error?.message);
          const message = body.choices[0].message;
          item.responses.push({ elapsedMs: Date.now() - startedAt, toolCount: message.tool_calls?.length ?? 0 });
          messages.push(message);
          if (turn === 0) {
            assert.equal(message.tool_calls?.length, 1, 'Expected exactly one fixture read proposal');
            const call = message.tool_calls[0]; assert.equal(call.function.name, tool.function.name);
            assert.deepEqual(JSON.parse(call.function.arguments), {});
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ content: fs.readFileSync(markerFile, 'utf8'), readOnly: true }) });
          } else {
            assert(!message.tool_calls?.length, 'Unexpected repeated tool proposal');
            assert.equal(message.content?.trim(), 'SESSION_REUSE_OK marker=' + fs.readFileSync(markerFile, 'utf8'));
          }
        }
        await disable(); services.pop();
        assert.equal(item.generations.length, 1, 'Process was not reused');
        assert.equal(item.generations[0].partial.length, 2, 'Expected two turns in one process');
        assert.equal(item.generations[0].partial[1].oldHistoryRepeated, false);
        assert(item.sessionEvents.some(event => event.reused === true), 'No actual session reuse event');
        assert(item.generations.every(generation => generation.closed), 'Generation process not released');
        assert(item.generations.every(generation => !generation.automaticPermissionBypass));
        if (provider === 'workbuddy') assert(item.generations.every(generation => generation.nativeTools === 'StructuredOutput' && generation.emptyMcp));
        item.passed = true;
        console.log(`PASS ${provider}: same process for two model decisions, real fixture result, no duplicate full history`);
      } catch (error) { item.error = error.message; console.error(`FAIL ${provider}: ${error.message}`); }
    }
    evidence.passed = evidence.results.every(item => item.passed);
  }).catch(error => { evidence.error = error.message; console.error(error.message); }).finally(async () => {
    for (const disable of services) await disable().catch(() => {});
    evidence.savedSettingsUnchanged = Object.values(saved).every(value =>
      crypto.createHash('sha256').update(fs.readFileSync(value.file)).digest('hex') === value.hash);
    evidence.passed = evidence.passed && evidence.savedSettingsUnchanged;
    fs.writeFileSync(path.join(out, 'desktop-result.json'), JSON.stringify(evidence, null, 2));
    fs.writeFileSync(path.join(out, 'desktop-result-' + providers.join('-') + '.json'), JSON.stringify(evidence, null, 2));
    if (path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-native-reuse-'))
      await fs.promises.rm(temp, { recursive: true, force: true }).catch(() => {});
    app.exit(evidence.passed ? 0 : 1);
  });
}
