// Installed clients, metadata only: compare proxy contacts under both settings.
// Each attempt owns a local rejecting proxy. Never forward or record payloads.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const cp = require('node:child_process'), http = require('node:http'), assert = require('node:assert/strict');
if (!process.argv.includes('--child')) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = cp.spawn(require('electron'), [__filename, '--child'], { env, windowsHide: true, stdio: 'inherit' });
  child.on('exit', code => { process.exitCode = code ?? 1; });
} else {
  const { app } = require('electron');
  const root = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-account-network-live-'));
  const savedRoot = path.join(os.homedir(), 'AppData/Roaming/oxlyc');
  const read = name => { try { return JSON.parse(fs.readFileSync(path.join(savedRoot, name), 'utf8')); } catch { return {}; } };
  process.env.OXLYC_SETTINGS_DIR = temp; app.setPath('userData', temp); app.setAppPath(root);
  const children = [], spawn = cp.spawn;
  cp.spawn = function(...args) { const child = spawn.apply(this, args); children.push(child); return child; };
  const output = path.join(root, '.artifacts/native-account-network'); fs.mkdirSync(output, { recursive: true });
  const evidence = { generationRequests: 0, isolatedSettings: temp, rows: [] };
  app.whenReady().then(async () => {
    require(path.join(root, 'dist-electron/systemTls.js')).initializeSystemTlsTrust();
    const network = require(path.join(root, 'dist-electron/ai/nativeAccountNetwork.js'));
    const { writeProxyPrefs } = require(path.join(root, 'dist-electron/proxySettings.js'));
    const qoder = require(path.join(root, 'dist-electron/ai/qoderAgent/workerLaunch.js'));
    const wb = require(path.join(root, 'dist-electron/ai/workbuddyAgent/workerLaunch.js'));
    const wbi = require(path.join(root, 'dist-electron/ai/workbuddyAgent/installationDiscovery.js'));
    const agy = require(path.join(root, 'dist-electron/ai/antigravityAgent/workerLaunch.js'));
    const codex = require(path.join(root, 'dist-electron/ai/codexAgent/workerLaunch.js'));
    const codexBin = require(path.join(root, 'dist-electron/catalog/codexCli.js')).resolveCodexBin();
    const qEntry = qoder.resolveQoderAgentEntry(process.env, undefined, read('qoder-agent.json').executablePath || '');
    const wEntry = wbi.resolveWorkBuddyEntry(read('workbuddy-installation.json').executablePath || '', []);
    const aEntry = agy.resolveAntigravityAgentEntry();
    const probes = [
      ['qoder', !!qEntry, () => qoder.checkQoderAgentLogin(qEntry)],
      ['workbuddy', !!wEntry, () => wb.checkWorkBuddyLogin(wEntry, 12000)],
      ['codex', !!codexBin, async () => ({ loggedIn: true, models: await codex.listCodexModels(codexBin, 12000) })],
      ['antigravity', !!aEntry, () => agy.checkAntigravityLogin(aEntry, 12000)],
    ];
    for (const [provider, installed, probe] of probes) {
      if (!installed) { evidence.rows.push({ provider, installed: false }); continue; }
      for (const follows of [true, false]) {
        let contacts = 0, closing = false;
        const sockets = new Set();
        const server = http.createServer(() => { contacts++; });
        // Hold failed-proxy requests until the bounded probe ends, avoiding a
        // vendor retry storm while still proving which route it selected.
        server.on('connect', () => { contacts++; });
        server.on('connection', socket => { if (closing) { socket.destroy(); return; } sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const proxy = `http://127.0.0.1:${server.address().port}`;
        writeProxyPrefs({ mode: 'custom', customUrl: proxy }); network.setNativeAccountNetwork(provider, follows);
        const before = Date.now();
        let state, failed = false;
        try { state = await probe(); } catch { failed = true; }
        closing = true;
        await new Promise(resolve => {
          server.close(resolve); server.closeAllConnections();
          for (const socket of sockets) socket.destroy();
          setTimeout(resolve, 500).unref();
        });
        const row = { provider, followGlobalProxy: follows, proxyConnections: contacts, metadataAvailable: state?.loggedIn === true,
          modelCount: (state?.models || state?.modelOptions || []).length, failed, diagnostic: state?.message || '', elapsedMs: Date.now() - before };
        evidence.rows.push(row); console.log(JSON.stringify(row));
        if (!follows) assert.equal(contacts, 0, `${provider} direct unexpectedly contacted the application proxy`);
      }
    }
    evidence.directIsolationChecksPassed = true;
    evidence.transportVerifiedProviders = probes.map(([provider]) => provider).filter(provider =>
      evidence.rows.some(row => row.provider === provider && row.followGlobalProxy === true && row.proxyConnections > 0)
      && evidence.rows.some(row => row.provider === provider && row.followGlobalProxy === false && row.proxyConnections === 0));
  }).catch(error => { evidence.directIsolationChecksPassed = false; evidence.error = error.message; process.exitCode = 1; })
    .finally(() => {
      fs.writeFileSync(path.join(output, 'live-metadata.json'), JSON.stringify(evidence, null, 2));
      for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
      app.exit(process.exitCode || 0);
    });
}
