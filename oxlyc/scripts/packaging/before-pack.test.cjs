const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const pkg = require('../../package.json');
const runtime = require('../runtime/prepare-node-runtime.cjs');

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
