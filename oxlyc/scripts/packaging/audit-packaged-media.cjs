const fs = require('node:fs');
const path = require('node:path');
const { PLATFORM_PACKAGES, targetPackageName } = require('./platform-binaries.cjs');

function directoryBytes(root) {
  if (!fs.existsSync(root)) return 0;
  const stat = fs.statSync(root);
  if (stat.isFile()) return stat.size;
  return fs.readdirSync(root).reduce((total, entry) => total + directoryBytes(path.join(root, entry)), 0);
}

function assertBinary(file, executable) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size || (executable && process.platform !== 'win32' && !(stat.mode & 0o111))) {
    throw new Error('Missing or unusable packaged binary: ' + file);
  }
}

function findUnpackedRoot(input) {
  const candidates = [
    input,
    path.join(input, 'app.asar.unpacked', 'node_modules'),
    path.join(input, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules'),
    path.join(input, 'Resources', 'app.asar.unpacked', 'node_modules'),
    path.join(input, 'resources', 'app.asar.unpacked', 'node_modules'),
  ];
  const result = candidates.find((candidate) => fs.existsSync(path.join(candidate, '@ffmpeg-installer')) || fs.existsSync(path.join(candidate, '@ffprobe-installer')));
  if (!result) throw new Error(`Could not find app.asar.unpacked/node_modules below ${input}`);
  return result;
}

function auditPackagedMedia(input, platform, arch) {
  const target = targetPackageName(platform, arch);
  const nodeModules = findUnpackedRoot(path.resolve(input));
  const families = Object.fromEntries(Object.keys(PLATFORM_PACKAGES).map((family) => {
    const root = path.join(nodeModules, `@${family}-installer`);
    const windows = target.startsWith('win32-');
    assertBinary(path.join(root, target, windows ? family + '.exe' : family), !windows);
    const present = PLATFORM_PACKAGES[family]
      .filter((packageName) => fs.existsSync(path.join(root, packageName)))
      .map((packageName) => ({ packageName, bytes: directoryBytes(path.join(root, packageName)) }));
    return [family, present];
  }));
  const foreign = Object.values(families).flat().filter(({ packageName }) => packageName !== target);
  if (foreign.length) {
    throw new Error(`Foreign packaged media targets remain: ${foreign.map(({ packageName }) => packageName).join(', ')}`);
  }
  return { input: path.resolve(input), platform, arch, target, families };
}

// node-pty 1.1.0 loads the platform prebuild from this unpacked directory.
// Keep both Windows backends, including the older winpty fallback.
function auditPackagedPty(nodeModules, target) {
  if (!/^(win32|darwin)-(x64|arm64)$/.test(target)) return;
  const root = path.join(nodeModules, 'node-pty', 'prebuilds');
  // A native source build of node-pty removes the whole prebuilds directory.
  const fromSource = !fs.existsSync(root) && target === process.platform + '-' + process.arch;
  const runtime = fromSource ? path.join(nodeModules, 'node-pty/build/Release') : path.join(root, target);
  const required = target.startsWith('win32-')
    ? ['pty.node', 'winpty-agent.exe', 'winpty.dll', 'conpty.node', 'conpty_console_list.node',
      'conpty/conpty.dll', 'conpty/OpenConsole.exe']
    : ['pty.node', 'spawn-helper'];
  for (const name of required) assertBinary(path.join(runtime, name), name === 'spawn-helper');
  if (fromSource) return;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== target) throw new Error('Foreign node-pty prebuild: ' + entry.name);
  }
}

if (require.main === module) {
  const [input, platform = process.platform, arch = process.arch] = process.argv.slice(2);
  if (!input) throw new Error('Usage: node scripts/packaging/audit-packaged-media.cjs <app-or-resources-path> <platform> <arch>');
  console.log(JSON.stringify(auditPackagedMedia(input, platform, arch), null, 2));
}

module.exports = { auditPackagedMedia, auditPackagedPty, directoryBytes, findUnpackedRoot };

