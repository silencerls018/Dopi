const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { normalizeArch } = require('./platform-binaries.cjs');

// Newer ORT packages omit the Intel Mac binary. Resolve both the binding and
// its matching CommonJS API through the pinned mac alias, even on cross builds.
function stageMacAudioRuntime(projectDir, resourcesPath, targetArch) {
  const arch = normalizeArch(targetArch);
  if (!['arm64', 'x64'].includes(arch)) throw Error('Unsupported Mac audio runtime target: ' + arch);
  const appRequire = createRequire(path.resolve(projectDir, 'package.json'));
  const bindingManifest = appRequire.resolve('onnxruntime-node-mac/package.json');
  const binding = path.dirname(bindingManifest);
  const commonEntry = createRequire(bindingManifest).resolve('onnxruntime-common');
  const common = path.resolve(path.dirname(commonEntry), '../..');
  const { version } = require(bindingManifest);
  if (version !== '1.23.2' || require(path.join(common, 'package.json')).version !== version) {
    throw Error('Unexpected Mac ONNX Runtime version or mismatched onnxruntime-common');
  }

  const root = path.join(resourcesPath, 'audio-runtime');
  const modules = path.join(root, 'node_modules');
  const bin = 'bin/napi-v6/darwin/' + arch;
  const files = [
    'package.json', 'dist/backend.js', 'dist/binding.js', 'dist/index.js', 'dist/version.js',
    bin + '/onnxruntime_binding.node', bin + '/libonnxruntime.' + version + '.dylib',
  ];
  for (const relative of files) {
    const src = path.join(binding, relative);
    const dest = path.join(modules, 'onnxruntime-node', relative);
    if (relative.startsWith(bin)) verifyMachO(src, arch);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
  const commonTarget = path.join(modules, 'onnxruntime-common');
  fs.mkdirSync(path.join(commonTarget, 'dist/cjs'), { recursive: true });
  fs.copyFileSync(path.join(common, 'package.json'), path.join(commonTarget, 'package.json'));
  const api = [
    'backend-impl', 'backend', 'env-impl', 'env', 'index', 'inference-session-impl', 'inference-session',
    'onnx-model', 'onnx-value', 'tensor-conversion-impl', 'tensor-conversion', 'tensor-factory-impl', 'tensor-factory',
    'tensor-impl-type-mapping', 'tensor-impl', 'tensor-utils-impl', 'tensor-utils', 'tensor', 'trace', 'type-helper', 'version',
  ];
  for (const file of ['package.json', ...api.map(name => name + '.js')]) {
    fs.copyFileSync(path.join(common, 'dist/cjs', file), path.join(commonTarget, 'dist/cjs', file));
  }
  fs.copyFileSync(path.join(__dirname, 'onnxruntime-LICENSE.txt'), path.join(root, 'onnxruntime-LICENSE.txt'));
  const packaged = createRequire(path.join(modules, 'onnxruntime-node/dist/index.js'));
  if (packaged.resolve('onnxruntime-common') !== fs.realpathSync(path.join(commonTarget, 'dist/cjs/index.js'))) {
    throw Error('Mac audio runtime must resolve its bundled onnxruntime-common');
  }
}

function verifyMachO(file, arch) {
  const header = Buffer.alloc(8);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, header, 0, header.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const cpu = arch === 'arm64' ? 0x0100000c : 0x01000007;
  if (header.readUInt32LE(0) !== 0xfeedfacf || header.readUInt32LE(4) !== cpu) {
    throw Error('Invalid Mach-O binary for ' + arch + ': ' + file);
  }
}

module.exports = { stageMacAudioRuntime };
