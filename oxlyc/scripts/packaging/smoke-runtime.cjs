// Run with the matching Electron binary; inspect packaged code without starting app services.
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');

const packageRoot = path.resolve(process.argv[2]);
const resources = path.join(packageRoot, 'resources');
const archive = path.join(resources, 'app.asar');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-packaged-runtime-'));
app.setPath('appData', sandbox);
app.setPath('userData', path.join(sandbox, 'profile'));
app.setPath('documents', sandbox);
process.env.OXLYC_SETTINGS_DIR = path.join(sandbox, 'settings');
process.env.HERMES_HOME = path.join(sandbox, 'hermes');
process.env.OXLYC_PROJECTS_DIR = path.join(sandbox, 'projects');
app.setAppPath(archive);
let unexpectedOperations = 0;
function denyExternalOperation() {
  unexpectedOperations++;
  throw new Error('The package import smoke test forbids network and service startup');
}
for (const protocol of ['node:http', 'node:https']) {
  const transport = require(protocol);
  transport.request = transport.get = denyExternalOperation;
}
require('node:net').Socket.prototype.connect = denyExternalOperation;
globalThis.fetch = denyExternalOperation;
const childProcess = require('node:child_process');
for (const operation of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  childProcess[operation] = denyExternalOperation;
}

function files(root) {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(root, entry.name);
    return entry.isDirectory() ? files(file) : [file];
  });
}
function verifyHtml(root) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const match of html.matchAll(/(?:src|href)=["'](\.\/[^"']+)["']/g)) {
    assert.ok(fs.existsSync(path.resolve(root, match[1])), `Missing HTML resource: ${match[1]}`);
  }
}
function hash(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function verifyBot(resource) {
  const root = path.join(archive, 'resources', resource);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'SOURCE.json'), 'utf8'));
  for (const entry of manifest.files) {
    if (entry.path.split('/').some(part => ['.gitignore', '.DS_Store'].includes(part))) continue;
    const data = fs.readFileSync(path.join(root, entry.path));
    if (hash(data) === entry.sha256) continue;
    const text = data.toString('utf8');
    assert.ok(Buffer.from(text).equals(data) && hash(Buffer.from(text.replace(/\r\n/g, '\n'))) === entry.sha256,
      `Bundled skill integrity failed: ${resource}/${entry.path}`);
  }
}

app.whenReady().then(async () => {
  const requireApp = createRequire(path.join(archive, 'package.json'));
  const manifest = requireApp('./package.json');
  const imported = [];
  for (const name of Object.keys(manifest.dependencies)) {
    // Match electron/files/pdfText.ts. PDF.js's browser entry needs a DOM.
    const specifier = name === 'pdfjs-dist' ? 'pdfjs-dist/legacy/build/pdf.mjs'
      : name === '@modelcontextprotocol/sdk' ? `${name}/client/index.js` : name;
    const resolved = requireApp.resolve(specifier);
    assert.ok(resolved.startsWith(archive + path.sep), `Dependency escaped package: ${name}`);
    if (name === 'pdfjs-dist') {
      const pdf = await import(pathToFileURL(resolved).href);
      assert.equal(typeof pdf.getDocument, 'function');
    } else assert.ok(requireApp(specifier) !== undefined, `Could not import ${name}`);
    imported.push(name);
  }
  requireApp('./dist-electron/ai/hermes/officialGateway.cjs');
  for (const family of ['ffmpeg', 'ffprobe']) {
    const executable = requireApp(`@${family}-installer/${family}`).path.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    assert.ok(fs.realpathSync(executable).startsWith(archive + '.unpacked' + path.sep), `External media binary: ${family}`);
    const output = execFileSync(executable, ['-version'], { encoding: 'utf8', windowsHide: true });
    assert.ok(output.toLowerCase().includes(family));
  }
  const depthRoot = path.join(resources, 'depth-video-tool/v1');
  const depth = JSON.parse(fs.readFileSync(path.join(depthRoot, 'manifest.json'), 'utf8'));
  for (const entry of depth.files) {
    const data = fs.readFileSync(path.join(depthRoot, entry.path));
    assert.equal(data.length, entry.bytes, `Depth runtime size: ${entry.path}`);
    assert.equal(hash(data), entry.sha256, `Depth runtime hash: ${entry.path}`);
  }
  assert.ok(require(path.join(depthRoot, 'node_modules/onnxruntime-node')).InferenceSession);
  verifyHtml(path.join(archive, 'dist'));
  const desktop = path.join(resources, 'hermes-desktop');
  verifyHtml(desktop);
  const hermesBuild = JSON.parse(fs.readFileSync(path.join(desktop, 'oxlyc-build.json'), 'utf8'));
  if (Number(hermesBuild.version.split('.')[0]) >= 1) {
    assert.ok(requireApp('./dist-electron/ai/hermes/webappAssets.js').hasOfficialWebapp(desktop), 'Missing official Hermes Webapp');
    verifyHtml(path.join(desktop, 'webapp'));
  }
  for (const resource of ['drama-bot', 'visual-director-bot']) verifyBot(resource);
  const outputFiles = files(path.join(archive, 'dist-electron')).map(file => path.relative(archive, file).replaceAll('\\', '/'));
  assert.ok(!outputFiles.some(file => /(?:\.map$|Fixtures\.js$|\/(?:testSupport|fixtures)\/|\.(?:test|spec)\.js$)/.test(file)));
  const publicDirectory = path.join(archive, 'public');
  if (fs.existsSync(publicDirectory)) assert.deepEqual(fs.readdirSync(publicDirectory), ['license-gate.html']);
  if (fs.existsSync(path.join(archive, 'dist-electron/licensing/window.js')))
    assert.ok(fs.existsSync(path.join(publicDirectory, 'license-gate.html')), 'Missing account window');
  for (const name of ['blobatar', 'socket.io', 'socket.io-client', '@radix-ui/react-switch', '@tabler/icons-react', 'three']) {
    assert.ok(!fs.existsSync(path.join(archive, 'node_modules', name)), `Unused renderer package still shipped: ${name}`);
  }
  assert.equal(unexpectedOperations, 0, 'A dependency attempted network or service startup during import');
  const result = { passed: true, electron: process.versions.electron, imported, ffmpegAndFfprobe: true,
    depthRuntimeIntegrity: true, botResourceIntegrity: true, htmlResources: true, cleanOutput: true,
    sandbox, servicesStarted: false, accountsProbed: false, generationRequests: 0 };
  console.log(JSON.stringify(result));
  const report = process.argv[3];
  if (report) fs.writeFileSync(path.resolve(report), JSON.stringify(result, null, 2));
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
