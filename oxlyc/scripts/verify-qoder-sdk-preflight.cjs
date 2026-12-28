// Run under Electron (main process for ASAR). Never submit a prompt, print an identity or
// require a particular subscription, model or developer installation directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const [input, output] = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
  const build = path.resolve(input || 'dist-electron');
  const { buildQoderSdkOptions } = require(path.join(build, 'ai/qoderAgent/workerLaunch.js'));
  const { discoverConfiguredQoderEntry } = require(path.join(build, 'ai/qoderAgent/service.js'));
  const { openQoderSession } = require(path.join(build, 'ai/qoderAgent/sdkSession.js'));
  const { createQoderCanvasModelInventory } = require(path.join(build, 'ai/nativeCanvas/qoderModelInventory.js'));
  const entry = await discoverConfiguredQoderEntry();
  assert(entry, 'No installed Qoder runtime');
  const inventory = createQoderCanvasModelInventory({ resolveEntry: () => entry });
  const result = await inventory(true);
  const signedOut = process.env.DOPI_QODER_EXPECT_SIGNED_OUT === '1';
  if (signedOut) {
    assert.equal(result.loggedIn, false);
    assert.match(result.message, /尚未登录|not signed in/i);
    assert.equal(result.models.length, 0);
    assert.equal(inventory.currentLabel(), undefined);
    console.log(JSON.stringify({ ok: true, signedOut: true }));
    return;
  }
  assert(result.loggedIn, result.message);
  const controller = new AbortController();
  const prompt = '长角色设定兼容性验证。'.repeat(5000);
  const options = buildQoderSdkOptions(entry, { prompt: '', systemPromptAppend: prompt }, controller);
  const launch = options.spawnQoderCLIProcess;
  let maxArgvChars = 0;
  let child;
  let childClosed;
  options.spawnQoderCLIProcess = args => {
    maxArgvChars = Math.max(maxArgvChars, args.args.join(' ').length);
    assert(!args.args.join(' ').includes(prompt), 'System prompt must travel through SDK initialization');
    child = launch(args);
    childClosed = new Promise(resolve => child.once('close', resolve));
    return child;
  };
  options.cwd = require('node:os').tmpdir();
  const timer = setTimeout(() => controller.abort(), 45000);
  let opened, report;
  try {
    opened = await openQoderSession(entry, { prompt: (async function* () {})(), options });
    await opened.session.initializationResult();
    const models = await opened.session.getAvailableModels({ fetchStrategy: 'live' });
    const usable = new Set(models.filter(m => m.isEnabled !== false && m.value).map(m => m.value));
    assert.deepEqual(new Set(result.models.map(m => m.id)), usable);
    assert(maxArgvChars < 32767);
    report = { ok: true, electron: process.versions.electron || null, node: process.version,
      systemPromptChars: prompt.length, maxArgvChars: child ? maxArgvChars : undefined,
      transport: child ? 'worker' : 'daemon', signedIn: true, modelCount: models.length,
      enabledCount: usable.size, persistedSession: options.persistSession, auth: options.auth.type };
  } finally { clearTimeout(timer); await opened?.close(); await childClosed; }
  if (child) assert(child.exitCode !== null || child.signalCode !== null, 'SDK close must reap its own native process');
  if (output) fs.writeFileSync(path.resolve(output), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
const app = process.type === 'browser' ? require('electron').app : undefined;
Promise.resolve(app?.whenReady()).then(main).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => app?.exit(process.exitCode || 0));
