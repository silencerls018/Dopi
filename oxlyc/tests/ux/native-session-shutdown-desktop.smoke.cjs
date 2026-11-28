// Real Electron and compiled default service, but a synthetic local CLI and
// login fixture. Verifies shutdown races without any account/model requests.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const cp = require('node:child_process'), assert = require('node:assert/strict');
if (!process.argv.includes('--child')) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = cp.spawn(require('electron'), [__filename, '--child'], { env, windowsHide: true, stdio: 'inherit' });
  child.on('error', error => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app } = require('electron');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-shutdown-'));
  process.env.OXLYC_SETTINGS_DIR = path.join(temp, 'settings');
  fs.mkdirSync(process.env.OXLYC_SETTINGS_DIR);
  process.env.HERMES_HOME = process.env.HERMES_ROOT_PROFILE_HOME = path.join(temp, 'hermes');
  app.setPath('userData', process.env.OXLYC_SETTINGS_DIR); app.setAppPath(process.cwd());
  const script = path.join(temp, 'waiting-cli.cjs');
  fs.writeFileSync(script, "require('node:readline').createInterface({input:process.stdin}).on('line',()=>{});\n");
  const processes = [];
  let launched;
  const spawn = cp.spawn;
  cp.spawn = function (command, args = [], options) {
    const child = spawn.call(this, command, args, options);
    if (args[0] === script) {
      const item = { pid: child.pid, closed: false }; processes.push(item);
      child.once('close', () => { item.closed = true; });
      const write = child.stdin.write;
      child.stdin.write = function () { const result = write.apply(this, arguments); launched?.(); return result; };
    }
    return child;
  };
  const evidence = { realElectron: true, compiledDefaultService: true, syntheticCLI: true,
    accountGenerationTurns: 0, processes, scenarios: [], passed: false };
  let service, options;
  app.whenReady().then(async () => {
    service = require(path.join(process.cwd(), 'dist-electron/ai/workbuddyAgent/service.js'));
    options = { port: 0, resyncProfiles: () => {},
      resolveEntry: () => ({ hostExe: process.execPath, runtimeScript: script, installDir: temp }),
      probe: async () => ({ installed: true, loggedIn: true, checkState: 'ready', message: '',
        models: ['fixture'], reasoningEfforts: ['low'] }) };
    const configured = await service.configureWorkBuddyAgent({ model: 'fixture', reasoningEffort: 'low' }, options);
    assert(configured.ok, configured.error);
    for (const scenario of ['cancel-then-disable', 'disable-active-request']) {
      const enabled = await service.setWorkBuddyAgentEnabled(true, options); assert(enabled.ok, enabled.error);
      const controller = new AbortController();
      const started = new Promise(resolve => { launched = resolve; });
      const request = fetch(enabled.status.baseUrl + '/chat/completions', {
        method: 'POST', signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + service.readWorkBuddySettings().token },
        body: JSON.stringify({ model: 'workbuddy-agent', messages: [{ role: 'user', content: 'fixture wait' }] }),
      }).then(response => response.json()).catch(error => ({ error: error.message }));
      await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(Error('Fixture did not start')), 5000))]);
      if (scenario === 'cancel-then-disable') controller.abort();
      const disabled = await service.setWorkBuddyAgentEnabled(false, options); assert(disabled.ok, disabled.error);
      await request;
      assert(processes.at(-1).closed, 'Backend shutdown returned before the CLI closed');
      evidence.scenarios.push({ scenario, childClosedBeforeDisableReturned: true });
    }
    evidence.passed = true;
    console.log('PASS real Electron: cancellation/shutdown and active request shutdown awaited CLI termination; zero account calls');
  }).catch(error => { evidence.error = error.message; console.error(error.message); }).finally(async () => {
    if (service && options) await service.setWorkBuddyAgentEnabled(false, options).catch(() => {});
    const out = path.join(process.cwd(), '.artifacts/native-session-reuse'); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'shutdown-result.json'), JSON.stringify(evidence, null, 2));
    if (path.dirname(path.resolve(temp)) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('oxlyc-native-shutdown-'))
      await fs.promises.rm(temp, { recursive: true, force: true }).catch(() => {});
    app.exit(evidence.passed ? 0 : 1);
  });
}
