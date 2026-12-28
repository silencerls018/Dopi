const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const pkg = require('../../package.json');
const runtime = require('../runtime/prepare-node-runtime.cjs');

test('dependency collection keeps only target prebuilds and never strips a runtime or licence', () => {
  const builder = require('node:module').createRequire(require.resolve('electron-builder'));
  const { doMergeConfigs } = builder('app-builder-lib/out/util/config/config.js');
  const { getNodeModuleFileMatcher } = builder('app-builder-lib/out/fileMatcher.js');
  const { expandMacro } = builder('app-builder-lib/out/util/macroExpander.js');
  const config = doMergeConfigs([pkg.build]);
  const targets = ['win32-x64', 'darwin-arm64', 'darwin-x64'];
  for (const target of targets) {
    const [platform, arch] = target.split('-');
    require('./platform-binaries.cjs').configurePtyTarget({ packager: { config }, electronPlatformName: platform });
    require('./agent-runtime.cjs').configureAgentSdkFilters({ packager: { config } });
    const matcher = getNodeModuleFileMatcher(root, path.join(root, 'release/app'), pattern => expandMacro(pattern, arch, {}),
      platform === 'win32' ? config.win : config.mac, { config, debugLogger: { isEnabled: false } });
    const filter = matcher.createFilter();
    for (const prefix of ['node_modules/', 'node_modules/.pnpm/test@1.0.0/node_modules/']) {
      const includes = name => filter(path.join(root, prefix, name),
        { moduleFullFilePath: prefix + name, isDirectory: () => false });
      for (const sdk of ['@qoder-ai/qoder-agent-sdk', 'qoder-sdk-legacy']) {
        assert.ok(includes(sdk + '/dist/index.js'));
        assert.ok(!includes(sdk + '/dist/_bundled/qodercli.exe'));
        assert.ok(!includes(sdk + '/dist/_worker/qoder-worker-runtime.obf.mjs'));
      }
      assert.ok(includes('@tencent-ai/agent-sdk/lib/index.js'));
      assert.ok(!includes('@tencent-ai/agent-sdk/cli/bin/codebuddy.exe'));
    }
    for (const prefix of ['node_modules/node-pty/', 'node_modules/.pnpm/node-pty@1.1.0/node_modules/node-pty/']) {
      const matches = (name, directory = false) => filter(path.join(root, prefix, name),
        { moduleFullFilePath: prefix + name, isDirectory: () => directory });
      for (const key of [...targets, 'win32-arm64']) {
        assert.equal(matches('prebuilds/' + key, true), key === target);
        assert.equal(matches('prebuilds/' + key + '/pty.node'), key === target);
      }
      assert.ok(matches('build/Release/pty.node'));
      assert.ok(matches('prebuilds/' + target + (platform === 'darwin' ? '/spawn-helper' : '/conpty/conpty.dll')));
      assert.ok(matches('LICENSE'));
      for (const name of ['conpty.dll', 'OpenConsole.exe']) {
        assert.ok(!matches('third_party/conpty/1.23.251008001/win10-x64/' + name));
        assert.ok(!matches('third_party/conpty/1.23.251008001/win10-arm64/' + name));
      }
      assert.ok(matches('third_party/conpty/1.23.251008001/win10-arm64/LICENSE'));
    }
  }
});

test('each desktop ASAR receives its own verifier and manifest with the Python entry unpacked', () => {
  const { createRequire } = require('node:module');
  const builder = createRequire(require.resolve('electron-builder'));
  const { doMergeConfigs } = builder('app-builder-lib/out/util/config/config.js');
  const { getFileMatchers } = builder('app-builder-lib/out/fileMatcher.js');
  const config = doMergeConfigs([pkg.build]);
  const { expandMacro } = builder('app-builder-lib/out/util/macroExpander.js');
  const destination = path.join(root, 'release/app');
  for (const [platform, arch] of [['win32', 'x64'], ['darwin', 'arm64'], ['darwin', 'x64']]) {
    const mac = platform === 'darwin';
    const options = { defaultSrc: root, globalOutDir: path.join(root, 'release'),
      customBuildOptions: mac ? config.mac : config.win, macroExpander: value => expandMacro(value, arch, {}) };
    const files = getFileMatchers(config, 'files', destination, options);
    assert.equal(files.filter(set => set.from === root).length, 1);
    const suffix = mac ? '-darwin-' + arch : '';
    const checks = files.find(set => set.from === path.join(root, '.generated/release-defaults/runtime-entries' + suffix));
    assert.equal(checks.to, destination);
    assert.deepEqual(checks.patterns, ['runtime-integrity.cjs', 'resources/runtime-integrity.json']);
    const [unpack] = getFileMatchers(config, 'asarUnpack', destination, options);
    assert.ok(unpack.patterns.includes('resources/hermes-native-bots/prepare_home.py'));
    assert.ok(unpack.patterns.includes('node_modules/node-pty/**'));
    if (!mac) continue;
    assert.equal(config.mac.minimumSystemVersion, '13.5');
    const node = getFileMatchers(config, 'extraResources', destination, options)
      .filter(set => set.to === path.join(destination, 'node-runtime'));
    assert.equal(node.length, 1);
    assert.equal(node[0].from, path.join(root, '.generated/node-runtime-v' + runtime.version + suffix));
    assert.deepEqual(node[0].patterns, ['node', 'LICENSE', 'manifest.json']);
  }
});

test('Mac ad-hoc signing keeps the upstream Node signature, then checks Node and the whole app', t => {
  const app = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'dopi-sign-'));
  t.after(() => fs.rmSync(app, { recursive: true, force: true }));
  const framework = path.join(app, 'Contents/Frameworks/Electron Framework.framework');
  fs.mkdirSync(framework, { recursive: true });
  const calls = [];
  require('../after-pack-mac.cjs').signMacApp(app, (cmd, args) => {
    assert.equal(cmd, '/usr/bin/codesign');
    calls.push(args);
  });
  const signed = calls.filter(args => args.includes('--sign'));
  assert.deepEqual(signed.map(args => args.at(-1)), [framework, app]);
  assert.ok(!signed.at(-1).includes('--deep'));
  assert.deepEqual(calls.filter(args => args.includes('--verify')).map(args => args.at(-1)),
    [path.join(app, 'Contents/Resources/node-runtime/node'), app]);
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
