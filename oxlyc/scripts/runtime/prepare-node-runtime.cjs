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

async function fetchArchive(archive, url, digest) {
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  if (!fs.existsSync(archive) || sha256(archive) !== digest) {
    const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
    if (!response.ok) throw new Error(`Official Node download failed (${response.status})`);
    fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
  }
  if (sha256(archive) !== digest) throw new Error('Official Node archive checksum mismatch');
}

async function prepare() {
  const executable = path.join(directory, 'node.exe');
  if (fs.existsSync(executable) && sha256(executable) === executableHash && fs.existsSync(path.join(directory, 'LICENSE'))) return directory;
  const name = `node-v${version}-win-x64`;
  const cache = path.join(root, '.tmp', 'node-runtime');
  const archive = path.join(cache, `${name}.zip`);
  const url = `https://nodejs.org/dist/v${version}/${name}.zip`;
  await fetchArchive(archive, url, archiveHash);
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
// The executable digests cover the original signed bin/node from each pinned release.
const macHashes = {
  arm64: {
    archiveSha256: '1f5ac075be50bed4780ea3be19a007fda95ea4d527d28d76d0b91de47d915115',
    executableSha256: 'b6fb419f0f43bb2fbca273700294dd2f3b685a64b60e8417c295f47646a70e4a',
  },
  x64: {
    archiveSha256: '6965578fd823e72c1b5387f5ab84cb25368f886e02eb8779e6f0fce6b91c27b7',
    executableSha256: 'bdcd4500054d48c9ec6058706795d91cac83e3e3eaced218434294d8f2fbf7fa',
  },
};

function macNode(arch) {
  if (!Object.hasOwn(macHashes, arch)) throw Error('Unsupported Mac Node architecture: ' + arch);
  const base = `https://nodejs.org/dist/v${version}/`;
  return { version, platform: 'darwin', arch, url: base + `node-v${version}-darwin-${arch}.tar.xz`,
    ...macHashes[arch], checksumSource: base + 'SHASUMS256.txt' };
}

async function prepareMacNode(projectDir, arch) {
  const manifest = macNode(arch);
  const name = `node-v${version}-darwin-${arch}`;
  const cache = path.join(projectDir, '.tmp/node-runtime');
  const archive = path.join(cache, path.basename(manifest.url));
  await fetchArchive(archive, manifest.url, manifest.archiveSha256);
  const result = spawnSync('tar', ['-xf', archive, '-C', cache, name + '/bin/node', name + '/LICENSE'],
    { windowsHide: true, encoding: 'utf8' });
  if (result.status !== 0) throw Error('Mac Node extraction failed: ' + (result.error || result.stderr));
  const source = path.join(cache, name);
  const binary = path.join(source, 'bin/node');
  if (sha256(binary) !== manifest.executableSha256) throw Error('Mac Node executable checksum mismatch');
  const output = path.join(projectDir, '.generated', 'node-runtime-v' + version + '-darwin-' + arch);
  fs.mkdirSync(output, { recursive: true });
  fs.copyFileSync(binary, path.join(output, 'node'));
  fs.chmodSync(path.join(output, 'node'), 0o755);
  fs.copyFileSync(path.join(source, 'LICENSE'), path.join(output, 'LICENSE'));
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return output;
}

module.exports = { prepare, directory, version, executableHash, macNode, prepareMacNode };
if (require.main === module) prepare().then(value => console.log(value)).catch(error => { console.error(error); process.exitCode = 1; });
