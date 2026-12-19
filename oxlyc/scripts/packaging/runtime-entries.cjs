const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const node = require('../runtime/prepare-node-runtime.cjs');
const { verifyRuntimeFile } = require('./runtime-integrity.cjs');

const helper = 'runtime-integrity.cjs';
const manifest = 'resources/runtime-integrity.json';
const script = 'resources/hermes-native-bots/prepare_home.py';
// A single builder run can prepare both Mac architectures concurrently.
const stage = (root, target) => path.join(root, '.generated/release-defaults',
  target === 'win32-x64' ? 'runtime-entries' : 'runtime-entries-' + target);

// Both external entry points are checked by verifyBundledRuntimeFile on launch.
function expectedManifest(root, target) {
  const windows = target === 'win32-x64';
  if (!windows && !/^darwin-(arm64|x64)$/.test(target)) throw Error('Unsupported Node runtime target: ' + target);
  const files = {
    [windows ? 'node-runtime/node.exe' : 'node-runtime/node']: windows
      ? node.executableHash : node.macNode(target.slice('darwin-'.length)).executableSha256,
    ['app.asar.unpacked/' + script]: createHash('sha256').update(fs.readFileSync(path.join(root, script))).digest('hex'),
  };
  return JSON.stringify({ schema: 'dopi-runtime-integrity/v1', roots: ['node-runtime', 'app.asar.unpacked'],
    required: Object.keys(files), files });
}

function stageRuntimeChecks(root, target) {
  const expected = expectedManifest(root, target);
  const output = stage(root, target);
  fs.mkdirSync(path.join(output, 'resources'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, helper), path.join(output, helper));
  fs.writeFileSync(path.join(output, manifest), expected);
  return output;
}

function verifyRuntimeChecks(root, resources, target) {
  const builder = createRequire(require.resolve('electron-builder'));
  const asar = createRequire(builder.resolve('app-builder-lib'))('@electron/asar');
  const archive = path.join(resources, 'app.asar');
  const expected = expectedManifest(root, target);
  const entryPoint = asar.statFile(archive, path.normalize(script), false);
  if (entryPoint.link || !entryPoint.unpacked) throw Error('Python entry must be unpacked: ' + script);
  for (const [name, bytes] of [[helper, fs.readFileSync(path.join(__dirname, helper))], [manifest, Buffer.from(expected)]]) {
    const file = path.normalize(name);
    const entry = asar.statFile(archive, file, false);
    if (entry.link || entry.unpacked || !asar.extractFile(archive, file).equals(bytes))
      throw new Error('Invalid packaged runtime check: ' + name);
  }
  // Node itself cannot read ASAR paths. Use the matching staged manifest to run
  // the same verifier as Electron against the actual files in the release.
  const output = stage(root, target);
  if (fs.readFileSync(path.join(output, manifest), 'utf8') !== expected)
    throw new Error('Runtime manifest changed during packaging');
  for (const relative of JSON.parse(expected).required) verifyRuntimeFile(output, resources, relative);
  if (target.startsWith('darwin-')) {
    const dir = path.join(resources, 'node-runtime');
    if (fs.readdirSync(dir).sort().join(',') !== 'LICENSE,manifest.json,node' || !fs.statSync(path.join(dir, 'LICENSE')).size)
      throw Error('Incomplete or unexpected Mac Node runtime files');
    fs.accessSync(path.join(dir, 'node'), fs.constants.X_OK);
    const actual = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const pinned = node.macNode(target.slice('darwin-'.length));
    if (!require('node:util').isDeepStrictEqual(actual, pinned)) throw Error('Incorrect Mac Node runtime manifest');
  }
}

module.exports = { stageRuntimeChecks, verifyRuntimeChecks };
