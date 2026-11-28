// A pinned official Node runtime for SDKs which require bidirectional stdio.
// Never execute a PATH-provided Node in the installed application.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const version = '24.22.2';
const archiveHash = 'ca1bff5d8ead13c9f2ea404a176db46bd430704d5b5113734049fa365e7799e2';
const executableHash = '1c331340fa6cac5e4294725959070a143fa0507195a78ad77eed7943f719aac9';
const root = path.resolve(__dirname, '../..');
const directory = path.join(root, '.generated', `node-runtime-v${version}-win-x64`);
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function prepare() {
  const executable = path.join(directory, 'node.exe');
  if (fs.existsSync(executable) && sha256(executable) === executableHash && fs.existsSync(path.join(directory, 'LICENSE'))) return directory;
  const name = `node-v${version}-win-x64`;
  const cache = path.join(root, '.tmp', 'node-runtime');
  fs.mkdirSync(cache, { recursive: true });
  const archive = path.join(cache, `${name}.zip`);
  const url = `https://nodejs.org/dist/v${version}/${name}.zip`;
  if (!fs.existsSync(archive) || sha256(archive) !== archiveHash) {
    const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw new Error(`Official Node download failed (${response.status})`);
    fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  }
  if (sha256(archive) !== archiveHash) throw new Error('Official Node archive checksum mismatch');
  const extracted = path.join(cache, 'extracted');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Expand-Archive -LiteralPath $env:DOPI_NODE_ARCHIVE -DestinationPath $env:DOPI_NODE_EXTRACTED -Force'], {
    windowsHide: true, encoding: 'utf8', env: { ...process.env, DOPI_NODE_ARCHIVE: archive, DOPI_NODE_EXTRACTED: extracted },
  });
  if (result.status !== 0) throw new Error(`Official Node extraction failed: ${result.stderr}`);
  const source = path.join(extracted, name);
  if (sha256(path.join(source, 'node.exe')) !== executableHash) throw new Error('Official Node executable checksum mismatch');
  fs.mkdirSync(directory, { recursive: true });
  for (const file of ['node.exe', 'LICENSE']) fs.copyFileSync(path.join(source, file), path.join(directory, file));
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({
    version, platform: 'win32', arch: 'x64', url, archiveSha256: archiveHash, executableSha256: executableHash,
    checksumSource: `https://nodejs.org/dist/v${version}/SHASUMS256.txt`,
  }, null, 2));
  return directory;
}
module.exports = { prepare, directory, version, executableHash };
if (require.main === module) prepare().then(value => console.log(value)).catch(error => { console.error(error); process.exitCode = 1; });
