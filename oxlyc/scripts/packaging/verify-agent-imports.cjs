// Child-only, offline import test. Resolve relative to ASAR even when a release
// happens to sit underneath the source tree's node_modules.
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { createRequire, registerHooks } = require('node:module');
const assert = require('node:assert/strict');
const dependencies = require('../../package.json').dependencies;
const archive = process.argv[2];
const fromApp = createRequire(path.join(archive, 'package.json'));
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (result.url.startsWith('file:')) {
      const relative = path.relative(archive, fileURLToPath(result.url));
      if (path.isAbsolute(relative) || relative.startsWith('..' + path.sep)) {
        throw Error('Agent import escaped app.asar: ' + specifier);
      }
    }
    return result;
  },
});

for (const name of ['@qoder-ai/qoder-agent-sdk', 'qoder-sdk-legacy', '@tencent-ai/agent-sdk']) {
  const meta = fromApp('./node_modules/' + name + '/package.json');
  const official = name === 'qoder-sdk-legacy' ? '@qoder-ai/qoder-agent-sdk' : name;
  assert.equal(meta.name, official, 'Incorrect SDK name for ' + name);
  assert.equal(meta.version, dependencies[name].replace('npm:' + official + '@', ''), 'Incorrect SDK version for ' + name);
  const sdk = fromApp(name);
  assert.equal(typeof sdk.query, 'function', 'Missing SDK query for ' + name);
  if (official === '@qoder-ai/qoder-agent-sdk') {
    assert.equal(typeof sdk.qodercliAuth, 'function', 'Missing Qoder login adapter for ' + name);
    if (name === official) assert.equal(typeof sdk.startDaemon, 'function', 'Missing Qoder daemon');
    else assert.ok(sdk.ProcessTransport?.default, 'Missing legacy Qoder worker transport');
  }
}
const bridge = fromApp('./resources/doubao-bridge/bridge.mjs');
for (const key of ['connectionStatus', 'probe', 'runCanvas']) assert.equal(typeof bridge[key], 'function', 'Missing Doubao ' + key);
console.log('DOPI_AGENT_IMPORTS_OK');
