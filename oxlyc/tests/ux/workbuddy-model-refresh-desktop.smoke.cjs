// Real installed CLI metadata only. Never send authentication or generation.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const cp = require('node:child_process'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
if (!process.argv.includes('--child')) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = cp.spawn(require('electron'), [__filename, '--child', ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit' });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app } = require('electron');
  const root = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-workbuddy-models-'));
  const savedRoot = path.join(os.homedir(), 'AppData/Roaming/Oxlyc');
  const prefs = path.join(savedRoot, 'workbuddy-agent.json');
  const saved = JSON.parse(fs.readFileSync(prefs, 'utf8'));
  for (const name of ['proxy-prefs.json', 'native-account-network.json'])
    if (fs.existsSync(path.join(savedRoot, name))) fs.copyFileSync(path.join(savedRoot, name), path.join(temp, name));
  process.env.OXLYC_SETTINGS_DIR = temp; app.setPath('userData', temp); app.setAppPath(root);
  const hash = file => fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null;
  const protectedFiles = ['workbuddy-agent.json', 'model-catalog.json', 'proxy-prefs.json', 'native-account-network.json'].map(file => path.join(savedRoot, file));
  const before = protectedFiles.map(hash);
  const evidence = { at: new Date().toISOString(), generationRequestsSent: 0, methods: [], responses: [], passed: false };
  const spawn = cp.spawn, children = [];
  cp.spawn = function(command, args, options) {
    const child = spawn.call(this, command, args, options);
    if (!args.includes('--acp')) return child;
    children.push(child); const methods = new Map(), write = child.stdin.write;
    child.stdin.write = function(chunk) {
      const frame = JSON.parse(String(chunk));
      assert(!['session/prompt', 'authenticate'].includes(frame.method), 'Metadata probe attempted generation or authentication');
      if (frame.method) { evidence.methods.push(frame.method); methods.set(frame.id, frame.method); }
      return write.apply(this, arguments);
    };
    let buffer = '';
    child.stdout.on('data', chunk => {
      buffer += chunk.toString(); let n;
      while ((n = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, n); buffer = buffer.slice(n + 1);
        let frame; try { frame = JSON.parse(line); } catch { continue; }
        if (frame.method || !methods.has(frame.id)) continue;
        evidence.responses.push({ method: methods.get(frame.id), errorCode: frame.error?.code,
          modelIds: (frame.result?.models?.availableModels || frame.result?.availableModels)?.map(model => model.modelId) });
      }
    });
    return child;
  };
  app.whenReady().then(async () => {
    const { resolveWorkBuddyEntry } = require(path.join(root, 'dist-electron/ai/workbuddyAgent/installationDiscovery.js'));
    const { checkOfficialCodeBuddyLogin: checkWorkBuddyLogin } = require(path.join(root, 'dist-electron/ai/workbuddyAgent/officialSdk.js'));
    const entry = resolveWorkBuddyEntry(saved.executablePath || ''); assert(entry);
    evidence.resolvedPath = entry.runtimeScript || entry.hostExe;
    const pkg = JSON.parse(fs.readFileSync(path.join(entry.installDir, 'package.json'), 'utf8'));
    assert.equal(pkg.name, '@tencent-ai/codebuddy-code');
    evidence.cliVersion = pkg.version;
    evidence.runtime = process.versions.node;
    evidence.status = await checkWorkBuddyLogin(entry, 30000);
    if (process.argv.includes('--allow-needs-login')) assert(['ready', 'needs-login'].includes(evidence.status.checkState));
    else { assert.equal(evidence.status.loggedIn, true); assert(evidence.status.models?.length); }
    assert.deepEqual(evidence.methods, ['initialize', 'session/new']);
    for (const child of children) if (child.exitCode === null && child.signalCode === null)
      await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('CLI did not close')), 5000); child.once('close', () => { clearTimeout(timer); resolve(); }); });
    evidence.childrenClosed = children.every(child => child.exitCode !== null || child.signalCode !== null);
    evidence.originalSettingsUnchanged = protectedFiles.every((file, i) => hash(file) === before[i]);
    assert(evidence.originalSettingsUnchanged); assert(evidence.childrenClosed); evidence.passed = true;
  }).catch(error => { evidence.error = error.message; }).finally(async () => {
    const output = path.join(root, '.artifacts/workbuddy-model-refresh'); fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, process.argv.includes('--baseline') ? 'baseline.json' : 'result.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence));
    const resolved = path.resolve(temp);
    if (path.dirname(resolved) === path.resolve(os.tmpdir()) && path.basename(resolved).startsWith('oxlyc-workbuddy-models-'))
      await fs.promises.rm(resolved, { recursive: true, force: true }).catch(() => {});
    app.exit(evidence.passed ? 0 : 1);
  });
}
