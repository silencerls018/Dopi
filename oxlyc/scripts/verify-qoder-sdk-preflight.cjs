// Run under the app's Electron binary with ELECTRON_RUN_AS_NODE=1. This checks
// the compiled CJS adapter, real SDK and installed runtime without model usage.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { query } = require('@qoder-ai/qoder-agent-sdk');

async function main() {
  const build = path.resolve(process.argv[2] || 'dist-electron');
  const { buildQoderSdkOptions, resolveQoderAgentEntry } = require(path.join(build, 'ai/qoderAgent/workerLaunch.js'));
  const entry = resolveQoderAgentEntry();
  assert(entry, 'No installed Qoder runtime');
  const controller = new AbortController();
  const prompt = '长角色设定兼容性验证。'.repeat(5000);
  const options = buildQoderSdkOptions(entry, { prompt: '', systemPromptAppend: prompt, model: 'Qwen3.8-Flash' }, controller);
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
  const session = query({ prompt: (async function* () {})(), options });
  const timer = setTimeout(() => controller.abort(), 45000);
  let report;
  try {
    await session.initializationResult();
    const models = await session.getAvailableModels({ fetchStrategy: 'live' });
    const selected = models.find(m => m.displayName === 'Qwen3.8-Flash');
    assert(selected, `Existing model must still be available: ${JSON.stringify(models.map(m => ({ value: m.value, displayName: m.displayName })))}`);
    assert(maxArgvChars < 32767);
    report = { ok: true, electron: process.versions.electron || null, node: process.version,
      systemPromptChars: prompt.length, maxArgvChars, modelCount: models.length,
      selectedModel: { value: selected.value, displayName: selected.displayName },
      nativePid: child?.pid, persistedSession: options.persistSession, auth: options.auth.type };
  } finally { clearTimeout(timer); await session.close(); await childClosed; }
  report.nativeStopped = child?.exitCode !== null || child?.signalCode !== null;
  assert(report.nativeStopped, 'SDK close must reap its own native process');
  if (process.argv[3]) fs.writeFileSync(path.resolve(process.argv[3]), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
