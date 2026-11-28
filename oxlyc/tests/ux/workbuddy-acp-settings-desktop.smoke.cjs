// Read native ACP session configuration before/after our setters. The diagnostic
// intercepts session/prompt before it reaches stdin: zero generation requests.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const cp = require('node:child_process'), assert = require('node:assert/strict');
if (!process.argv.includes('--child')) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = cp.spawn(require('electron'), [__filename, '--child'], { env, windowsHide: true, stdio: 'inherit' });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app } = require('electron');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-acp-settings-'));
  const savedRoot = path.join(os.homedir(), 'AppData/Roaming/Oxlyc');
  const saved = JSON.parse(fs.readFileSync(path.join(savedRoot, 'workbuddy-agent.json'), 'utf8'));
  if (fs.existsSync(path.join(savedRoot, 'proxy-prefs.json')))
    fs.copyFileSync(path.join(savedRoot, 'proxy-prefs.json'), path.join(temp, 'proxy-prefs.json'));
  process.env.OXLYC_SETTINGS_DIR = temp; app.setPath('userData', temp); app.setAppPath(process.cwd());
  const evidence = { expectedModel: saved.model, expectedEffort: saved.reasoningEffort, generationRequestsSent: 0, phases: [], passed: false };
  const abort = new AbortController(); let blocked = false, worker;
  const spawn = cp.spawn;
  cp.spawn = function(command, args, options) {
    const child = spawn.call(this, command, args, options);
    if (!args.includes('--acp')) return child;
    const methods = new Map(), write = child.stdin.write;
    child.stdin.write = function(chunk) {
      try {
        const frame = JSON.parse(String(chunk));
        if (frame.method === 'session/prompt') { blocked = true; abort.abort(); return true; }
        if (frame.id && frame.method) methods.set(frame.id, frame.method);
      } catch { /* no raw data is retained */ }
      return write.apply(this, arguments);
    };
    let buffer = '';
    child.stdout.on('data', chunk => {
      buffer += chunk.toString(); let n;
      while ((n = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, n); buffer = buffer.slice(n + 1);
        let frame; try { frame = JSON.parse(line); } catch { continue; }
        if (frame.method || !frame.result || !methods.has(frame.id)) continue;
        const phase = methods.get(frame.id);
        evidence.phases.push({ phase, currentModel: frame.result.models?.currentModelId || frame.result.modelId,
          config: frame.result.configOptions?.filter(option => ['model', 'thought_level'].includes(option.id))
            .map(option => ({ id: option.id, currentValue: option.currentValue })) });
      }
    });
    return child;
  };
  app.whenReady().then(async () => {
    const { resolveWorkBuddyEntry } = require(path.join(process.cwd(), 'dist-electron/ai/workbuddyAgent/installationDiscovery.js'));
    const entry = resolveWorkBuddyEntry(saved.executablePath || '', ['E:/WorkBuddy/WorkBuddy.exe']); assert(entry);
    const { createWorkBuddyDecisionWorker } = require(path.join(process.cwd(), 'dist-electron/ai/workbuddyAgent/workerLaunch.js'));
    worker = createWorkBuddyDecisionWorker(entry, 'No native operations.', { required: false, tools: [] }, saved.model, saved.reasoningEffort);
    await worker.run('NEVER_SEND', { required: false, tools: [] }, () => {}, abort.signal, 45000).catch(error => { evidence.stop = error.message; });
    assert(blocked, 'Did not reach the intercepted prompt boundary'); evidence.passed = true;
    console.log(JSON.stringify(evidence));
  }).catch(error => { evidence.error = error.message; console.error(error.message); }).finally(async () => {
    await worker?.close();
    const out = path.join(process.cwd(), '.artifacts/native-session-speed'); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'acp-settings-result.json'), JSON.stringify(evidence, null, 2));
    if (path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-acp-settings-'))
      await fs.promises.rm(temp, { recursive: true, force: true }).catch(() => {});
    app.exit(evidence.passed ? 0 : 1);
  });
}
