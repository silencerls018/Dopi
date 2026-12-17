const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { stageMacAudioRuntime } = require('./mac-audio-runtime.cjs');
const { devDependencies } = require('../../package.json');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-mac-audio-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const binding = path.join(root, 'node_modules/onnxruntime-node-mac');
  const common = path.join(binding, 'node_modules/onnxruntime-common');
  const version = devDependencies['onnxruntime-node-mac'].split('@').pop();
  function file(base, name, contents = '') {
    fs.mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
    fs.writeFileSync(path.join(base, name), contents);
  }
  file(binding, 'package.json', JSON.stringify({ main: 'dist/index.js', version }));
  for (const module of ['backend', 'binding', 'version', 'index']) file(binding, 'dist/' + module + '.js');
  file(common, 'package.json', JSON.stringify({ main: 'dist/cjs/index.js', version }));
  file(common, 'dist/cjs/package.json', '{"type":"commonjs"}');
  for (const module of [
    'backend-impl', 'backend', 'env-impl', 'env', 'index', 'inference-session-impl', 'inference-session',
    'onnx-model', 'onnx-value', 'tensor-conversion-impl', 'tensor-conversion', 'tensor-factory-impl', 'tensor-factory',
    'tensor-impl-type-mapping', 'tensor-impl', 'tensor-utils-impl', 'tensor-utils', 'tensor', 'trace', 'type-helper', 'version',
  ]) file(common, 'dist/cjs/' + module + '.js');
  file(common, 'dist/cjs/personal.js');
  file(binding, 'dist/index.js.map');
  file(binding, 'bin/napi-v6/win32/x64/onnxruntime.dll');
  for (const [arch, cpu] of [['arm64', 0x0100000c], ['x64', 0x01000007]]) {
    const header = Buffer.alloc(32);
    header.writeUInt32LE(0xfeedfacf);
    header.writeUInt32LE(cpu, 4);
    file(binding, 'bin/napi-v6/darwin/' + arch + '/onnxruntime_binding.node', header);
    file(binding, 'bin/napi-v6/darwin/' + arch + '/libonnxruntime.' + version + '.dylib', header);
  }
  return { root, binding, version };
}

test('Apple Silicon and Intel packages only receive the selected runtime and matching JS API', t => {
  const { root, version } = fixture(t);
  for (const [target, arch] of [[3, 'arm64'], [1, 'x64']]) {
    const resources = path.join(root, arch, 'Resources');
    stageMacAudioRuntime(root, resources, target);
    const runtime = path.join(resources, 'audio-runtime');
    const binding = path.join(runtime, 'node_modules/onnxruntime-node');
    const bin = path.join(binding, 'bin/napi-v6');
    assert.deepEqual(fs.readdirSync(bin), ['darwin']);
    assert.deepEqual(fs.readdirSync(path.join(bin, 'darwin')), [arch]);
    assert.deepEqual(fs.readdirSync(path.join(bin, 'darwin', arch)).sort(),
      ['libonnxruntime.' + version + '.dylib', 'onnxruntime_binding.node']);
    assert.ok(fs.existsSync(path.join(runtime, 'onnxruntime-LICENSE.txt')));
    assert.ok(fs.existsSync(path.join(runtime, 'node_modules/onnxruntime-common/dist/cjs/package.json')));
    assert.ok(!fs.existsSync(path.join(runtime, 'node_modules/onnxruntime-common/dist/cjs/personal.js')));
    assert.ok(!fs.existsSync(path.join(binding, 'dist/index.js.map')));
  }
});

test('a wrong or missing native binary fails Mac packaging before signing', t => {
  const { root, binding } = fixture(t);
  const src = path.join(binding, 'bin/napi-v6/darwin/arm64/onnxruntime_binding.node');
  const dest = path.join(binding, 'bin/napi-v6/darwin/x64/onnxruntime_binding.node');
  fs.copyFileSync(src, dest);
  assert.throws(() => stageMacAudioRuntime(root, path.join(root, 'Resources'), 'x64'), /Invalid Mach-O/);
  fs.unlinkSync(src);
  assert.throws(() => stageMacAudioRuntime(root, path.join(root, 'Resources'), 'arm64'), /ENOENT/);
});
