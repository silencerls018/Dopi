// One real formatter request. Diagnose whether open stdin prevents a terminal
// result; no original BOT tool is executed and no account/default is changed.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), cp = require('node:child_process');
if (!process.argv.includes('--child')) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = cp.spawn(require('electron'), [__filename, '--child'], { env, windowsHide: true, stdio: 'inherit' });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app } = require('electron');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-workbuddy-boundary-'));
  fs.mkdirSync(path.join(temp, 'settings')); process.env.OXLYC_SETTINGS_DIR = path.join(temp, 'settings');
  app.setPath('userData', process.env.OXLYC_SETTINGS_DIR); app.setAppPath(process.cwd());
  const real = path.join(os.homedir(), 'AppData/Roaming/Oxlyc');
  const saved = JSON.parse(fs.readFileSync(path.join(real, 'workbuddy-agent.json'), 'utf8'));
  if (fs.existsSync(path.join(real, 'proxy-prefs.json'))) fs.copyFileSync(path.join(real, 'proxy-prefs.json'), path.join(temp, 'settings/proxy-prefs.json'));
  const out = path.join(process.cwd(), '.artifacts/native-session-speed/workbuddy-boundary-result.json');
  const evidence = { model: saved.model, effort: saved.reasoningEffort, accountGenerationTurns: 1, frames: {}, decisions: [], terminalResults: [], logs: [] };
  const tool = { type: 'function', function: { name: 'diagnostic_read_marker', description: 'Outer driver reads its temporary marker. No arguments.', parameters: { type: 'object', properties: {}, additionalProperties: false } } };
  const selection = { required: true, tools: [tool] };
  let child, worker, root, startedAt, eofTimer, fallback;
  const spawn = cp.spawn;
  cp.spawn = function (command, args, options) {
    child = spawn.call(this, command, args, options); root = path.resolve(options.cwd, '..');
    let buffer = '';
    const { WorkBuddyDecisionReader } = require(path.join(process.cwd(), 'dist-electron/ai/workbuddyAgent/decisionProtocol.js'));
    const reader = new WorkBuddyDecisionReader(selection);
    child.stdout.on('data', chunk => {
      buffer += chunk.toString(); let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
        let frame; try { frame = JSON.parse(line); } catch { continue; }
        const kind = frame.event?.type || frame.type || 'unknown'; evidence.frames[kind] = (evidence.frames[kind] || 0) + 1;
        if (frame.type === 'result') evidence.terminalResults.push({ atMs: Date.now() - startedAt, subtype: frame.subtype, error: frame.is_error });
        try {
          const decision = reader.read(frame);
          if (decision) {
            evidence.decisions.push({ atMs: Date.now() - startedAt, direct: reader.hasDirectProposal, tools: decision.calls.map(call => call.function.name) });
            if (!eofTimer) eofTimer = setTimeout(endInput, 1000);
          }
          if (reader.validationError) evidence.validationError = reader.validationError.message;
        } catch (error) { evidence.readerError = error.message; }
      }
    });
    return child;
  };
  function endInput() {
    if (!child || child.stdin.writableEnded) return;
    evidence.eofAtMs = Date.now() - startedAt;
    console.log('EOF atMs=' + evidence.eofAtMs); child.stdin.end();
  }
  function captureLogs() {
    if (!root || path.dirname(root) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith('oxlyc-workbuddy-')) return;
    try {
      const logs = path.join(root, 'config/logs');
      for (const date of fs.readdirSync(logs)) for (const file of fs.readdirSync(path.join(logs, date))) {
        if (!file.endsWith('.log')) continue;
        const text = fs.readFileSync(path.join(logs, date, file), 'utf8');
        evidence.logs = text.split('\n').filter(line => /Structured output|StructuredOutput|await result.completed|Request failed|RUN_FAILED|No response received|Tool .* not found/i.test(line)).slice(-20)
          .map(line => line.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').replace(/(["']?(?:accessToken|refreshToken|token|apiKey|api_key)["']?\s*[:=]\s*)["']?[^\s,"'}]+["']?/gi, '$1[redacted]').slice(0,350));
      }
    } catch { /* cleanup may already have removed logs */ }
  }
  app.whenReady().then(async () => {
    const { resolveWorkBuddyEntry } = require(path.join(process.cwd(), 'dist-electron/ai/workbuddyAgent/installationDiscovery.js'));
    const { createWorkBuddyStreamDecisionWorker: createWorkBuddyDecisionWorker } = require(path.join(process.cwd(), 'dist-electron/ai/workbuddyAgent/workerLaunch.js'));
    const entry = resolveWorkBuddyEntry(saved.executablePath || '', ['E:/WorkBuddy/WorkBuddy.exe']);
    worker = createWorkBuddyDecisionWorker(entry, 'Only propose the supplied outer tool. Never use native tools. Return no extra prose.', selection, saved.model, saved.reasoningEffort);
    startedAt = Date.now(); fallback = setTimeout(() => { captureLogs(); endInput(); }, 20000);
    const result = await worker.run('先只提出一个 diagnostic_read_marker 调用，参数 {}，content 为空。不要执行它，外部驱动会执行并回传。', selection, () => {}, new AbortController().signal, 60000);
    evidence.resolvedAtMs = Date.now() - startedAt; evidence.reusable = result.reusable; captureLogs();
  }).catch(error => { evidence.error = error.message; captureLogs(); }).finally(async () => {
    clearTimeout(eofTimer); clearTimeout(fallback); await worker?.close();
    fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence));
    if (path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-workbuddy-boundary-')) await fs.promises.rm(temp, { recursive: true, force: true }).catch(() => {});
    app.exit(evidence.error ? 1 : 0);
  });
}
