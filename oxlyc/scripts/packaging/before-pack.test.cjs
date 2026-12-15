const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const pkg = require('../../package.json');
const runtime = require('../runtime/prepare-node-runtime.cjs');

test('Windows builder puts only the staged verifier and manifest inside ASAR with the Python entry unpacked', () => {
  const { createRequire } = require('node:module');
  const builder = createRequire(require.resolve('electron-builder'));
  const { doMergeConfigs } = builder('app-builder-lib/out/util/config/config.js');
  const { getFileMatchers } = builder('app-builder-lib/out/fileMatcher.js');
  const config = doMergeConfigs([pkg.build]);
  const destination = path.join(root, 'release/app');
  const options = { defaultSrc: root, globalOutDir: path.join(root, 'release'),
    customBuildOptions: config.win, macroExpander: value => value };
  const files = getFileMatchers(config, 'files', destination, options);
  assert.equal(files.filter(set => set.from === root).length, 1);
  const checks = files.find(set => set.from === path.join(root, '.generated/release-defaults/runtime-entries'));
  assert.equal(checks.to, destination);
  assert.deepEqual(checks.patterns, ['runtime-integrity.cjs', 'resources/runtime-integrity.json']);
  const [unpack] = getFileMatchers(config, 'asarUnpack', destination, options);
  assert.ok(unpack.patterns.includes('resources/hermes-native-bots/prepare_home.py'));
  assert.ok(unpack.patterns.includes('node_modules/node-pty/**'));
});

test('Windows packaging includes the pinned Node and official Hermes builder needed by the shared updater', () => {
  assert.ok(['scripts/packaging/before-pack.cjs', 'scripts/licensing/before-pack.cjs'].includes(pkg.build.beforePack));
  const node = pkg.build.win.extraResources.find(item => item.to === 'node-runtime');
  assert.equal(path.resolve(root, node.from), runtime.directory);
  assert.deepEqual(node.filter, ['node.exe', 'LICENSE', 'manifest.json']);
  const helpers = pkg.build.extraResources.find(item => item.to === 'hermes-official-build');
  for (const file of ['scripts/official-hermes-build.mjs', 'scripts/official-hermes-runtime.py',
    'scripts/hermes-desktop-build.mjs', 'scripts/hermes-desktop-toolchain.mjs', 'scripts/hermes-skills-embed.mjs', 'scripts/hermes-deployment.mjs']) {
    assert.ok(helpers.filter.includes(file), file);
    assert.ok(fs.existsSync(path.join(root, file)), file);
  }
  assert.ok(helpers.filter.includes('hermes-embed/**'));
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  assert.ok(major > 0 || minor > 19 || minor === 19 && patch >= 11,
    'The signed bootstrap manifest requires application version 0.19.11 or newer');
});
