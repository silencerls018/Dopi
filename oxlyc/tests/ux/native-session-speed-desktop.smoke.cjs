// Small paired benchmark: compiled Electron services, preserved old one-shot
// runners versus the default persistent runner. Real account generation calls.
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
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-speed-'));
  const isolated = path.join(temp, 'settings'); fs.mkdirSync(isolated);
  const realSettings = path.join(os.homedir(), 'AppData', 'Roaming', 'Oxlyc');
  const args = process.argv.slice(process.argv.indexOf('--child') + 1);
  const providers = args.filter(value => !value.startsWith('--'));
  if (!providers.length) providers.push('workbuddy', 'antigravity');
  const pairCount = Number(args.find(value => value.startsWith('--pairs='))?.split('=')[1] || 2);
  assert([1, 2].includes(pairCount), 'Use --pairs=1 or --pairs=2');
  const original = Object.fromEntries(providers.map(provider => {
    const file = path.join(realSettings, provider + '-agent.json');
    const bytes = fs.readFileSync(file);
    return [provider, { file, hash: crypto.createHash('sha256').update(bytes).digest('hex'), config: JSON.parse(bytes) }];
  }));
  const proxyFile = path.join(realSettings, 'proxy-prefs.json');
  if (fs.existsSync(proxyFile)) fs.copyFileSync(proxyFile, path.join(isolated, 'proxy-prefs.json'));
  process.env.OXLYC_SETTINGS_DIR = isolated;
  process.env.HERMES_HOME = process.env.HERMES_ROOT_PROFILE_HOME = path.join(temp, 'hermes');
  app.setPath('userData', isolated); app.setAppPath(root);
  const startedAt = new Date();
  const out = path.join(root, '.artifacts', 'native-session-speed', startedAt.toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(out, { recursive: true });
  const evidence = { startedAt: startedAt.toISOString(), realElectron: true, pairsPerProvider: pairCount,
    method: 'Two paired two-turn tasks; order old/new then new/old; saved model/effort and identical application messages, tool definition and actual fixture result in each pair. Legacy preserved runner versus default optimized service. Authentication/setup excluded from HTTP response timing.',
    scope: 'Synthetic history and actual temporary marker read by this diagnostic driver; no live Hermes BOT or Blender task. Native prompt wrappers differ as part of the optimization. Provider cache/network/inference remain uncontrolled. Small sample, no universal speed guarantee.',
    accountGenerationTurns: 0, nativeInternalCallsAndBilledAmount: 'not measured; native usage retained as reported, may be cumulative',
    providers: [], runs: [], passed: false };
  const persist = () => fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(evidence, null, 2));
  const spawn = cp.spawn;
  const childClosures = new Map();
  let activeRun, activeAbort;
  cp.spawn = function (command, argv = [], options) {
    const child = spawn.call(this, command, argv, options);
    if (!activeRun || !argv.includes('--input-format') && !argv.includes('--acp')) return child;
    const run = activeRun;
    const trace = { pid: child.pid, transport: argv.includes('--acp') ? 'acp' : 'stream-json', inputs: [], closed: false, unexpectedNativeTools: 0,
      automaticPermissionBypass: argv.includes('--dangerously-skip-permissions') };
    run.processes.push(trace);
    const write = child.stdin.write, end = child.stdin.end;
    let lastInput;
    const recordInput = chunk => {
      try {
        const data = JSON.parse(String(chunk));
        const text = data.method === 'session/prompt' ? data.params?.prompt?.[0]?.text
          : data.method ? undefined : data.message?.content?.[0]?.text ?? data.message?.content;
        if (typeof text === 'string' && String(chunk) !== lastInput) {
          lastInput = String(chunk);
          trace.inputs.push({ inputAt: Date.now(), inputChars: text.length, repeatedHistory: text.includes('SPEED_HISTORY_BACKGROUND') });
        }
      } catch { /* telemetry contains no raw prompts or credentials */ }
    };
    child.stdin.write = function (chunk) {
      recordInput(chunk);
      return write.apply(this, arguments);
    };
    child.stdin.end = function (chunk) {
      if (typeof chunk === 'string' || Buffer.isBuffer(chunk)) recordInput(chunk);
      return end.apply(this, arguments);
    };
    const closed = new Promise(resolve => child.once('close', resolve));
    childClosures.set(run, [...(childClosures.get(run) || []), closed]);
    let buffer = '';
    child.stdout.on('data', chunk => {
      buffer += chunk.toString(); let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        let frame; try { frame = JSON.parse(line); } catch { continue; }
        const turn = trace.inputs.at(-1); if (!turn) continue;
        turn.firstNativeFrameMs ??= Date.now() - turn.inputAt;
        if (frame.type === 'stream_event' || frame.event === 'step_update' && frame.step_update?.step_type === 'agent_response'
          || frame.method === 'session/update' && frame.params?.update?.sessionUpdate === 'agent_message_chunk')
          turn.firstGenerationFrameMs ??= Date.now() - turn.inputAt;
        if (frame.event === 'step_update' && frame.step_update?.step_type === 'tool' && frame.step_update.tool_name !== 'finish') {
          trace.unexpectedNativeTools++; run.nativeToolViolation = true; activeAbort?.abort();
        }
        if (frame.method === 'session/update' && ['tool_call', 'tool_call_update'].includes(frame.params?.update?.sessionUpdate)) {
          const nativeName = frame.params.update._meta?.['codebuddy.ai/toolName'];
          if (nativeName && nativeName !== 'mcp__hermes__diagnostic_read_marker') {
            trace.unexpectedNativeTools++; run.nativeToolViolation = true; activeAbort?.abort();
          }
        }
        if (frame.type === 'result' || frame.event === 'result') {
          turn.nativeResultMs = Date.now() - turn.inputAt;
          const usage = frame.usage ?? frame.result?.usage;
          if (usage) turn.usage = Object.fromEntries(Object.entries(usage).filter(([, value]) => typeof value === 'number'));
        }
      }
    });
    // This installed WorkBuddy version may log 429 without a terminal result.
    // Detect only its own isolated CLI log, stop this diagnostic promptly, and
    // preserve a status summary. This does not change production error routing.
    let quotaTimer;
    if (run.provider === 'workbuddy' && options?.cwd) {
      const configRoot = path.resolve(options.cwd, '..');
      if (path.dirname(configRoot) === path.resolve(os.tmpdir()) && path.basename(configRoot).startsWith('oxlyc-workbuddy-')) {
        quotaTimer = setInterval(() => {
          try {
            const logs = path.join(configRoot, 'config', 'logs');
            for (const date of fs.readdirSync(logs)) for (const file of fs.readdirSync(path.join(logs, date))) {
              if (!file.endsWith('.log')) continue;
              const log = fs.readFileSync(path.join(logs, date, file), 'utf8');
              if (/Request failed with status code 429/.test(log) && /额度已用尽/.test(log)) {
                run.quota = { httpStatus: 429, message: '额度已用尽', source: 'own isolated native CLI log' };
                activeAbort?.abort(); clearInterval(quotaTimer); return;
              }
            }
          } catch { /* native log creation/cleanup races */ }
        }, 500);
        quotaTimer.unref();
      }
    }
    child.once('close', () => { clearInterval(quotaTimer); trace.closed = true; });
    return child;
  };
  const info = console.info;
  console.info = (...args) => {
    if (args[0] === '[native-decision-session]' || args[0] === '[qoder-session]') {
      try { activeRun?.sessionEvents.push(JSON.parse(args[1])); } catch { /* no raw data */ }
    }
    info(...args);
  };
  const tool = { type: 'function', function: { name: 'diagnostic_read_marker',
    description: 'Ask the outer diagnostic driver to read its temporary marker. No arguments. The outer driver executes it and returns the actual result.',
    parameters: { type: 'object', properties: {}, additionalProperties: false } } };
  const history = Array.from({ length: 24 }, (_, i) => `第${i + 1}段背景资料：本诊断仅核对外部临时标记的真实回执，不需要访问任何项目、文件路径、浏览器或终端。先提出读取建议，收到结果后准确引用内容。`).join('\n');
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  let disable;
  app.whenReady().then(async () => {
    for (const provider of providers) {
      const config = original[provider].config;
      const status = { provider, model: config.model, effort: config.reasoningEffort || 'inline in model/default', measured: false };
      evidence.providers.push(status); persist();
      try {
        const service = require(path.join(root, `dist-electron/ai/${provider === 'workbuddy' ? 'workbuddyAgent' : 'antigravityAgent'}/service.js`));
        const worker = require(path.join(root, `dist-electron/ai/${provider === 'workbuddy' ? 'workbuddyAgent' : 'antigravityAgent'}/workerLaunch.js`));
        let options = { port: 0, resyncProfiles: () => {}, requestTimeoutMs: 120000 };
        if (provider === 'workbuddy') {
          const { resolveWorkBuddyEntry } = require(path.join(root, 'dist-electron/ai/workbuddyAgent/installationDiscovery.js'));
          const entry = resolveWorkBuddyEntry(config.executablePath || '', ['E:/WorkBuddy/WorkBuddy.exe']); assert(entry, 'WorkBuddy missing');
          options.resolveEntry = () => entry;
          const login = await service.getWorkBuddyAgentStatus(true, options); assert(login.loggedIn, login.message);
          // Reuse the actual probe response; this is not a model/login mock.
          options.probe = async () => login;
          assert((await service.configureWorkBuddyAgent({ model: config.model, reasoningEffort: config.reasoningEffort }, options)).ok);
          disable = () => service.setWorkBuddyAgentEnabled(false, options);
        } else {
          const ready = await service.refreshAntigravityAgentModels(true, options); assert(ready.ok, ready.error);
          assert((await service.configureAntigravityAgent({ model: config.model }, options)).ok);
          disable = () => service.setAntigravityAgentEnabled(false, options);
        }
        status.loginReady = true;
        for (let pair = 0; pair < pairCount; pair++) {
          const marker = 'SPEED_MARKER_' + crypto.randomBytes(8).toString('hex');
          const markerFile = path.join(temp, `marker-${provider}-${pair}.txt`); fs.writeFileSync(markerFile, marker);
          const initial = [{ role: 'system', content: 'You are a diagnostic decision model. Propose only the provided outer-driver tool; never call native CLI tools. Return no extra explanations.' },
            { role: 'user', content: 'SPEED_HISTORY_BACKGROUND\n' + history }, { role: 'assistant', content: '已收到背景资料。' },
            { role: 'user', content: '先只提出一个 diagnostic_read_marker 调用，参数 {}，content 为空。真实回执是 JSON 对象，从其 content 字段取出字符串作为标记，不把整个对象或 readOnly 元数据当作标记。然后直接回答 SPEED_OK:<该标记字符串>，不要再次调用工具、不要猜测、不要解释。' }];
          for (const mode of pair === 0 ? ['legacy', 'optimized'] : ['optimized', 'legacy']) {
            activeRun = { provider, pair: pair + 1, mode, processes: [], sessionEvents: [], responses: [], passed: false,
              initialMessagesHash: crypto.createHash('sha256').update(JSON.stringify(initial)).digest('hex') };
            const run = activeRun; evidence.runs.push(run); persist();
            const runOptions = { ...options, ...(mode === 'legacy' ? { runAgent: provider === 'workbuddy' ? worker.runWorkBuddyDecision : worker.runAntigravityText } : {}) };
            const enabled = provider === 'workbuddy' ? await service.setWorkBuddyAgentEnabled(true, runOptions) : await service.setAntigravityAgentEnabled(true, runOptions);
            assert(enabled.ok, enabled.error);
            const settings = provider === 'workbuddy' ? service.readWorkBuddySettings() : service.readAntigravityAgentSettings();
            const messages = structuredClone(initial);
            console.log(`START ${provider} pair=${pair + 1} ${mode} model=${config.model} effort=${status.effort}`);
            try {
              for (let turn = 0; turn < 2; turn++) {
                evidence.accountGenerationTurns++;
                const controller = new AbortController(); activeAbort = controller;
                const timer = setTimeout(() => controller.abort(), 125000), start = Date.now();
                let response, body;
                try {
                  response = await fetch(enabled.status.baseUrl + '/chat/completions', { method: 'POST', signal: controller.signal,
                    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + settings.token },
                    body: JSON.stringify({ model: provider + '-agent', tools: [tool], messages, tool_choice: turn === 0 ? 'required' : 'auto',
                      ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}) }) });
                  body = await response.json();
                } finally { clearTimeout(timer); activeAbort = undefined; }
                assert.equal(response.status, 200, body.error?.message);
                const message = body.choices[0].message;
                const result = { turn: turn + 1, elapsedMs: Date.now() - start, toolCount: message.tool_calls?.length ?? 0 };
                run.responses.push(result); messages.push(message);
                if (turn === 0) {
                  assert.equal(message.tool_calls?.length, 1); assert.equal(message.tool_calls[0].function.name, tool.function.name);
                  assert.deepEqual(JSON.parse(message.tool_calls[0].function.arguments), {});
                  assert.equal(message.content || '', '', 'Unexpected proposal prose changes the paired continuation');
                  messages.push({ role: 'tool', tool_call_id: message.tool_calls[0].id,
                    content: JSON.stringify({ content: fs.readFileSync(markerFile, 'utf8'), readOnly: true }) });
                } else {
                  assert(!message.tool_calls?.length); assert.equal(message.content?.trim(), 'SPEED_OK:' + marker);
                }
                console.log(`TURN ${provider} ${mode} pair=${pair + 1} turn=${turn + 1} elapsedMs=${result.elapsedMs}`); persist();
              }
              await disable();
              // Legacy runners resolve immediately after kill(), before the
              // asynchronous close event. Await cleanup outside response timing.
              let closeTimer;
              try { await Promise.race([Promise.all(childClosures.get(run)), new Promise((_, reject) => {
                closeTimer = setTimeout(() => reject(Error('CLI cleanup did not finish')), 3000);
              })]); } finally { clearTimeout(closeTimer); }
              run.actualProcessReuse = run.processes.length === 1 && (run.processes[0].inputs.length === 2
                || run.sessionEvents.some(event => event.reused === true));
              assert.equal(run.processes.length, mode === 'legacy' || !run.actualProcessReuse ? 2 : 1, 'Unexpected process reuse boundary');
              if (mode === 'optimized') {
                if (provider === 'workbuddy') assert(run.actualProcessReuse, 'WorkBuddy ACP must reuse one process for this same-task continuation');
                if (run.actualProcessReuse) {
                  if (run.processes[0].inputs[1]) assert.equal(run.processes[0].inputs[1].repeatedHistory, false);
                  else run.continuationDelivery = 'Actual MCP facade result; no second native prompt or full history';
                  assert(run.sessionEvents.some(event => event.reused === true));
                } else run.reuseLimitation = 'Validated decision compatibility path closes before delayed native completion; process reuse is not claimed';
              }
              assert(run.processes.every(process => process.closed && !process.automaticPermissionBypass && !process.unexpectedNativeTools));
              run.totalMs = run.responses.reduce((sum, response) => sum + response.elapsedMs, 0); run.passed = true;
            } catch (error) {
              run.error = run.quota ? 'WorkBuddy native HTTP 429: 额度已用尽' : String(error.message).slice(0, 1500);
              throw Error(run.error);
            } finally { await disable().catch(() => {}); persist(); }
          }
        }
        const runs = evidence.runs.filter(run => run.provider === provider && run.passed);
        const summary = {};
        for (const mode of ['legacy', 'optimized']) {
          const matching = runs.filter(run => run.mode === mode);
          summary[mode] = { samples: matching.length, firstTurnMeanMs: mean(matching.map(run => run.responses[0].elapsedMs)),
            continuationMeanMs: mean(matching.map(run => run.responses[1].elapsedMs)), totalMeanMs: mean(matching.map(run => run.totalMs)) };
        }
        summary.continuationReductionPercent = (1 - summary.optimized.continuationMeanMs / summary.legacy.continuationMeanMs) * 100;
        summary.totalReductionPercent = (1 - summary.optimized.totalMeanMs / summary.legacy.totalMeanMs) * 100;
        status.summary = summary; status.measured = true;
        console.log('SUMMARY ' + JSON.stringify({ provider, ...summary }));
      } catch (error) { status.error = String(error.message).slice(0, 1500); console.error('UNMEASURED ' + provider + ': ' + status.error); }
      finally { if (disable) await disable().catch(() => {}); disable = undefined; activeRun = undefined; persist(); }
    }
    evidence.passed = evidence.providers.every(status => status.measured);
  }).catch(error => { evidence.error = String(error.message).slice(0, 1500); }).finally(async () => {
    if (disable) await disable().catch(() => {});
    evidence.finishedAt = new Date().toISOString();
    evidence.savedSettingsUnchanged = Object.values(original).every(value => crypto.createHash('sha256').update(fs.readFileSync(value.file)).digest('hex') === value.hash);
    evidence.passed = evidence.passed && evidence.savedSettingsUnchanged; persist();
    fs.writeFileSync(path.join(root, '.artifacts', 'native-session-speed', 'latest.json'), JSON.stringify({ resultPath: path.join(out, 'result.json') }, null, 2));
    if (path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-native-speed-'))
      await fs.promises.rm(temp, { recursive: true, force: true }).catch(() => {});
    console.log('EVIDENCE ' + path.join(out, 'result.json'));
    app.exit(evidence.passed ? 0 : 1);
  });
}
