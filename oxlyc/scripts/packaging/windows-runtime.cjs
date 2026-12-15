const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const node = require('../runtime/prepare-node-runtime.cjs');
const { verifyRuntimeFile } = require('./runtime-integrity.cjs');

const helper = 'runtime-integrity.cjs';
const manifest = 'resources/runtime-integrity.json';
const script = 'resources/hermes-native-bots/prepare_home.py';
const stage = root => path.join(root, '.generated/release-defaults/runtime-entries');

// The ordinary Windows builder checks the two external entry points used by
// verifyBundledRuntimeFile. The Node digest comes from the pinned distribution.
function expectedManifest(root) {
  const files = {
    'node-runtime/node.exe': node.executableHash,
    ['app.asar.unpacked/' + script]: createHash('sha256').update(fs.readFileSync(path.join(root, script))).digest('hex'),
  };
  return JSON.stringify({ schema: 'dopi-runtime-integrity/v1', roots: ['node-runtime', 'app.asar.unpacked'],
    required: Object.keys(files), files });
}

function stageWindowsRuntimeChecks(root) {
  const output = stage(root);
  fs.mkdirSync(path.join(output, 'resources'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, helper), path.join(output, helper));
  fs.writeFileSync(path.join(output, manifest), expectedManifest(root));
  return output;
}

function verifyWindowsRuntimeChecks(root, resources) {
  const builder = createRequire(require.resolve('electron-builder'));
  const asar = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
  const archive = path.join(resources, 'app.asar');
  const expected = expectedManifest(root);
  for (const [name, bytes] of [[helper, fs.readFileSync(path.join(__dirname, helper))], [manifest, Buffer.from(expected)]]) {
    const file = path.normalize(name);
    const entry = asar.statFile(archive, file, false);
    if (entry.link || entry.unpacked || !asar.extractFile(archive, file).equals(bytes))
      throw new Error('Invalid packaged runtime check: ' + name);
  }
  // Node itself cannot read ASAR paths. Use the matching staged manifest to run
  // the same verifier as Electron against the actual files in the release.
  if (fs.readFileSync(path.join(stage(root), manifest), 'utf8') !== expected)
    throw new Error('Runtime manifest changed during packaging');
  for (const relative of JSON.parse(expected).required) verifyRuntimeFile(stage(root), resources, relative);
}

module.exports = { stageWindowsRuntimeChecks, verifyWindowsRuntimeChecks };
