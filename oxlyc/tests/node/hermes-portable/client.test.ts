import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Agent, createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { Header, Pax } from 'tar';
import { verifyReleaseEnvelope, safeRelativePath, type ReleaseData, type ReleasePolicy, PortableRuntimeError } from '../../../electron/ai/hermes/portable/manifest';
import { assertSafeAncestors, extractReleaseArchive, verifyRuntimeInventory } from '../../../electron/ai/hermes/portable/archive';
import { downloadAndExtractRelease, downloadReleaseArchive, fetchReleaseEnvelope, type DownloadPolicy } from '../../../electron/ai/hermes/portable/download';
import { PortableRuntimeStore, type StoreOptions } from '../../../electron/ai/hermes/portable/store';
import { PortableRuntimeCoordinator, type PortableRuntimeHost } from '../../../electron/ai/hermes/portable/coordinator';
import { formatPortableRuntimeError, sanitizePortableRuntimeDiagnosticText } from '../../../electron/ai/hermes/portable/diagnostics';
import { PORTABLE_BASELINE_RELEASE, explainPortableRuntimeError, parsePortableRuntimeSource, portableArchiveUrl, portableDownloadConfiguration, portableReleasePolicy } from '../../../electron/ai/hermes/portable/config';
import { readPortableRuntimeSource, writePortableRuntimeSource } from '../../../electron/ai/hermes/portable/sourcePreference';

const pair = generateKeyPairSync('ed25519');
const publicKeyPem = pair.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const keyId = createHash('sha256').update(pair.publicKey.export({ format: 'der', type: 'spki' })).digest('hex').slice(0, 16);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const baseFiles: Record<string, Buffer> = {
  'manifest.json': Buffer.from('{}'), 'tools/python/python.exe': Buffer.from('MZpython'), 'bin/hermes.exe': Buffer.from('MZhermes'),
  'dopi/python.py': Buffer.from('print("bootstrap")'), 'repo/hermes_cli/main.py': Buffer.from('pass'),
  'venv/Lib/site-packages/fixture.py': Buffer.from('pass'), 'desktop/index.html': Buffer.from('<html>fixture</html>'),
  'desktop/oxlyc-build.json': Buffer.from(JSON.stringify({ version: '0.22.5', sha: 'a'.repeat(40) })),
};
type Entry = { path: string; bytes?: Buffer; type?: string; linkpath?: string; size?: number };
function rawTar(entries: Entry[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const bytes = entry.bytes || Buffer.alloc(0);
    const h = new Header({ path: entry.path, size: entry.size ?? bytes.length, type: (entry.type || 'File') as 'File', mode: 0o644,
      uid: 0, gid: 0, mtime: new Date(0), linkpath: entry.linkpath });
    const header = Buffer.alloc(512); h.encode(header); blocks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  blocks.push(Buffer.alloc(1024)); return Buffer.concat(blocks);
}
function signed(data: unknown) {
  const payload = Buffer.from(JSON.stringify(data));
  return { keyId, payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') };
}
function fixture(options: { files?: Record<string, Buffer>; entries?: Entry[]; raw?: Buffer; archive?: Buffer; url?: string } = {}) {
  const files = options.files || baseFiles;
  const archive = options.archive || gzipSync(options.raw || rawTar(options.entries || Object.entries(files).map(([path, bytes]) => ({ path, bytes }))));
  const data: ReleaseData = { schema: 'dopi-hermes-release/v1', releaseId: 'hermes-0.22.5-win-x64.1', sequence: 1,
    hermes: { version: '0.22.5', sha: 'a'.repeat(40) }, platform: 'win32', arch: 'x64', minimumAppVersion: '0.19.11', createdAt: '2026-10-30T00:00:00.000Z',
    archive: { url: options.url || origin + '/archive', format: 'tar.gz', size: archive.length, sha256: digest(archive), unpackedSize: Object.values(files).reduce((n, x) => n + x.length, 0) },
    runtime: { python: 'tools/python/python.exe', bootstrap: 'dopi/python.py', worker: 'bin/hermes.exe', repo: 'repo', sitePackages: 'venv/Lib/site-packages', desktop: 'desktop' },
    files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, { size: bytes.length, sha256: digest(bytes) }])) };
  return { archive, data, envelope: signed(data) };
}
let work: string, server: Server, other: Server, origin: string, otherOrigin: string, agent: Agent;
let current: ReturnType<typeof fixture>, requestHeaders: Record<string, unknown>[] = [];
function verification(extra: Partial<ReleasePolicy> = {}): ReleasePolicy {
  return { publicKeyPem, appVersion: '0.19.11', platform: 'win32', arch: 'x64', allowedOrigins: new Set([origin, otherOrigin]), ...extra };
}
function network(extra: Partial<DownloadPolicy> = {}): DownloadPolicy { return { allowedOrigins: new Set([origin, otherOrigin]), agent, timeoutMs: 10000, ...extra }; }
async function location(name: string): Promise<string> { const dir = await fs.mkdtemp(path.join(work, name)); return dir; }
async function extract(value: ReturnType<typeof fixture>, name = 'extract-') {
  const folder = await location(name), archive = path.join(folder, 'runtime.tar.gz'), destination = path.join(folder, '新目录 with spaces');
  await fs.writeFile(archive, value.archive);
  const release = verifyReleaseEnvelope(value.envelope, verification());
  return { result: extractReleaseArchive(archive, release, { destination }), destination, folder, release, archive };
}
function code(expected: string) { return (error: unknown) => error instanceof PortableRuntimeError && error.code === expected; }

before(async () => {
  const base = path.resolve('.tmp/hermes-portable-client'); await fs.mkdir(base, { recursive: true }); work = await fs.mkdtemp(path.join(base, 'fixtures-'));
  const key = path.join(work, 'tls-key.pem'), cert = path.join(work, 'tls-cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  const tls = { key: await fs.readFile(key), cert: await fs.readFile(cert) }; agent = new Agent({ ca: tls.cert });
  other = createServer(tls, (req, res) => { requestHeaders.push(req.headers); res.writeHead(200, { 'Content-Length': current.archive.length }); res.end(current.archive); });
  await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve)); otherOrigin = `https://127.0.0.1:${(other.address() as AddressInfo).port}`;
  server = createServer(tls, (req, res) => {
    requestHeaders.push(req.headers);
    if (req.url === '/redirect') { res.writeHead(302, { Location: otherOrigin + '/archive' }); res.end(); }
    else if (req.url === '/downgrade') { res.writeHead(302, { Location: 'http://127.0.0.1/archive' }); res.end(); }
    else if (req.url === '/outside') { res.writeHead(302, { Location: 'https://example.invalid/evil' }); res.end(); }
    else if (req.url === '/loop') { res.writeHead(302, { Location: '/loop' }); res.end(); }
    else if (req.url === '/manifest') { res.end(JSON.stringify(current.envelope)); }
    else if (req.url === '/wrong-length') { res.writeHead(200, { 'Content-Length': current.archive.length + 1 }); res.end(current.archive); }
    else if (req.url === '/corrupt') { const data = Buffer.from(current.archive); data[20] ^= 1; res.end(data); }
    else if (req.url === '/truncated') { res.end(current.archive.subarray(0, current.archive.length - 4)); }
    else if (req.url === '/huge') { res.end(Buffer.alloc(20000)); }
    else if (req.url === '/slow') { const timer = setTimeout(() => res.end(current.archive), 500); res.on('close', () => clearTimeout(timer)); }
    else { res.writeHead(200, { 'Content-Length': current.archive.length }); for (let p = 0; p < current.archive.length; p += 16384) res.write(current.archive.subarray(p, p + 16384)); res.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); origin = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  current = fixture();
});
after(async () => {
  agent?.destroy(); server?.closeAllConnections(); other?.closeAllConnections();
  await Promise.all([server && new Promise<void>(resolve => server.close(() => resolve())), other && new Promise<void>(resolve => other.close(() => resolve()))]);
  if (work && path.resolve(work).startsWith(path.resolve('.tmp/hermes-portable-client') + path.sep)) await fs.rm(work, { recursive: true, force: true });
});

test('verifies signed release and deeply freezes trust-relevant records', () => {
  const value = fixture(), release = verifyReleaseEnvelope(JSON.stringify(value.envelope), verification({ fixedReleaseId: value.data.releaseId, minimumSequence: 1 }));
  assert.equal(release.runtime.python, 'tools/python/python.exe'); assert.equal(Object.isFrozen(release.files['manifest.json']), true);
});

test('CNB rejects replay of a legacy manifest for installation but can repair the original signed archive', async () => {
  const value = fixture({ url: 'https://github.com/silencerls018/hermes-portable/releases/download/hermes-0.22.5-win-x64.1/Hermes-0.22.5-win-x64.1.tar.gz' });
  const envelope = JSON.stringify(value.envelope), verificationPolicy = verification({ allowedOrigins: new Set(['https://github.com']) });
  const downloads = portableDownloadConfiguration('cnb'), requests: string[] = [];
  const transport: DownloadPolicy = { ...downloads.network, fetch: async (url, init) => {
    requests.push(url); assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'manual');
    return new Response(url.endsWith('release.json') ? envelope : new Uint8Array(value.archive));
  } };
  await assert.rejects(fetchReleaseEnvelope(downloads.bootstrapUrl, verificationPolicy, transport), code('RELEASE_ROLLBACK_REJECTED'));
  const candidate = { release: verifyReleaseEnvelope(envelope, verificationPolicy) };
  const destination = path.join(await location('cnb-source-'), 'runtime.tar.gz');
  await downloadReleaseArchive(candidate.release, destination, transport);
  assert.equal(digest(await fs.readFile(destination)), value.data.archive.sha256);
  assert.equal(candidate.release.archive.url, value.data.archive.url);
  assert.deepEqual(requests, [downloads.bootstrapUrl,
    'https://cnb.cool/oclyc/hermes-portable/-/commit-assets/download/6dd2dc633c4d0dce4af73676d16ed11cd160f508/Hermes-0.22.5-win-x64.1.tar.gz']);
  assert.equal(downloads.updateUrl, 'https://cnb.cool/oclyc/hermes-portable/-/commit-assets/download/6dd2dc633c4d0dce4af73676d16ed11cd160f508/release-v2.json');
  assert.equal(new URL(downloads.bootstrapUrl).pathname.split('/').pop(), `${PORTABLE_BASELINE_RELEASE}-release.json`);
  assert.equal(portableReleasePolicy('0.19.11').allowedOrigins.has('https://cnb.cool'), false);
});

test('mirror admission rejects copied releases, alternate repositories/tags and unsafe redirect hosts', async () => {
  const allowedOrigins = new Set(['https://github.com']);
  for (const url of [
    'https://github.com/attacker/hermes-portable/releases/download/hermes-0.22.5-win-x64.1/Hermes.tar.gz',
    'https://github.com/silencerls018/hermes-portable/releases/download/wrong-tag/Hermes.tar.gz',
    'https://github.com/silencerls018/hermes-portable/releases/download/hermes-0.22.5-win-x64.1/Hermes.tar.gz?alternate=true',
    'https://github.com/silencerls018/hermes-portable/releases/download/hermes-0.22.5-win-x64.1/Hermes-different-version.tar.gz',
  ]) {
    const release = verifyReleaseEnvelope(fixture({ url }).envelope, verification({ allowedOrigins }));
    assert.throws(() => portableArchiveUrl('cnb', release), code('UNSUPPORTED_RUNTIME_MIRROR_ARCHIVE'));
  }
  const value = fixture({ url: 'https://github.com/silencerls018/hermes-portable/releases/download/hermes-0.22.5-win-x64.1/Hermes-0.22.5-win-x64.1.tar.gz' });
  const release = verifyReleaseEnvelope(value.envelope, verification({ allowedOrigins }));
  let requests = 0, mappings = 0;
  const target = path.join(await location('mirror-admission-'), 'runtime.tar.gz');
  await assert.rejects(downloadReleaseArchive({ ...release }, target, { ...portableDownloadConfiguration('cnb').network,
    resolveArchiveUrl: () => { mappings++; return 'https://cnb.cool/forged'; }, fetch: async () => { requests++; return new Response(''); } }));
  assert.equal(mappings, 0); assert.equal(requests, 0);
  await assert.rejects(downloadReleaseArchive(release, target, { ...portableDownloadConfiguration('cnb').network,
    retries: 0, fetch: async () => { requests++; return new Response(null, { status: 302, headers: { location: 'https://evil.cnb.cool/archive' } }); } }));
  assert.equal(requests, 1); assert.equal(existsSync(target), false);
  for (const invalid of [null, 'CNB', 'https://cnb.cool', { source: 'cnb' }]) assert.throws(() => parsePortableRuntimeSource(invalid), /INVALID_RUNTIME_DOWNLOAD_SOURCE/);
});

test('mirror corruption is rejected by the original publisher hash and cleans the partial archive', async () => {
  const value = fixture({ url: 'https://github.com/silencerls018/hermes-portable/releases/download/hermes-0.22.5-win-x64.1/Hermes-0.22.5-win-x64.1.tar.gz' });
  const release = verifyReleaseEnvelope(value.envelope, verification({ allowedOrigins: new Set(['https://github.com']) }));
  const corrupted = Buffer.from(value.archive); corrupted[20] ^= 1;
  const target = path.join(await location('mirror-corrupt-'), 'runtime.tar.gz');
  await assert.rejects(downloadReleaseArchive(release, target, { ...portableDownloadConfiguration('cnb').network,
    fetch: async () => new Response(new Uint8Array(corrupted)) }), code('DOWNLOAD_HASH_MISMATCH'));
  assert.equal(existsSync(target), false);
});

test('download preference persists only the source enum, defaults safely and leaves no temporary files', async () => {
  const directory = await location('source-pref-'); assert.equal(readPortableRuntimeSource(directory), 'cnb');
  writePortableRuntimeSource(directory, 'cnb'); assert.equal(readPortableRuntimeSource(directory), 'cnb');
  writePortableRuntimeSource(directory, 'github'); assert.equal(readPortableRuntimeSource(directory), 'github');
  assert.deepEqual(await fs.readdir(directory), ['hermes-runtime-source.json']);
  await fs.writeFile(path.join(directory, 'hermes-runtime-source.json'), JSON.stringify({ schema: 1, source: 'https://attacker.invalid' }));
  assert.equal(readPortableRuntimeSource(directory), 'cnb');
  await fs.writeFile(path.join(directory, 'hermes-runtime-source.json'), '{broken');
  assert.equal(readPortableRuntimeSource(directory), 'cnb');
});
test('rejects substituted key, edited payload, malformed signature and unsigned manifest', () => {
  const value = fixture(), altered = { ...value.envelope, payload: Buffer.from(JSON.stringify({ ...value.data, sequence: 2 })).toString('base64') };
  assert.throws(() => verifyReleaseEnvelope(altered, verification()), code('RELEASE_SIGNATURE_INVALID'));
  assert.throws(() => verifyReleaseEnvelope({ ...value.envelope, keyId: '0'.repeat(16) }, verification()), code('RELEASE_KEY_MISMATCH'));
  assert.throws(() => verifyReleaseEnvelope({ ...value.envelope, signature: value.envelope.signature + '=' }, verification()));
  assert.throws(() => verifyReleaseEnvelope(value.data, verification()), code('INVALID_RELEASE_ENVELOPE'));
});
test('pins release id, sequence, platform and minimum app version', () => {
  const value = fixture();
  for (const [extra, expected] of [[{ fixedReleaseId: 'different' }, 'RELEASE_ID_MISMATCH'], [{ minimumSequence: 2 }, 'RELEASE_ROLLBACK_REJECTED'],
    [{ arch: 'arm64' }, 'RELEASE_PLATFORM_MISMATCH'], [{ appVersion: '0.19.10' }, 'APP_UPDATE_REQUIRED']] as const)
    assert.throws(() => verifyReleaseEnvelope(value.envelope, verification(extra)), code(expected));
});
test('strict schema, declared totals, file limits and runtime inventory are enforced', () => {
  const value = fixture();
  assert.throws(() => verifyReleaseEnvelope(signed({ ...value.data, unexpected: 1 }), verification()), code('INVALID_RELEASE_PAYLOAD'));
  assert.throws(() => verifyReleaseEnvelope(signed({ ...value.data, archive: { ...value.data.archive, unpackedSize: 1 } }), verification()), code('UNPACKED_SIZE_MISMATCH'));
  assert.throws(() => verifyReleaseEnvelope(value.envelope, verification({ limits: { maxFiles: 1 } })), code('INVALID_FILE_INVENTORY'));
  assert.throws(() => verifyReleaseEnvelope(signed({ ...value.data, runtime: { ...value.data.runtime, python: 'missing.exe' } }), verification()), code('INVALID_RUNTIME_PATHS'));
});
test('enforces signed payload, archive and expanded byte limits before downloading', () => {
  const value = fixture();
  assert.throws(() => verifyReleaseEnvelope(value.envelope, verification({ limits: { maxPayloadBytes: 128 } })), code('INVALID_SIGNATURE_ENCODING'));
  assert.throws(() => verifyReleaseEnvelope(value.envelope, verification({ limits: { maxArchiveBytes: 1 } })), code('INVALID_ARCHIVE'));
  assert.throws(() => verifyReleaseEnvelope(value.envelope, verification({ limits: { maxUnpackedBytes: 1 } })), code('INVALID_ARCHIVE'));
});
test('handles large valid signed inventories without buffering archive data', () => {
  const value = fixture();
  for (let i = 0; i < 20000; i++) value.data.files[`repo/large-inventory/file-${i}.py`] = { size: 0, sha256: digest(Buffer.alloc(0)) };
  const release = verifyReleaseEnvelope(signed(value.data), verification());
  assert.equal(Object.keys(release.files).length, 20000 + Object.keys(baseFiles).length);
});
test('rejects Windows paths, reserved names, case aliases and directory/file collisions', () => {
  for (const name of ['../evil', '/absolute', 'C:/file', 'a\\b', 'a:stream', 'a/CON.txt', 'COM¹', 'x./a', 'x /a', 'a//b', 'a/../b', 'a/?b', 'nul.txt']) assert.equal(safeRelativePath(name), false, name);
  assert.equal(safeRelativePath('中文目录/带 空格.py'), true);
  for (const name of ['repo/HERMES_CLI/other.py', 'repo']) {
    const value = fixture({ files: { ...baseFiles, [name]: Buffer.from('x') } });
    assert.throws(() => verifyReleaseEnvelope(value.envelope, verification()), code('AMBIGUOUS_PAYLOAD_PATH'));
  }
});
test('extracts full payload, validates inventory and relocates to Chinese/spaced directory', async () => {
  const trial = await extract(fixture()); await trial.result;
  await verifyRuntimeInventory(trial.destination, trial.release);
  const moved = path.join(trial.folder, '搬迁 完整包'); await fs.rename(trial.destination, moved); await verifyRuntimeInventory(moved, trial.release);
  await fs.writeFile(path.join(moved, 'unexpected.py'), 'x');
  await assert.rejects(verifyRuntimeInventory(moved, trial.release), code('UNKNOWN_PAYLOAD_MEMBER'));
});
test('accepts official Python tar PAX long Unicode path shape', async () => {
  const name = 'repo/' + '长'.repeat(40) + '/module.py', bytes = Buffer.from('long-path');
  const pax = new Pax({ path: name }).encode(); assert.ok(pax);
  const existing = rawTar(Object.entries(baseFiles).map(([path, bytes]) => ({ path, bytes }))).subarray(0, -1024);
  const tail = rawTar([{ path: 'placeholder.py', bytes }]);
  const trial = await extract(fixture({ files: { ...baseFiles, [name]: bytes }, raw: Buffer.concat([existing, pax, tail]) })); await trial.result;
});
test('PAX admits a complete safe name when Python truncates its redundant 100-byte placeholder at a dot', async () => {
  const name = 'repo/' + 'x'.repeat(94) + '.md', placeholder = name.slice(0, 100), bytes = Buffer.from('article reference');
  assert.equal(Buffer.byteLength(placeholder), 100); assert.ok(placeholder.endsWith('.'));
  const pax = new Pax({ path: name }).encode(); assert.ok(pax);
  const existing = rawTar(Object.entries(baseFiles).map(([path, bytes]) => ({ path, bytes }))).subarray(0, -1024);
  const raw = Buffer.concat([existing, pax, rawTar([{ path: placeholder, bytes }])]);
  const trial = await extract(fixture({ files: { ...baseFiles, [name]: bytes }, raw })); await trial.result;
  assert.equal(await fs.readFile(path.join(trial.destination, name), 'utf8'), bytes.toString());
  const withoutPax = await extract(fixture({ files: { ...baseFiles, [name]: bytes }, raw: Buffer.concat([existing, rawTar([{ path: placeholder, bytes }])]) }));
  await assert.rejects(withoutPax.result, code('UNSAFE_ARCHIVE_PATH'));
  for (const unsafe of ['../outside.md', 'repo/CON.txt', 'repo/trailing.']) {
    const override = new Pax({ path: unsafe }).encode(); assert.ok(override);
    const malicious = await extract(fixture({ raw: Buffer.concat([existing, override, rawTar([{ path: 'safe.md', bytes }])]) }));
    await assert.rejects(malicious.result, code('UNSAFE_ARCHIVE_PATH'));
  }
});
test('rejects unknown/duplicate members and declared file size mismatches; removes failed candidate', async () => {
  const entries = Object.entries(baseFiles).map(([path, bytes]) => ({ path, bytes }));
  for (const additions of [[{ path: 'unknown.py', bytes: Buffer.from('x') }], [entries[0]], [{ path: entries[0].path, bytes: Buffer.from('longer') }]]) {
    const trial = await extract(fixture({ entries: [...entries, ...additions] })); await assert.rejects(trial.result);
    await assert.rejects(fs.stat(trial.destination), { code: 'ENOENT' });
  }
});
test('rejects symlinks, hardlinks, devices, traversal and Windows archive aliases', async () => {
  for (const evil of [{ path: '../escape.py', bytes: Buffer.from('bad') }, { path: 'repo\\evil', bytes: Buffer.from('bad') },
    { path: 'repo/CON.txt', bytes: Buffer.from('bad') }, { path: 'repo/link', type: 'SymbolicLink', linkpath: '../escape' },
    { path: 'repo/hard', type: 'Link', linkpath: 'manifest.json' }, { path: 'repo/device', type: 'CharacterDevice' }]) {
    const trial = await extract(fixture({ entries: [evil, ...Object.entries(baseFiles).map(([path, bytes]) => ({ path, bytes }))] }));
    await assert.rejects(trial.result); await assert.rejects(fs.stat(trial.destination), { code: 'ENOENT' });
  }
});
test('rejects truncated tar, truncated gzip and hidden trailing archive', async () => {
  const raw = rawTar(Object.entries(baseFiles).map(([path, bytes]) => ({ path, bytes }))), valid = gzipSync(raw);
  for (const archive of [gzipSync(raw.subarray(0, raw.length - 512)), valid.subarray(0, valid.length - 4), gzipSync(Buffer.concat([raw, raw]))]) {
    const trial = await extract(fixture({ archive })); await assert.rejects(trial.result);
  }
});
test('enforces tar framing expansion limit even for signed padding', async () => {
  const value = fixture(), folder = await location('expansion-'), archive = path.join(folder, 'archive.gz'); await fs.writeFile(archive, value.archive);
  const release = verifyReleaseEnvelope(value.envelope, verification());
  await assert.rejects(extractReleaseArchive(archive, release, { destination: path.join(folder, 'runtime'), limits: { maxTarOverheadBytes: 1 } }), code('TAR_EXPANSION_LIMIT'));
});
test('rejects tampered member bytes and preserves existing destination', async () => {
  const value = fixture(); value.data.files['manifest.json'].sha256 = '0'.repeat(64); value.envelope = signed(value.data);
  const trial = await extract(value); await assert.rejects(trial.result);
  const good = await extract(fixture()); await good.result;
  await assert.rejects(extractReleaseArchive(good.archive, good.release, { destination: good.destination }), { code: 'EEXIST' });
  assert.equal(await fs.readFile(path.join(good.destination, 'manifest.json'), 'utf8'), '{}');
});
test('ancestor checks bound reads to four, visit every path and never cache prior checks', async context => {
  const root = path.parse(work).root, parts = Array.from({ length: 9 }, (_, i) => 'ancestor-' + i);
  const expected = parts.map((_, i) => path.join(root, ...parts.slice(0, i + 1)));
  const info = { isDirectory: () => true, isSymbolicLink: () => false };
  const pending: { resolve: (value: typeof info) => void; reject: (error: unknown) => void }[] = [];
  const visited: string[] = []; let active = 0, maximum = 0, immediate = false;
  context.mock.method(fs, 'lstat', async (file: string) => {
    visited.push(file); active++; maximum = Math.max(maximum, active);
    try { return immediate ? info : await new Promise<typeof info>((resolve, reject) => pending.push({ resolve, reject })); }
    finally { active--; }
  });
  const check = assertSafeAncestors(path.join(root, ...parts));
  assert.equal(visited.length, 4); assert.equal(active, 4);
  pending[0].resolve(info); pending[1].reject(Object.assign(new Error('not created yet'), { code: 'ENOENT' })); pending[2].resolve(info);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(visited.length, 4); // One slow query holds the next batch.
  pending[3].resolve(info); await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(visited.length, 8); assert.equal(active, 4);
  for (const item of pending.slice(4, 8)) item.resolve(info);
  await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(visited.length, 9);
  pending[8].resolve(info); await check;
  assert.equal(active, 0); assert.equal(maximum, 4); assert.deepEqual(visited, expected);
  immediate = true; await assertSafeAncestors(path.join(root, ...parts));
  assert.deepEqual(visited, [...expected, ...expected]);
});
test('ancestor failures wait for every in-flight query and report the earliest path error', async context => {
  const root = path.parse(work).root, target = path.join(root, 'one', 'two', 'three', 'four', 'five');
  const info = { isDirectory: () => true, isSymbolicLink: () => false };
  const pending: { resolve: (value: typeof info) => void; reject: (error: unknown) => void }[] = [];
  let active = 0, settled = false;
  context.mock.method(fs, 'lstat', async () => {
    active++; try { return await new Promise<typeof info>((resolve, reject) => pending.push({ resolve, reject })); }
    finally { active--; }
  });
  const earlierPathError = Object.assign(new Error('earlier path denied'), { code: 'EACCES' });
  const laterPathError = new Error('later path failed first');
  const check = assertSafeAncestors(target).then(() => { settled = true; return undefined; }, error => { settled = true; return error; });
  assert.equal(pending.length, 4);
  pending[2].reject(laterPathError); pending[0].resolve(info);
  await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(settled, false); assert.equal(active, 2);
  pending[1].reject(earlierPathError);
  await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(settled, false); assert.equal(active, 1);
  pending[3].resolve(info); assert.equal(await check, earlierPathError);
  assert.equal(active, 0); assert.equal(pending.length, 4); // Failure never starts the next batch.
});
test('rejects destination junction/symlink ancestors', async () => {
  const trial = await extract(fixture()); await trial.result;
  const real = path.join(trial.folder, 'real'), link = path.join(trial.folder, 'link'); await fs.mkdir(real);
  await fs.symlink(real, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(extractReleaseArchive(trial.archive, trial.release, { destination: path.join(link, 'candidate') }), code('UNSAFE_DESTINATION'));
  assert.equal(existsSync(path.join(real, 'candidate')), false);
});
test('fetches manifest through TLS with pinned release verification', async () => {
  current = fixture(); const result = await fetchReleaseEnvelope(origin + '/manifest', verification(), network());
  assert.equal(result.release.releaseId, current.data.releaseId);
  await assert.rejects(fetchReleaseEnvelope(origin + '/huge', verification({ limits: { maxPayloadBytes: 1000 } }), network()), code('DOWNLOAD_CONTENT_LENGTH_MISMATCH'));
});
test('streams download through trusted cross-origin redirect without credentials', async () => {
  requestHeaders = []; current = fixture({ files: { ...baseFiles, 'repo/big.bin': randomBytes(2 * 1024 ** 2) }, url: origin + '/redirect' });
  const folder = await location('download-'), release = verifyReleaseEnvelope(current.envelope, verification()); let progress = 0;
  const destination = path.join(folder, 'runtime'); let verified = 0, downloaded = 0;
  await downloadAndExtractRelease(release, { ...network(), archivePath: path.join(folder, 'archive.gz'), destination,
    onProgress: bytes => { progress++; downloaded = bytes; assert.equal(verified, 0); },
    onArchiveVerified: () => { verified++; assert.equal(downloaded, release.archive.size); assert.equal(existsSync(destination), false); } });
  assert.equal(verified, 1); assert.equal(existsSync(destination), true);
  assert.ok(progress > 1); assert.ok(requestHeaders.length >= 2);
  for (const headers of requestHeaders) { assert.equal(headers.authorization, undefined); assert.equal(headers.cookie, undefined); }
});
test('rejects untrusted/downgrade redirects and redirect loops', async () => {
  for (const route of ['/outside', '/downgrade', '/loop']) {
    current = fixture({ url: origin + route }); const release = verifyReleaseEnvelope(current.envelope, verification());
    const folder = await location('bad-network-'), target = path.join(folder, 'archive.gz');
    await assert.rejects(downloadReleaseArchive(release, target, network())); await assert.rejects(fs.stat(target), { code: 'ENOENT' });
  }
});
test('rejects wrong length, truncation and same-size corruption', async () => {
  for (const route of ['/wrong-length', '/truncated', '/corrupt']) {
    current = fixture({ url: origin + route }); const release = verifyReleaseEnvelope(current.envelope, verification());
    const folder = await location('integrity-'); await assert.rejects(downloadReleaseArchive(release, path.join(folder, 'archive.gz'), network()));
  }
});
test('does not enter extraction when the downloaded archive fails validation', async () => {
  current = fixture({ url: origin + '/corrupt' });
  const release = verifyReleaseEnvelope(current.envelope, verification()), folder = await location('invalid-download-stage-');
  const archivePath = path.join(folder, 'archive.gz'), destination = path.join(folder, 'runtime'); let verified = false;
  await assert.rejects(downloadAndExtractRelease(release, { ...network(), archivePath, destination,
    onArchiveVerified: () => { verified = true; } }), code('DOWNLOAD_HASH_MISMATCH'));
  assert.equal(verified, false); assert.equal(existsSync(destination), false); assert.equal(existsSync(archivePath), false);
});
test('cancels downloads, enforces timeout and never overwrites existing files', async () => {
  current = fixture({ url: origin + '/slow' }); const release = verifyReleaseEnvelope(current.envelope, verification()); const folder = await location('cancel-');
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(downloadReleaseArchive(release, path.join(folder, 'cancel.gz'), network({ signal: aborted.signal })));
  await assert.rejects(downloadReleaseArchive(release, path.join(folder, 'timeout.gz'), network({ timeoutMs: 20 })));
  const file = path.join(folder, 'existing'); await fs.writeFile(file, 'preserve');
  await assert.rejects(downloadReleaseArchive(release, file, network()), { code: 'EEXIST' }); assert.equal(await fs.readFile(file, 'utf8'), 'preserve');
});
const actualSigner = process.env.HERMES_RELEASE_SIGNER || 'C:/AI/dopi-hermes-portable/distribution/release/sign-release.cjs';
test('accepts a manifest from the actual portable release signing tool', { skip: !existsSync(actualSigner) }, async () => {
  const value = fixture(), folder = await location('publisher-'), root = path.join(folder, 'runtime');
  for (const [name, bytes] of Object.entries(baseFiles)) { const file = path.join(root, name); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, bytes); }
  const archive = path.join(folder, 'runtime.tar.gz'), privateKey = path.join(folder, 'signing.pem');
  await fs.writeFile(archive, value.archive); await fs.writeFile(privateKey, pair.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const { default: { buildEnvelope } } = await import(pathToFileURL(actualSigner).href);
  await fs.writeFile(path.join(root, 'manifest.json'), JSON.stringify({ schema: 1, target: 'win32-x64', ref: value.data.hermes.sha,
    runtime: { storePython: value.data.runtime.python, pythonBootstrap: value.data.runtime.bootstrap,
      repoDir: value.data.runtime.repo, sitePackages: value.data.runtime.sitePackages, commands: { hermes: value.data.runtime.worker } } }));
  const result = await buildEnvelope({ root, archive, privateKey, url: value.data.archive.url, releaseId: value.data.releaseId, sequence: 1,
    version: value.data.hermes.version, sha: value.data.hermes.sha, minimumAppVersion: '0.19.11', runtime: value.data.runtime });
  const verified = verifyReleaseEnvelope(result.envelope, verification()); assert.equal(verified.releaseId, value.data.releaseId);
});

async function storeFixture(overrides: Partial<StoreOptions> = {}) {
  current = fixture();
  const directory = await location('runtime-store-');
  const options: StoreOptions = { directory, policy: verification(), network: network(),
    bootstrapUrl: origin + '/manifest', bootstrapReleaseId: current.data.releaseId, updateUrl: origin + '/manifest',
    preflight: async () => {}, activate: async () => {}, rollback: async () => {}, ...overrides };
  return { store: new PortableRuntimeStore(options), options, directory };
}
function nextRelease() {
  const next = fixture(); next.data.sequence = 2; next.data.releaseId = 'hermes-0.22.5-win-x64.2';
  next.envelope = signed(next.data); current = next; return next;
}
test('first install, update check and pinned repair identify an unavailable manifest without changing sources', async () => {
  for (const operation of ['ensure', 'checkUpdate', 'repair'] as const) {
    const config = portableDownloadConfiguration('cnb'), requests: string[] = [];
    const { store } = await storeFixture({ ...config, network: { ...config.network, fetch: async (url, init) => {
      assert.equal(init.credentials, 'omit'); requests.push(url);
      if (requests.length === 1) return Response.redirect('https://asset.cnb.cool/file?ticket=never-log');
      return new Response('Not Found', { status: 404 });
    } } });
    await assert.rejects(store[operation](), error => {
      assert.match(explainPortableRuntimeError(error), /CNB.*安装清单.*404.*GitHub/);
      return code('DOWNLOAD_HTTP_ERROR')(error);
    });
    assert.equal(requests.length, 2);
    assert.equal(requests[0], operation === 'repair' ? config.bootstrapUrl : config.updateUrl);
    const status = store.snapshot();
    assert.equal(status.failedPhase, 'checking');
    assert.deepEqual(status.sourceFailure, { source: 'cnb', httpStatus: 404, resource: 'manifest' });
    assert.doesNotMatch(status.details!, /never-log/);
    assert.equal(new URL(JSON.parse(status.details!).error.responseOrigin).origin, 'https://asset.cnb.cool');
    assert.equal(store.current(), undefined);
  }
});

test('missing GitHub archive reports the package and cleans up without fetching a different source', async () => {
  const config = portableDownloadConfiguration('github');
  const value = fixture({ url: 'https://github.com/silencerls018/hermes-portable/releases/download/hermes-0.22.5-win-x64.1/Hermes-0.22.5-win-x64.1.tar.gz' });
  const { store, directory } = await storeFixture({ ...config, policy: verification({ allowedOrigins: config.network.allowedOrigins }),
    network: { ...config.network, fetch: async url => {
      if (url === config.updateUrl) return new Response(JSON.stringify(value.envelope));
      assert.equal(url, value.data.archive.url);
      return new Response(null, { status: 410 });
    } } });
  await assert.rejects(store.ensure(), error => {
    assert.match(explainPortableRuntimeError(error), /GitHub.*运行包.*410.*CNB/);
    return code('DOWNLOAD_HTTP_ERROR')(error);
  });
  assert.equal(store.snapshot().failedPhase, 'downloading');
  assert.deepEqual(store.snapshot().sourceFailure, { source: 'github', resource: 'archive', httpStatus: 410 });
  assert.deepEqual(await fs.readdir(path.join(directory, 'downloads')), []);
});

test('the bundled installer is opt-in, stays offline, and never replaces a verified installed release', async () => {
  const offline = await location('bundle-');
  let starts = 0;
  const { store, options } = await storeFixture({ network: network({ fetch: async () => { throw Error('unexpected download'); } }),
    activate: async () => { starts++; } });
  const value = fixture();
  await fs.writeFile(path.join(offline, 'release.json'), JSON.stringify(value.envelope));
  await fs.writeFile(path.join(offline, 'runtime.tar.gz'), value.archive);
  await assert.rejects(store.ensureInstalled(), code('RUNTIME_DOWNLOAD_REQUIRED'));
  const [first, again] = await Promise.all([store.ensure(offline), store.ensure(offline)]);
  assert.equal(first.slot, again.slot);
  assert.equal(starts, 1);
  assert.deepEqual(await fs.readFile(path.join(offline, 'runtime.tar.gz')), value.archive);
  await fs.writeFile(path.join(offline, 'release.json'), '{}');
  assert.equal((await new PortableRuntimeStore(options).ensure(offline)).slot, first.slot);
});
test('a saved legacy source cannot downgrade or invalidate the independent offline bundle', async () => {
  const offline = await location('bundle-policy-'), value = fixture();
  const { store } = await storeFixture({
    bootstrapReleaseId: 'hermes-old',
    bundlePolicy: { fixedReleaseId: value.data.releaseId, minimumSequence: 5 },
    network: network({ fetch: async () => { throw Error('unexpected download'); } }),
  });
  const manifest = path.join(offline, 'release.json');
  await fs.writeFile(manifest, JSON.stringify(value.envelope));
  await fs.writeFile(path.join(offline, 'runtime.tar.gz'), value.archive);
  await assert.rejects(store.ensure(offline), code('RELEASE_ROLLBACK_REJECTED'));
  await fs.writeFile(manifest, JSON.stringify(signed({ ...value.data, sequence: 5 })));
  assert.equal((await store.ensure(offline)).release.releaseId, value.data.releaseId);
});
test('bundled first use rejects an unsigned manifest, a different release or a damaged archive before activation', async () => {
  const offline = await location('broken-bundle-');
  let starts = 0;
  const { store, directory } = await storeFixture({ activate: async () => { starts++; } });
  const value = fixture();
  const manifest = path.join(offline, 'release.json');
  await fs.writeFile(manifest, JSON.stringify(value.data));
  await assert.rejects(store.ensure(offline), code('INVALID_RELEASE_ENVELOPE'));
  await fs.writeFile(manifest, JSON.stringify(signed({ ...value.data, releaseId: 'hermes-unexpected' })));
  await assert.rejects(store.ensure(offline), code('RELEASE_ID_MISMATCH'));
  await fs.writeFile(manifest, JSON.stringify(value.envelope));
  const damaged = Buffer.from(value.archive);
  damaged[4] ^= 1;
  await fs.writeFile(path.join(offline, 'runtime.tar.gz'), damaged);
  await assert.rejects(store.ensure(offline), code('ARCHIVE_HASH_MISMATCH'));
  assert.equal(starts, 0);
  assert.equal(store.current(), undefined);
  await assert.rejects(fs.stat(path.join(directory, 'active.json')), { code: 'ENOENT' });
});
test('first install is shared by concurrent consumers and loads from signed local metadata', async () => {
  let probes = 0, starts = 0;
  const value = await storeFixture({ preflight: async () => { probes++; }, activate: async () => { starts++; } });
  const [a, b] = await Promise.all([value.store.ensure(), value.store.ensure()]);
  assert.equal(a, b); assert.equal(probes, 1); assert.equal(starts, 1);
  assert.equal(value.store.snapshot().phase, 'ready');
  const fresh = new PortableRuntimeStore(value.options); assert.equal((await fresh.ensure()).slot, a.slot);
  assert.equal(probes, 1); assert.equal(starts, 1);
});
test('reports extraction as verifying and preserves the full extraction failure without activating', async () => {
  const phases: string[] = []; let preflight = false, activated = false;
  const value = await storeFixture({ onProgress: progress => phases.push(progress.phase),
    preflight: async () => { preflight = true; }, activate: async () => { activated = true; } });
  // The signed archive is intact, but a contained file differs from its signed inventory.
  current = fixture({ entries: Object.entries(baseFiles).map(([name, bytes]) => ({ path: name,
    bytes: name === 'repo/hermes_cli/main.py' ? Buffer.from('fail!') : bytes })) });
  await assert.rejects(value.store.ensure(), code('PAYLOAD_FILE_SIZE_MISMATCH'));
  const status = value.store.snapshot();
  assert.equal(phases[phases.length - 2], 'verifying'); assert.equal(status.phase, 'error');
  assert.equal(status.failedPhase, 'verifying'); assert.equal(status.releaseId, current.data.releaseId);
  assert.match(status.details!, /PAYLOAD_FILE_SIZE_MISMATCH/); assert.match(status.details!, /main.py/); assert.match(status.details!, /stack/);
  assert.equal(preflight, false); assert.equal(activated, false); assert.equal(phases.includes('ready'), false);
  assert.equal(value.store.current(), undefined); assert.equal(existsSync(path.join(value.directory, 'active.json')), false);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'versions')), []);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'downloads')), []);
});

test('passive store inspection does not create directories or request a release when absent', async () => {
  const value = await storeFixture(); const directory = path.join(value.directory, 'not-created');
  const store = new PortableRuntimeStore({ ...value.options, directory }); const requests = requestHeaders.length;
  await assert.rejects(store.ensureInstalled(), code('RUNTIME_DOWNLOAD_REQUIRED'));
  await assert.rejects(store.ensureInstalled(), code('RUNTIME_DOWNLOAD_REQUIRED'));
  assert.equal(requestHeaders.length, requests); assert.equal(existsSync(directory), false);
  assert.deepEqual(store.snapshot(), { phase: 'missing' });
});

test('an explicit download arriving during local inspection is not swallowed by its missing result', async () => {
  const value = await storeFixture(); const requests = requestHeaders.length;
  const passive = assert.rejects(value.store.ensureInstalled(), code('RUNTIME_DOWNLOAD_REQUIRED'));
  const manual = value.store.ensure(); await passive;
  assert.equal((await manual).release.sequence, 1); assert.equal(requestHeaders.length - requests, 2);
});

test('passive load verifies installed files without network and reports complete corruption context', async () => {
  const value = await storeFixture(); const installed = await value.store.ensure(); const requests = requestHeaders.length;
  const fresh = new PortableRuntimeStore(value.options);
  assert.equal((await fresh.ensureInstalled()).slot, installed.slot); assert.equal(requestHeaders.length, requests);
  const corruptFile = path.join(installed.root, installed.release.runtime.bootstrap);
  const damagedBytes = await fs.readFile(corruptFile); damagedBytes[0] ^= 1; await fs.writeFile(corruptFile, damagedBytes);
  const damaged = new PortableRuntimeStore(value.options);
  const passive = assert.rejects(damaged.ensureInstalled(), code('PAYLOAD_FILE_HASH_MISMATCH'));
  const manual = assert.rejects(damaged.ensure(), code('PAYLOAD_FILE_HASH_MISMATCH'));
  await Promise.all([passive, manual]);
  assert.equal(requestHeaders.length, requests);
  const status = damaged.snapshot(); assert.equal(status.phase, 'error'); assert.equal(status.failedPhase, 'verifying');
  assert.equal(status.releaseId, installed.release.releaseId); assert.ok(Date.parse(status.occurredAt!));
  assert.match(status.details!, /PAYLOAD_FILE_HASH_MISMATCH/); assert.match(status.details!, /python.py/);
  assert.match(status.details!, /stack/);
});
test('candidate preflight failure preserves the working runtime and selection', async () => {
  const value = await storeFixture({ preflight: async runtime => { if (runtime.release.sequence === 2) throw Error('candidate cannot import'); } });
  const original = await value.store.ensure(), pointer = await fs.readFile(path.join(value.directory, 'active.json'), 'utf8');
  nextRelease();
  await assert.rejects(value.store.update(), /candidate cannot import/);
  assert.equal(await fs.readFile(path.join(value.directory, 'active.json'), 'utf8'), pointer);
  assert.equal(value.store.current()?.slot, original.slot);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'versions')), [original.slot]);
});
test('activation failure restores the prior selection and invokes runtime rollback', async () => {
  let restored: string | undefined;
  const value = await storeFixture({ activate: async runtime => { if (runtime.release.sequence === 2) throw Error('candidate cannot start'); },
    rollback: async runtime => { restored = runtime?.slot; } });
  const original = await value.store.ensure(); nextRelease();
  await assert.rejects(value.store.update(), /candidate cannot start/);
  assert.equal(restored, original.slot); assert.equal((await value.store.load())?.slot, original.slot);
  await verifyRuntimeInventory(original.root, original.release);
});
test('restart rejects changed code and repair restores the admitted version without changing user data', async () => {
  const value = await storeFixture(); await value.store.ensure(); nextRelease();
  const latest = await value.store.update();
  const userData = path.join(value.directory, 'separate-user-state.json'); await fs.writeFile(userData, 'preserved account fixture');
  await fs.writeFile(path.join(latest.root, latest.release.runtime.bootstrap), 'modified code');
  const fresh = new PortableRuntimeStore(value.options);
  await assert.rejects(fresh.ensure());
  const repaired = await fresh.repair();
  assert.equal(repaired.release.sequence, 2); assert.notEqual(repaired.slot, latest.slot);
  assert.equal(await fs.readFile(userData, 'utf8'), 'preserved account fixture');
  await verifyRuntimeInventory(repaired.root, repaired.release);
});
test('a candidate that writes into its program files is rejected before activation', async () => {
  let started = false;
  const value = await storeFixture({ preflight: async runtime => { await fs.writeFile(path.join(runtime.root, 'unexpected-state.py'), 'x'); },
    activate: async () => { started = true; } });
  await assert.rejects(value.store.ensure(), code('UNKNOWN_PAYLOAD_MEMBER'));
  assert.equal(started, false);
  assert.equal(existsSync(path.join(value.directory, 'active.json')), false);
});
test('failed process rollback still cleans its candidate and preserves both errors', async () => {
  const value = await storeFixture({ activate: async runtime => { if (runtime.release.sequence === 2) throw Error('failed new process'); },
    rollback: async () => { throw Error('failed old process'); } });
  const original = await value.store.ensure(); nextRelease();
  await assert.rejects(value.store.update(), (error: unknown) => error instanceof AggregateError
    && error.errors.some(value => value.message === 'failed new process') && error.errors.some(value => value.message === 'failed old process'));
  assert.equal((await value.store.load())?.slot, original.slot);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'versions')), [original.slot]);
});
test('proxy-aware fetch transport admits redirects manually and sends no credentials', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  current = fixture({ url: origin + '/redirect' });
  const fetch: NonNullable<DownloadPolicy['fetch']> = async (url, init) => {
    calls.push({ url, init });
    return url.endsWith('/redirect') ? new Response(null, { status: 302, headers: { location: otherOrigin + '/archive' } })
      : new Response(new Uint8Array(current.archive), { status: 200, headers: { 'content-length': String(current.archive.length) } });
  };
  const folder = await location('proxy-fetch-');
  await downloadReleaseArchive(verifyReleaseEnvelope(current.envelope, verification()), path.join(folder, 'archive.gz'), network({ fetch }));
  assert.equal(calls.length, 2);
  for (const { init } of calls) {
    assert.equal(init.redirect, 'manual'); assert.equal(init.credentials, 'omit'); assert.equal(init.cache, 'no-store');
    assert.equal(new Headers(init.headers).get('authorization'), null); assert.equal(new Headers(init.headers).get('cookie'), null);
  }
  assert.equal(digest(await fs.readFile(path.join(folder, 'archive.gz'))), current.data.archive.sha256);
});
test('proxy-aware fetch rejects an untrusted redirect before making its next request', async () => {
  let calls = 0;
  const fetch: NonNullable<DownloadPolicy['fetch']> = async () => { calls++; return new Response(null, { status: 302, headers: { location: 'https://untrusted.invalid/archive' } }); };
  current = fixture(); const folder = await location('proxy-block-');
  await assert.rejects(downloadReleaseArchive(verifyReleaseEnvelope(current.envelope, verification()), path.join(folder, 'archive.gz'), network({ fetch })));
  assert.equal(calls, 1);
});
test('proxy-aware fetch enforces idle timeout while waiting for headers', async () => {
  const fetch: NonNullable<DownloadPolicy['fetch']> = async (_url, init) => new Promise((_resolve, reject) => {
    init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
  });
  current = fixture(); const folder = await location('proxy-timeout-');
  await assert.rejects(downloadReleaseArchive(verifyReleaseEnvelope(current.envelope, verification()), path.join(folder, 'archive.gz'), network({ fetch, idleTimeoutMs: 20 })), code('DOWNLOAD_IDLE_TIMEOUT'));
});
test('interrupted download resumes only the requested range and validates the full signed digest', async () => {
  current = fixture(); const half = Math.floor(current.archive.length / 2), ranges: (string | null)[] = [];
  const fetch: NonNullable<DownloadPolicy['fetch']> = async (_url, init) => {
    const range = new Headers(init.headers).get('range'); ranges.push(range);
    if (!range) return new Response(new Uint8Array(current.archive.subarray(0, half)));
    assert.equal(range, `bytes=${half}-`);
    return new Response(new Uint8Array(current.archive.subarray(half)), { status: 206, headers: { 'content-range': `bytes ${half}-${current.archive.length - 1}/${current.archive.length}` } });
  };
  const folder = await location('resume-'), file = path.join(folder, 'archive.gz');
  await downloadReleaseArchive(verifyReleaseEnvelope(current.envelope, verification()), file, network({ fetch }));
  assert.deepEqual(ranges, [null, `bytes=${half}-`]);
  assert.equal(digest(await fs.readFile(file)), current.data.archive.sha256);
});
test('range-ignoring server restarts cleanly instead of appending a second archive', async () => {
  current = fixture(); let calls = 0;
  const fetch: NonNullable<DownloadPolicy['fetch']> = async () => new Response(new Uint8Array(++calls === 1 ? current.archive.subarray(0, 100) : current.archive));
  const folder = await location('restart-range-'), file = path.join(folder, 'archive.gz');
  await downloadReleaseArchive(verifyReleaseEnvelope(current.envelope, verification()), file, network({ fetch }));
  assert.equal(calls, 2); assert.equal((await fs.stat(file)).size, current.archive.length);
});
test('invalid range and corrupt resumed content are never admitted', async () => {
  for (const badRange of [true, false]) {
    current = fixture(); const half = Math.floor(current.archive.length / 2); let calls = 0;
    const fetch: NonNullable<DownloadPolicy['fetch']> = async () => {
      if (++calls === 1) return new Response(new Uint8Array(current.archive.subarray(0, half)));
      const tail = Buffer.from(current.archive.subarray(half)); if (!badRange) tail[0] ^= 1;
      return new Response(new Uint8Array(tail), { status: 206, headers: { 'content-range': `bytes ${badRange ? 0 : half}-${current.archive.length - 1}/${current.archive.length}` } });
    };
    const folder = await location('bad-range-'), file = path.join(folder, 'archive.gz');
    await assert.rejects(downloadReleaseArchive(verifyReleaseEnvelope(current.envelope, verification()), file, network({ fetch })), code(badRange ? 'DOWNLOAD_RANGE_MISMATCH' : 'DOWNLOAD_HASH_MISMATCH'));
    assert.equal(calls, 2); assert.equal(existsSync(file), false);
  }
});
test('failed official pause never selects the candidate and asks the host to restore its previous process', async () => {
  let restored: string | undefined;
  const value = await storeFixture({ beforeActivate: async (_candidate, previous) => { if (previous) throw Error('pause did not acknowledge'); },
    rollback: async previous => { restored = previous?.slot; } });
  const old = await value.store.ensure(); nextRelease();
  await assert.rejects(value.store.update(), /pause did not acknowledge/);
  assert.equal(restored, old.slot); assert.equal((await value.store.load())?.slot, old.slot);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'versions')), [old.slot]);
});

test('logout during candidate checks prevents late activation and removes only the candidate', async () => {
  const controller = new AbortController(); let activated = false;
  const value = await storeFixture({ network: network({ signal: controller.signal }),
    preflight: async () => { controller.abort(Error('account signed out')); },
    activate: async () => { activated = true; } });
  await assert.rejects(value.store.ensure(), /account signed out/);
  assert.equal(activated, false);
  assert.equal(existsSync(path.join(value.directory, 'active.json')), false);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'versions')), []);
});

test('cancellation during handoff restores the prior selection without starting the candidate', async () => {
  const controller = new AbortController(); let restored: string | undefined, starts = 0;
  const value = await storeFixture({ network: network({ signal: controller.signal }),
    beforeActivate: async (_candidate, old) => { if (old) controller.abort(Error('application closing')); },
    activate: async () => { starts++; }, rollback: async old => { restored = old?.slot; } });
  const old = await value.store.ensure(); nextRelease();
  await assert.rejects(value.store.update(), /application closing/);
  assert.equal(starts, 1); assert.equal(restored, old.slot);
  // The cancelled session must reject further inventory work; inspect recovery
  // through the next session's signal instead of reviving the cancelled one.
  const fresh = new PortableRuntimeStore({ ...value.options, network: network() });
  assert.equal((await fresh.load())?.slot, old.slot);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'versions')), [old.slot]);
});

async function hosted(overrides: Partial<PortableRuntimeHost> = {}) {
  const fixture = await storeFixture();
  const calls: string[] = []; let account = true, invitation = false;
  const host: PortableRuntimeHost = {
    assertAccount: () => { if (!account) throw Error('account required'); },
    assertUpdateAccess: () => { if (!invitation) throw Error('invitation required'); },
    hasRunning: () => false,
    select: runtime => { calls.push(`select:${runtime?.release.sequence || 'none'}`); },
    preflight: async () => { calls.push('preflight'); },
    prepareUpdate: async () => { calls.push('prepare'); }, pauseUpdate: async () => { calls.push('pause'); },
    suspend: async () => { calls.push('suspend'); }, cancelPreparation: () => { calls.push('cancel'); },
    resumeStartup: () => { calls.push('resume'); }, restartForValidation: async () => { calls.push('restart'); }, progress: () => {}, ...overrides,
  };
  const coordinator = new PortableRuntimeCoordinator(fixture.options, host);
  return { ...fixture, coordinator, calls, account: (value: boolean) => { account = value; }, invitation: (value: boolean) => { invitation = value; } };
}

test('source changes keep installed runtime selected and only affect the next repair/check network operation', async () => {
  const value = await hosted(); const installed = await value.coordinator.ensure();
  const requests = requestHeaders.length, calls = value.calls.length;
  let mapped = 0;
  const changed = { bootstrapReleaseId: current.data.releaseId, bootstrapUrl: origin + '/manifest', updateUrl: origin + '/manifest', network: {
    allowedOrigins: new Set([origin, otherOrigin]), resolveArchiveUrl: () => { mapped++; return otherOrigin + '/archive'; },
  } };
  value.coordinator.configureDownloads(changed);
  assert.equal(value.coordinator.current(), installed); assert.equal(requestHeaders.length, requests); assert.equal(value.calls.length, calls);
  assert.equal(await value.coordinator.ensureInstalled(), installed); assert.equal(requestHeaders.length, requests);
  value.invitation(true);
  const check = value.coordinator.checkUpdate();
  assert.throws(() => value.coordinator.configureDownloads(changed), /RUNTIME_OPERATION_IN_PROGRESS/);
  await check;
  await value.coordinator.repair(); assert.equal(mapped, 1);
  assert.equal(value.calls.includes('restart'), true); // Repair retains its existing activation semantics.
  value.coordinator.close();
});

test('source cannot change during download/preflight or cancelled transaction cleanup', async () => {
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
  const value = await hosted({ preflight: async () => { entered(); await waiting; } });
  const running = value.coordinator.ensure(); await started;
  const changed = { bootstrapReleaseId: current.data.releaseId, bootstrapUrl: origin + '/manifest', updateUrl: origin + '/manifest', network: { allowedOrigins: new Set([origin]) } };
  assert.throws(() => value.coordinator.configureDownloads(changed), /RUNTIME_OPERATION_IN_PROGRESS/);
  value.coordinator.cancel();
  assert.throws(() => value.coordinator.configureDownloads(changed), /RUNTIME_OPERATION_IN_PROGRESS/);
  const cancelled = assert.rejects(running, /RUNTIME_OPERATION_CANCELLED/); release(); await cancelled;
  value.coordinator.configureDownloads(changed); value.coordinator.close();
});

test('background, login and renderer local ensures are network-free and missing is not an error state', async () => {
  const phases: string[] = []; const value = await hosted({ progress: progress => phases.push(progress.phase) });
  const requests = requestHeaders.length;
  const results = await Promise.allSettled([value.coordinator.ensureInstalled(), value.coordinator.ensureInstalled(), value.coordinator.ensureInstalled()]);
  for (const result of results) { assert.equal(result.status, 'rejected'); if (result.status === 'rejected') assert.ok(code('RUNTIME_DOWNLOAD_REQUIRED')(result.reason)); }
  assert.equal(requestHeaders.length, requests); assert.deepEqual(value.coordinator.snapshot(), { phase: 'missing' });
  assert.equal(phases.includes('error'), false); assert.deepEqual(value.calls, []);
});

test('passive consumers share an explicitly started download and never start a second operation', async () => {
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
  const value = await hosted({ preflight: async () => { entered(); await waiting; } }); const requests = requestHeaders.length;
  const manual = value.coordinator.ensure(); await started;
  const passive = [value.coordinator.ensureInstalled(), value.coordinator.ensureInstalled()];
  release(); const results = await Promise.all([manual, ...passive]);
  assert.ok(results.every(runtime => runtime === results[0])); assert.equal(requestHeaders.length - requests, 2);
  value.coordinator.cancel(); // A new login loads and checks the installed selection locally.
  const installed = await value.coordinator.ensureInstalled(); assert.equal(installed.slot, results[0].slot);
  assert.equal(requestHeaders.length - requests, 2); value.coordinator.close();
});

test('logout cancellation never turns the next background login check into a redownload', async () => {
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
  const value = await hosted({ preflight: async () => { entered(); await waiting; } });
  const manual = value.coordinator.ensure(), rejected = assert.rejects(manual, /RUNTIME_OPERATION_CANCELLED/);
  await started; value.account(false); value.coordinator.cancel(); release(); await rejected;
  const requests = requestHeaders.length; value.account(true);
  await assert.rejects(value.coordinator.ensureInstalled(), code('RUNTIME_DOWNLOAD_REQUIRED'));
  await assert.rejects(value.coordinator.ensureInstalled(), code('RUNTIME_DOWNLOAD_REQUIRED'));
  assert.equal(requestHeaders.length, requests); assert.deepEqual(value.coordinator.snapshot(), { phase: 'missing' });
  value.coordinator.close();
});

test('a failed explicit download is shared with passive consumers without automatic retries', async () => {
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
  const value = await hosted({ preflight: async () => { entered(); await waiting; throw Error('candidate import failed'); } });
  const manual = value.coordinator.ensure(), rejected = assert.rejects(manual, /candidate import failed/);
  await started; const passive = assert.rejects(value.coordinator.ensureInstalled(), /candidate import failed/);
  const requests = requestHeaders.length; release(); await Promise.all([rejected, passive]);
  await assert.rejects(value.coordinator.ensureInstalled(), code('RUNTIME_DOWNLOAD_REQUIRED'));
  assert.equal(requestHeaders.length, requests); value.coordinator.close();
});

test('diagnostics preserve stacks, causes, aggregate failures, system fields and unknown objects', () => {
  const connection = Object.assign(new Error('connect failed'), { code: 'ECONNRESET', errno: -4077, syscall: 'connect', address: 'downloads.example.test', port: 443, path: '/releases/Hermes.tar.gz' });
  const download = new Error('download failed with HTTP 502', { cause: connection });
  const rollback = new Error('rollback failed'); const combined = new AggregateError([download, rollback], 'RUNTIME_RECOVERY_INCOMPLETE');
  Object.assign(connection, { loop: combined });
  const detail = formatPortableRuntimeError(combined, { phase: 'downloading', releaseId: 'hermes-fixture.1', occurredAt: '2026-11-02T00:00:00.000Z' });
  for (const expected of ['HTTP 502', 'download failed', 'rollback failed', 'ECONNRESET', '-4077', 'connect', 'downloads.example.test', '443', '/releases/Hermes.tar.gz', 'stack', 'cause', 'errors', 'Circular or repeated reference', 'hermes-fixture.1']) assert.ok(detail.includes(expected), expected);
  const unknown = formatPortableRuntimeError({ reason: 'unknown download failure', status: 503, nested: { filename: 'tools/python/python.exe' } });
  assert.match(unknown, /unknown download failure/); assert.match(unknown, /503/); assert.match(unknown, /tools\/python\/python.exe/);
});

test('diagnostics redact authentication material while preserving HTTP and file evidence', () => {
  const failure = Object.assign(new Error('HTTP 401 https://user-value:pass-value@downloads.example.test/releases/payload.tar.gz?token=query-token&version=42\nAuthorization: Basic basic-value\nOPENAI_API_KEY=inline-value'), {
    headers: { Authorization: 'Bearer header-value', 'Content-Type': 'application/json', 'X-Api-Key': 'api-value' },
    env: { OPENAI_API_KEY: 'env-value', PATH: 'C:/Hermes/tools' }, password: 'password-value',
    privateKey: '-----BEGIN PRIVATE KEY-----\nprivate-value\n-----END PRIVATE KEY-----',
    cause: new Error('nested Bearer cause-value'),
  });
  const detail = formatPortableRuntimeError(failure);
  for (const secret of ['user-value', 'pass-value', 'query-token', 'basic-value', 'inline-value', 'header-value', 'api-value', 'env-value', 'password-value', 'private-value', 'cause-value']) assert.ok(!detail.includes(secret), secret);
  for (const evidence of ['HTTP 401', 'downloads.example.test', '/releases/payload.tar.gz', 'version=42', 'application/json', 'C:/Hermes/tools', '[REDACTED]']) assert.ok(detail.includes(evidence), evidence);
  assert.equal(sanitizePortableRuntimeDiagnosticText('Traceback: bare-secret at file.py', ['bare-secret']), 'Traceback: [REDACTED] at file.py');
});

test('host admits preparation and same-version repair with account only; upgrade uses invitation and official handoff', async () => {
  const value = await hosted();
  const first = await value.coordinator.ensure();
  assert.equal(value.calls.includes('restart'), false); // The waiting consumer starts it after ensure.
  await assert.rejects(value.coordinator.checkUpdate(), /invitation required/);
  await assert.rejects(value.coordinator.update(), /invitation required/);
  const repair = await value.coordinator.repair(); assert.notEqual(repair.slot, first.slot);
  value.invitation(true); nextRelease(); value.calls.length = 0;
  await value.coordinator.update();
  assert.deepEqual(value.calls, ['preflight', 'prepare', 'pause', 'suspend', 'select:2', 'restart', 'resume']);
});

test('first stable check is account-only only while the signed store is really missing', async () => {
  const value = await hosted();
  await value.coordinator.checkUpdate(true);
  await value.coordinator.ensure();
  await assert.rejects(value.coordinator.checkUpdate(true), /invitation required/);
  value.coordinator.cancel();
  await assert.rejects(value.coordinator.checkUpdate(true), /invitation required/);
  value.coordinator.close();
});

test('failed new stable activation restores the captured official runtime while retaining the old signed pointer', async () => {
  let selected: string | undefined, failed = false;
  const starts: (string | undefined)[] = [];
  const value = await hosted({
    select: runtime => { selected = runtime && `stable:${runtime.release.sequence}`; },
    captureRollbackSelection: previous => {
      const actual = selected ?? (previous && `stable:${previous.release.sequence}`);
      return { hasRuntime: Boolean(actual), restore: () => { selected = actual; } };
    },
    restartForValidation: async () => {
      starts.push(selected);
      if (selected === 'stable:2' && !failed) { failed = true; throw Error('new stable startup failed'); }
    },
  });
  const old = await value.coordinator.ensure(); selected = 'official:0.22.6';
  value.invitation(true); nextRelease();
  await assert.rejects(value.coordinator.update(), /new stable startup failed/);
  assert.equal(selected, 'official:0.22.6');
  assert.deepEqual(starts, ['stable:2', 'official:0.22.6']);
  assert.equal(value.coordinator.current()?.slot, old.slot);
  value.coordinator.close();
});

test('healthy official selection earns native handoff even when the signed stable cache is missing', async () => {
  let selected: string | undefined = 'official:0.22.6';
  const starts: (string | undefined)[] = [];
  const value = await hosted({
    hasRunning: () => true,
    select: runtime => { selected = runtime && `stable:${runtime.release.sequence}`; },
    captureRollbackSelection: () => {
      const actual = selected;
      return { hasRuntime: Boolean(actual), restore: () => { selected = actual; } };
    },
    restartForValidation: async () => { starts.push(selected); },
  });
  value.invitation(true);
  await value.coordinator.ensure();
  assert.deepEqual(value.calls, ['preflight', 'prepare', 'pause', 'suspend', 'resume']);
  assert.deepEqual(starts, ['stable:1']);
  value.coordinator.close();
});

test('logout while preflight is pending cancels the transaction; a later login can prepare again', async () => {
  let entered!: () => void, release!: () => void, once = true;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const value = await hosted({ preflight: async () => { if (once) { once = false; entered(); await waiting; } } });
  const installing = value.coordinator.ensure(); const rejected = assert.rejects(installing, /RUNTIME_OPERATION_CANCELLED/);
  await started; value.account(false); value.coordinator.cancel(); release(); await rejected;
  assert.equal(value.calls.some(call => call.startsWith('select:')), false);
  await assert.rejects(value.coordinator.ensure(), /account required/);
  value.account(true); const ready = await value.coordinator.ensure();
  assert.equal(ready.release.sequence, 1);
  value.coordinator.close(); await assert.rejects(value.coordinator.ensure(), /RUNTIME_HOST_CLOSED/);
});

test('revoking update access during download/preflight leaves the old selected process intact', async () => {
  const value = await hosted({ preflight: async runtime => { if (runtime.release.sequence === 2) value.invitation(false); } });
  const original = await value.coordinator.ensure(); value.invitation(true); nextRelease(); value.calls.length = 0;
  await assert.rejects(value.coordinator.update(), /invitation required/);
  assert.equal(value.coordinator.current()?.slot, original.slot);
  assert.equal(value.calls.includes('pause'), false); assert.equal(value.calls.includes('restart'), false);
});

test('first dashboard waiting on installation is not drained by its own activation', { timeout: 3000 }, async () => {
  // RuntimeManager registers this dashboard promise before its readiness hook
  // finishes. Calling prepareUpdate here would wait on our own first install.
  const value = await hosted({ prepareUpdate: async () => { await first; } });
  const first: Promise<unknown> = value.coordinator.ensure();
  const ready = await first;
  assert.ok(ready);
  assert.equal(value.calls.includes('pause'), false);
  assert.equal(value.calls.includes('suspend'), false);
});

test('repair after account renewal revalidates the old selection and hands off live processes', { timeout: 3000 }, async () => {
  let running = false, restarted = 0;
  const value = await hosted({ hasRunning: () => running, restartForValidation: async () => {
    restarted++;
    // The real manager's beforeStart enters ensure again during restart.
    const selected = await value.coordinator.ensure();
    assert.equal(selected.slot, value.coordinator.current()?.slot);
  } });
  const old = await value.coordinator.ensure(); running = true;
  value.coordinator.cancel(); value.calls.length = 0;
  const repaired = await value.coordinator.repair();
  assert.notEqual(repaired.slot, old.slot);
  assert.equal(restarted, 1);
  for (const step of ['prepare', 'pause', 'suspend']) assert.ok(value.calls.includes(step));
});

test('failed fresh repair retains the signed damaged selection without reactivating that payload', async () => {
  const value = await storeFixture(); const old = await value.store.ensure();
  const pointer = await fs.readFile(path.join(value.directory, 'active.json'), 'utf8');
  await fs.writeFile(path.join(old.root, old.release.runtime.bootstrap), 'damaged payload');
  let restored: unknown = 'not called';
  const fresh = new PortableRuntimeStore({ ...value.options, activate: async () => { throw Error('new candidate cannot start'); },
    rollback: async previous => { restored = previous; } });
  await assert.rejects(fresh.repair(), /new candidate cannot start/);
  assert.equal(restored, undefined);
  assert.equal(fresh.current(), undefined);
  assert.equal(await fs.readFile(path.join(value.directory, 'active.json'), 'utf8'), pointer);
  await assert.rejects(fresh.load());
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'versions')), [old.slot]);
});

test('repair of changed code never runs its old interpreter while owned processes remain live', async () => {
  let running = false;
  const value = await hosted({ hasRunning: () => running });
  const old = await value.coordinator.ensure(); running = true;
  const pointer = await fs.readFile(path.join(value.directory, 'active.json'), 'utf8');
  await fs.writeFile(path.join(old.root, old.release.runtime.bootstrap), 'damaged payload');
  value.coordinator.cancel(); value.calls.length = 0;
  await assert.rejects(value.coordinator.repair(), /RUNTIME_REPAIR_REQUIRES_RESTART/);
  for (const step of ['prepare', 'pause', 'suspend', 'restart']) assert.equal(value.calls.includes(step), false);
  assert.equal(await fs.readFile(path.join(value.directory, 'active.json'), 'utf8'), pointer);
  running = false;
  const repaired = await value.coordinator.repair();
  assert.notEqual(repaired.slot, old.slot);
  assert.equal(repaired.release.releaseId, old.release.releaseId);
});

test('failed upgrade restart can reenter readiness and roll back through the same hook', { timeout: 3000 }, async () => {
  const started: number[] = [];
  const value = await hosted({ restartForValidation: async () => {
    const selected = await value.coordinator.ensure(); started.push(selected.release.sequence);
    if (selected.release.sequence === 2) throw Error('candidate failed health check');
  } });
  const old = await value.coordinator.ensure(); value.invitation(true); nextRelease();
  await assert.rejects(value.coordinator.update(), /candidate failed health check/);
  assert.deepEqual(started, [2, 1]);
  assert.equal(value.coordinator.current()?.slot, old.slot);
  assert.equal((await value.store.load())?.slot, old.slot);
});

test('partly failed official pause leaves draining homes alive and never forces suspend or restart', async () => {
  const value = await hosted({ pauseUpdate: async () => { throw Error('one home paused; another is still draining'); } });
  const old = await value.coordinator.ensure(); value.invitation(true); nextRelease(); value.calls.length = 0;
  await assert.rejects(value.coordinator.update(), /still draining/);
  assert.equal(value.coordinator.current()?.slot, old.slot);
  assert.ok(value.calls.includes('cancel'));
  assert.equal(value.calls.includes('suspend'), false);
  assert.equal(value.calls.includes('restart'), false);
  assert.equal((await value.store.load())?.slot, old.slot);
});

test('a rejected tar with many empty entries cannot recreate its destination after cleanup', async () => {
  const files = { ...baseFiles };
  for (let n = 0; n < 400; n++) files[`repo/empty-${n}/empty.txt`] = Buffer.alloc(0);
  const entries = [...Object.entries(files).map(([path, bytes]) => ({ path, bytes })), { path: 'repo/rejected.', bytes: Buffer.alloc(0) }];
  const trial = await extract(fixture({ files, entries }));
  await assert.rejects(trial.result, code('UNSAFE_ARCHIVE_PATH'));
  await new Promise(resolve => setTimeout(resolve, 250));
  await assert.rejects(fs.stat(trial.destination), { code: 'ENOENT' });
});

test('external readiness cannot unlock a renewed session while candidate validation is pending', { timeout: 5000 }, async () => {
  let held = false, validating!: () => void, release!: () => void, resumes = 0;
  const entered = new Promise<void>(resolve => { validating = resolve; });
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const value = await hosted({ prepareUpdate: async () => { held = true; },
    resumeStartup: () => { held = false; resumes++; },
    restartForValidation: async signal => { signal.throwIfAborted(); validating(); await waiting; signal.throwIfAborted(); } });
  const old = await value.coordinator.ensure();
  value.coordinator.cancel(); // Leaves resumeOnNextEnsure set for the next login.
  const repairing = value.coordinator.repair(); await entered;
  const resumesBefore = resumes;
  const candidate = await value.coordinator.ensure();
  assert.notEqual(candidate.slot, old.slot);
  assert.equal(held, true); assert.equal(resumes, resumesBefore);
  release(); await repairing;
  assert.equal(held, false); assert.equal(resumes, resumesBefore + 1);
});

test('failed candidate keeps external admission closed until the old version passes rollback validation', { timeout: 5000 }, async () => {
  let held = false, rollbackStarted!: () => void, releaseRollback!: () => void, restarts = 0, cancels = 0;
  const entered = new Promise<void>(resolve => { rollbackStarted = resolve; });
  const waiting = new Promise<void>(resolve => { releaseRollback = resolve; });
  const value = await hosted({ prepareUpdate: async () => { held = true; }, resumeStartup: () => { held = false; },
    cancelPreparation: () => { cancels++; held = false; }, restartForValidation: async signal => {
      signal.throwIfAborted(); restarts++;
      if (restarts === 1) throw Error('candidate startup unhealthy');
      rollbackStarted(); await waiting; signal.throwIfAborted();
    } });
  const old = await value.coordinator.ensure(); value.invitation(true); nextRelease();
  const updating = value.coordinator.update(), rejected = assert.rejects(updating, /candidate startup unhealthy/);
  await entered;
  assert.equal((await value.coordinator.ensure()).slot, old.slot);
  assert.equal(held, true); assert.equal(cancels, 0);
  releaseRollback(); await rejected;
  assert.equal(held, false); assert.equal(restarts, 2);
});

test('logout cancels internal validation without unlocking; the next login restores admitted startup', { timeout: 5000 }, async () => {
  let held = false, enteredValidation!: () => void, resumeCount = 0, restarts = 0;
  const entered = new Promise<void>(resolve => { enteredValidation = resolve; });
  const value = await hosted({ prepareUpdate: async () => { held = true; }, resumeStartup: () => { held = false; resumeCount++; },
    restartForValidation: async signal => {
      restarts++; enteredValidation();
      await new Promise<void>((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }); });
    } });
  const old = await value.coordinator.ensure(); value.invitation(true); nextRelease();
  const updating = value.coordinator.update(), rejected = assert.rejects(updating, /RUNTIME_OPERATION_CANCELLED/);
  await entered; const resumedBefore = resumeCount;
  value.account(false); value.coordinator.cancel(); await rejected;
  assert.equal(held, true); assert.equal(resumeCount, resumedBefore); assert.equal(restarts, 1);
  value.account(true); const restored = await value.coordinator.ensure();
  assert.equal(restored.slot, old.slot); assert.equal(held, false); assert.equal(resumeCount, resumedBefore + 1);
});

async function interruptedInstall(directory: string, withPayload = true) {
  const slot = randomUUID(), owned = path.join(directory, 'versions', slot), payload = path.join(owned, 'payload');
  const file = path.join(payload, 'repo/hermes_cli/main.py'), archive = path.join(directory, 'downloads', slot + '.tar.gz');
  const receipt = path.join(directory, 'transactions', slot + '.json');
  await fs.mkdir(owned, { recursive: true });
  if (withPayload) { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, 'pa'); }
  await fs.mkdir(path.dirname(archive), { recursive: true }); await fs.writeFile(archive, current.archive.subarray(0, 20));
  await fs.mkdir(path.dirname(receipt), { recursive: true });
  const data = { schema: 'dopi-hermes-install/v1', slot, releaseId: current.data.releaseId,
    archiveSize: current.archive.length, archiveSha256: digest(current.archive) };
  await fs.writeFile(receipt, JSON.stringify(data));
  return { slot, owned, payload, file, archive, receipt, data };
}

test('only explicit installation recovers matching owned remnants; passive checks and legacy leftovers are untouched', async context => {
  const value = await storeFixture(), old = await interruptedInstall(value.directory), legacy = await interruptedInstall(value.directory);
  await fs.unlink(legacy.receipt);
  const unrelated = path.join(value.directory, 'downloads', 'keep-user-file.txt'); await fs.writeFile(unrelated, 'preserve');
  const readDirectory = fs.readdir.bind(fs); let scans = 0;
  context.mock.method(fs, 'readdir', async (...args: Parameters<typeof fs.readdir>) => {
    if (String(args[0]) === path.join(value.directory, 'transactions')) scans++;
    return readDirectory(...args);
  });
  await assert.rejects(value.store.ensureInstalled(), code('RUNTIME_DOWNLOAD_REQUIRED')); await value.store.checkUpdate();
  assert.equal(scans, 0); assert.equal(existsSync(old.receipt), true);
  const installed = await value.store.ensure(); assert.ok(scans > 0);
  for (const file of [old.owned, old.archive, old.receipt]) assert.equal(existsSync(file), false, file);
  for (const file of [legacy.owned, legacy.archive, unrelated]) assert.equal(existsSync(file), true, file);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'transactions')), []);
  assert.equal((await value.store.load())?.slot, installed.slot);
});

test('recovery preserves unknown receipt schemas, names, releases, members, oversized files and all version metadata', async () => {
  for (const kind of ['schema', 'extra-field', 'wrong-name', 'wrong-slot', 'wrong-release', 'wrong-hash', 'wrong-size', 'unknown-payload', 'oversized-payload', 'oversized-archive', 'extra-root', 'metadata-file', 'metadata-directory']) {
    const value = await storeFixture(), old = await interruptedInstall(value.directory); let receipt = old.receipt;
    const data: Record<string, unknown> = { ...old.data };
    if (kind === 'schema') data.schema = 'future/v2';
    if (kind === 'extra-field') data.path = '../../outside';
    if (kind === 'wrong-slot') data.slot = randomUUID();
    if (kind === 'wrong-release') data.releaseId = 'unknown-release';
    if (kind === 'wrong-hash') data.archiveSha256 = '0'.repeat(64);
    if (kind === 'wrong-size') data.archiveSize = current.archive.length + 1;
    await fs.writeFile(old.receipt, JSON.stringify(data));
    if (kind === 'wrong-name') { receipt += '.bak'; await fs.rename(old.receipt, receipt); }
    if (kind === 'unknown-payload') await fs.writeFile(path.join(old.payload, 'user-note.txt'), 'preserve');
    if (kind === 'oversized-payload') await fs.writeFile(old.file, 'longer than signed entry');
    if (kind === 'oversized-archive') await fs.writeFile(old.archive, Buffer.alloc(current.archive.length + 1));
    if (kind === 'extra-root') await fs.writeFile(path.join(old.owned, 'user-note.txt'), 'preserve');
    if (kind === 'metadata-file') await fs.writeFile(path.join(old.owned, 'release.json'), 'invalid but protected');
    if (kind === 'metadata-directory') await fs.mkdir(path.join(old.owned, 'release.json'));
    await value.store.ensure();
    for (const file of [old.file, old.archive, receipt]) assert.equal(existsSync(file), true, kind + ': ' + file);
  }
});

test('recovery preserves junctions in receipt, archive, slot and partial payload paths', async () => {
  for (const kind of ['receipt', 'archive', 'slot', 'payload', 'nested']) {
    const value = await storeFixture(), old = await interruptedInstall(value.directory, kind === 'nested');
    const outside = path.join(value.directory, 'outside-' + kind); await fs.mkdir(outside); await fs.writeFile(path.join(outside, 'preserve.txt'), 'outside');
    const target = kind === 'receipt' ? old.receipt : kind === 'archive' ? old.archive : kind === 'slot' ? old.owned
      : kind === 'payload' ? old.payload : path.join(old.payload, 'desktop');
    if (kind === 'receipt' || kind === 'archive') await fs.unlink(target);
    if (kind === 'slot') await fs.rmdir(target);
    await fs.symlink(outside, target, process.platform === 'win32' ? 'junction' : 'dir');
    await value.store.ensure();
    assert.equal((await fs.lstat(target)).isSymbolicLink(), true, kind);
    assert.equal(await fs.readFile(path.join(outside, 'preserve.txt'), 'utf8'), 'outside');
    assert.equal(existsSync(old.receipt), true); assert.equal(existsSync(old.archive), true);
  }
});

test('active pointers protect remnants and malformed or unreadable pointers skip the entire recovery scan', async context => {
  for (const kind of ['active', 'malformed', 'unreadable']) {
    const value = await storeFixture(), old = await interruptedInstall(value.directory), pointer = path.join(value.directory, 'active.json');
    await fs.writeFile(pointer, kind === 'malformed' ? '{broken' : JSON.stringify({ schema: 1, slot: old.slot, releaseId: current.data.releaseId }));
    const readFile = fs.readFile.bind(fs);
    const mock = kind === 'unreadable' ? context.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
      if (String(args[0]) === pointer) throw Object.assign(new Error('pointer read denied'), { code: 'EACCES', path: pointer });
      return readFile(...args);
    }) : undefined;
    try { await value.store.repair(); } finally { mock?.mock.restore(); }
    assert.equal(existsSync(old.file), true, kind); assert.equal(existsSync(old.archive), true); assert.equal(existsSync(old.receipt), true);
  }
});

test('recovery rechecks active selection, version metadata and ownership after scanning before deleting', async context => {
  for (const kind of ['selection', 'metadata', 'ownership']) {
    const value = await storeFixture(), old = await interruptedInstall(value.directory), stat = fs.lstat.bind(fs); let changed = false;
    const mock = context.mock.method(fs, 'lstat', async (...args: Parameters<typeof fs.lstat>) => {
      const result = await stat(...args);
      if (!changed && String(args[0]) === old.file) {
        changed = true;
        if (kind === 'selection') await fs.writeFile(path.join(value.directory, 'active.json'), JSON.stringify({ schema: 1, slot: old.slot, releaseId: current.data.releaseId }));
        else if (kind === 'metadata') await fs.writeFile(path.join(old.owned, 'release.json'), 'newly protected metadata');
        else await fs.writeFile(old.receipt, JSON.stringify({ ...old.data, schema: 'unknown/v2' }));
      }
      return result;
    });
    try { await value.store.ensure(); } finally { mock.mock.restore(); }
    assert.equal(changed, true); for (const file of [old.file, old.archive, old.receipt]) assert.equal(existsSync(file), true, kind);
  }
});

test('recovery preserves hard-linked receipt, archive and partial payload files', async () => {
  for (const kind of ['receipt', 'archive', 'payload']) {
    const value = await storeFixture(), old = await interruptedInstall(value.directory);
    const file = kind === 'receipt' ? old.receipt : kind === 'archive' ? old.archive : old.file;
    const outside = path.join(value.directory, 'hardlink-' + kind); await fs.link(file, outside);
    const before = await fs.readFile(outside); await value.store.ensure();
    for (const owned of [old.receipt, old.archive, old.file]) assert.equal(existsSync(owned), true, kind);
    assert.deepEqual(await fs.readFile(outside), before); assert.equal((await fs.lstat(file)).nlink, 2);
  }
});

test('a zero-byte archive whose early download cleanup failed retains its receipt and is recoverable', async context => {
  const value = await storeFixture(), unlink = fs.unlink.bind(fs);
  const mock = context.mock.method(fs, 'unlink', async file => {
    if (String(file).startsWith(path.join(value.directory, 'downloads') + path.sep)) throw Object.assign(new Error('archive unlink denied'), { code: 'EPERM', path: file });
    return unlink(file);
  });
  const failed = new PortableRuntimeStore({ ...value.options, network: network({ fetch: async url => url.endsWith('/manifest')
    ? new Response(JSON.stringify(current.envelope), { status: 200 }) : new Response('unavailable', { status: 503 }) }) });
  await assert.rejects(failed.ensure(), /RUNTIME_RECOVERY_INCOMPLETE/);
  const archives = await fs.readdir(path.join(value.directory, 'downloads')), receipts = await fs.readdir(path.join(value.directory, 'transactions'));
  assert.equal(archives.length, 1); assert.equal(receipts.length, 1);
  assert.equal((await fs.stat(path.join(value.directory, 'downloads', archives[0]))).size, 0);
  assert.match(failed.snapshot().details!, /DOWNLOAD_HTTP_ERROR: 503/); assert.match(failed.snapshot().details!, /RUNTIME_TRANSACTION_ARCHIVE_REMAINS/);
  mock.mock.restore(); await value.store.ensure();
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'downloads')), []);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'transactions')), []);
});

test('cancelling interrupted-transaction recovery preserves its receipt and prevents new installation work', async context => {
  const controller = new AbortController(), value = await storeFixture({ network: network({ signal: controller.signal }) });
  const old = await interruptedInstall(value.directory), unlink = fs.unlink.bind(fs); let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
  context.mock.method(fs, 'unlink', async file => {
    if (String(file) === old.file) { entered(); await waiting; }
    return unlink(file);
  });
  const preparing = value.store.ensure(), rejected = assert.rejects(preparing, /RUNTIME_TRANSACTION_RECOVERY_FAILED/);
  await started; controller.abort(Error('cancel recovery')); release(); await rejected;
  assert.equal(existsSync(old.receipt), true); assert.equal(existsSync(old.archive), true);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'versions')), [old.slot]);
  assert.equal(existsSync(path.join(value.directory, 'active.json')), false);
  assert.match(value.store.snapshot().details!, /cancel recovery/);
});

test('recovery deletion failures retain ownership and full filesystem diagnostics for a later explicit retry', async context => {
  const value = await storeFixture(), old = await interruptedInstall(value.directory), unlink = fs.unlink.bind(fs);
  const mock = context.mock.method(fs, 'unlink', async file => {
    if (String(file) === old.file) throw Object.assign(new Error('test deletion denied'), { code: 'EPERM', syscall: 'unlink', path: old.file });
    return unlink(file);
  });
  await assert.rejects(value.store.ensure(), /RUNTIME_TRANSACTION_RECOVERY_FAILED/);
  for (const file of [old.file, old.archive, old.receipt]) assert.equal(existsSync(file), true);
  assert.match(value.store.snapshot().details!, /EPERM/); assert.match(value.store.snapshot().details!, /test deletion denied/);
  assert.match(value.store.snapshot().details!, /main.py/); assert.match(value.store.snapshot().details!, /stack/);
  mock.mock.restore(); await value.store.ensure();
  for (const file of [old.owned, old.archive, old.receipt]) assert.equal(existsSync(file), false);
});

test('a new unknown file appearing after the recovery scan survives and keeps the receipt', async context => {
  const value = await storeFixture(), old = await interruptedInstall(value.directory), unlink = fs.unlink.bind(fs);
  const surprise = path.join(old.payload, 'user-added-after-scan.txt'); let inserted = false;
  context.mock.method(fs, 'unlink', async file => {
    if (String(file) === old.file && !inserted) { inserted = true; await fs.writeFile(surprise, 'preserve new content'); }
    return unlink(file);
  });
  await assert.rejects(value.store.ensure(), /RUNTIME_TRANSACTION_RECOVERY_FAILED/);
  assert.equal(await fs.readFile(surprise, 'utf8'), 'preserve new content'); assert.equal(existsSync(old.receipt), true);
  assert.match(value.store.snapshot().details!, /ENOTEMPTY|EEXIST/);
  await value.store.ensure(); assert.equal(existsSync(surprise), true); assert.equal(existsSync(old.receipt), true);
});

test('another store never recovers an in-flight transaction and normal cancellation removes its receipt', async () => {
  const controller = new AbortController(); let entered!: () => void, release!: () => void, pendingSlot = '';
  const started = new Promise<void>(resolve => { entered = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
  const value = await storeFixture({ network: network({ signal: controller.signal }), preflight: async runtime => { pendingSlot = runtime.slot; entered(); await waiting; } });
  const first = value.store.ensure(), rejected = assert.rejects(first, /cancel first/); await started;
  const receipt = path.join(value.directory, 'transactions', pendingSlot + '.json'), archive = path.join(value.directory, 'downloads', pendingSlot + '.tar.gz');
  const savedReceipt = JSON.parse(await fs.readFile(receipt, 'utf8'));
  assert.deepEqual(Object.keys(savedReceipt).sort(), ['archiveSha256', 'archiveSize', 'releaseId', 'schema', 'slot']);
  const other = new PortableRuntimeStore({ ...value.options, network: network(), preflight: async () => {} }); const installed = await other.ensure();
  assert.notEqual(installed.slot, pendingSlot); assert.equal(existsSync(receipt), true); assert.equal(existsSync(archive), true);
  controller.abort(Error('cancel first')); release(); await rejected;
  assert.equal(existsSync(receipt), false); assert.equal(existsSync(archive), false);
  assert.equal((await other.load())?.slot, installed.slot); assert.deepEqual(await fs.readdir(path.join(value.directory, 'transactions')), []);
});

test('renewed account installation waits for the cancelled transaction cleanup before any recovery or download', async context => {
  let entered!: () => void, releasePreflight!: () => void, deleting!: () => void, releaseDelete!: () => void, firstSlot = '', probes = 0;
  const started = new Promise<void>(resolve => { entered = resolve; }), preflight = new Promise<void>(resolve => { releasePreflight = resolve; });
  const cleanupStarted = new Promise<void>(resolve => { deleting = resolve; }), cleanup = new Promise<void>(resolve => { releaseDelete = resolve; });
  const value = await hosted({ preflight: async runtime => { if (++probes === 1) { firstSlot = runtime.slot; entered(); await preflight; } } });
  const remove = fs.rm.bind(fs); let blocked = false;
  context.mock.method(fs, 'rm', async (...args: Parameters<typeof fs.rm>) => {
    if (!blocked && firstSlot && String(args[0]) === path.join(value.directory, 'versions', firstSlot)) { blocked = true; deleting(); await cleanup; }
    return remove(...args);
  });
  const first = value.coordinator.ensure(), rejected = assert.rejects(first, /RUNTIME_OPERATION_CANCELLED/); await started;
  value.account(false); value.coordinator.cancel(); releasePreflight(); await cleanupStarted;
  const requests = requestHeaders.length, receipt = path.join(value.directory, 'transactions', firstSlot + '.json');
  value.account(true); let resumed = false; const next = value.coordinator.ensure().then(result => { resumed = true; return result; });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(resumed, false); assert.equal(requestHeaders.length, requests); assert.equal(probes, 1); assert.equal(existsSync(receipt), true);
  releaseDelete(); await rejected; const installed = await next;
  assert.equal(existsSync(receipt), false); assert.notEqual(installed.slot, firstSlot); assert.equal(probes, 2);
  assert.deepEqual(await fs.readdir(path.join(value.directory, 'transactions')), []); value.coordinator.close();
});

test('a failed selection rollback never removes the still-selected candidate or its recovery receipt', async context => {
  const value = await storeFixture({ activate: async runtime => { if (runtime.release.sequence === 2) throw Error('candidate activation failed'); } });
  await value.store.ensure(); nextRelease(); const rename = fs.rename.bind(fs); let selections = 0;
  context.mock.method(fs, 'rename', async (source, target) => {
    if (String(target) === path.join(value.directory, 'active.json') && ++selections === 2) throw Object.assign(new Error('selection restore denied'), { code: 'EPERM', path: target });
    return rename(source, target);
  });
  await assert.rejects(value.store.update(), /RUNTIME_RECOVERY_INCOMPLETE/);
  const pointer = JSON.parse(await fs.readFile(path.join(value.directory, 'active.json'), 'utf8'));
  assert.equal(pointer.releaseId, current.data.releaseId);
  assert.equal(existsSync(path.join(value.directory, 'versions', pointer.slot, 'release.json')), true);
  assert.equal(existsSync(path.join(value.directory, 'versions', pointer.slot, 'payload')), true);
  assert.equal(existsSync(path.join(value.directory, 'transactions', pointer.slot + '.json')), true);
  assert.match(value.store.snapshot().details!, /selection restore denied/); assert.match(value.store.snapshot().details!, /RUNTIME_TRANSACTION_SELECTION_PROTECTED/);
});

test('inventory cancellation after asynchronous open or stat closes real handles without escaped stream errors', async context => {
  for (const stage of ['open', 'stat']) {
    const trial = await extract(fixture()); await trial.result;
    const controller = new AbortController(), reason = Error('cancel after ' + stage), open = fs.open.bind(fs);
    let opened = 0, closed = 0;
    const mock = context.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
      const handle = await open(...args);
      if (String(args[0]).startsWith(trial.destination + path.sep)) {
        opened++;
        const close = handle.close.bind(handle), stat = handle.stat.bind(handle);
        context.mock.method(handle, 'close', async () => { try { return await close(); } finally { closed++; } });
        if (stage === 'open') controller.abort(reason);
        else context.mock.method(handle, 'stat', async () => { const info = await stat(); controller.abort(reason); return info; });
      }
      return handle;
    });
    try {
      await assert.rejects(verifyRuntimeInventory(trial.destination, trial.release, controller.signal), error => error === reason);
      // The previous ReadStream bug emitted a second error after the iterator
      // rejection. No uncaughtException listener is installed to conceal it.
      await new Promise<void>(resolve => setImmediate(resolve)); await new Promise<void>(resolve => setImmediate(resolve));
      assert.ok(opened > 0 && opened <= 4); assert.equal(closed, opened, stage);
    } finally { mock.mock.restore(); }
  }
});

test('inventory read cancellation waits for all four reads and closes before rejecting or scheduling more files', { timeout: 10000 }, async context => {
  const trial = await extract(fixture()); await trial.result;
  const controller = new AbortController(), reason = Error('cancel during reads'), open = fs.open.bind(fs);
  let readsReady!: () => void, releaseReads!: () => void, closesReady!: () => void, releaseCloses!: () => void;
  const reading = new Promise<void>(resolve => { readsReady = resolve; }), readGate = new Promise<void>(resolve => { releaseReads = resolve; });
  const closing = new Promise<void>(resolve => { closesReady = resolve; }), closeGate = new Promise<void>(resolve => { releaseCloses = resolve; });
  let opened = 0, reads = 0, closes = 0, closed = 0, settled = false;
  context.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    const handle = await open(...args);
    if (String(args[0]).startsWith(trial.destination + path.sep)) {
      opened++; const read = handle.read.bind(handle), close = handle.close.bind(handle);
      context.mock.method(handle, 'read', async (...readArgs: Parameters<typeof handle.read>) => {
        assert.ok((readArgs[0] as Buffer).byteLength <= 64 * 1024);
        const result = await read(...readArgs); if (++reads === 4) readsReady(); await readGate; return result;
      });
      context.mock.method(handle, 'close', async () => { await close(); if (++closes === 4) closesReady(); await closeGate; closed++; });
    }
    return handle;
  });
  const check = verifyRuntimeInventory(trial.destination, trial.release, controller.signal)
    .then(() => { settled = true; }, error => { settled = true; throw error; });
  const rejected = assert.rejects(check, error => error === reason);
  try {
    await reading; controller.abort(reason); await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(settled, false); assert.equal(opened, 4); assert.equal(closes, 0);
    releaseReads(); await closing; await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(settled, false); assert.equal(opened, 4); assert.equal(closed, 0);
    releaseCloses(); await rejected;
    assert.equal(reads, 4); assert.equal(closed, 4); assert.equal(opened, 4);
  } finally { releaseReads(); releaseCloses(); }
});

test('inventory cancellation preserves real read and close failures after every worker settles', async context => {
  const trial = await extract(fixture()); await trial.result;
  const controller = new AbortController(), reason = Error('cancel with real I/O failure'), open = fs.open.bind(fs);
  const readError = Object.assign(Error('real read failure'), { code: 'EIO' }), closeError = Object.assign(Error('real close failure'), { code: 'EBADF' });
  let selected = false, opened = 0, closed = 0;
  context.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    const handle = await open(...args);
    if (String(args[0]).startsWith(trial.destination + path.sep)) {
      opened++; const failing = !selected; selected = true; const close = handle.close.bind(handle);
      if (failing) context.mock.method(handle, 'read', async () => { controller.abort(reason); throw readError; });
      context.mock.method(handle, 'close', async () => { await close(); closed++; if (failing) throw closeError; });
    }
    return handle;
  });
  let failure: unknown;
  try { await verifyRuntimeInventory(trial.destination, trial.release, controller.signal); } catch (error) { failure = error; }
  const detail = formatPortableRuntimeError(failure);
  assert.match(detail, /real read failure/); assert.match(detail, /EIO/); assert.match(detail, /real close failure/); assert.match(detail, /EBADF/);
  assert.equal(closed, opened); assert.ok(opened > 0 && opened <= 4);
});

test('inventory rejects files truncated or grown after stat while retaining bounded reads', async context => {
  for (const replacement of ['x', 'too long']) {
    const trial = await extract(fixture()); await trial.result;
    const target = path.join(trial.destination, 'repo/hermes_cli/main.py'), open = fs.open.bind(fs);
    const mock = context.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
      const handle = await open(...args);
      if (String(args[0]) === target) {
        const stat = handle.stat.bind(handle);
        context.mock.method(handle, 'stat', async () => { const info = await stat(); await fs.writeFile(target, replacement); return info; });
      }
      return handle;
    });
    try { await assert.rejects(verifyRuntimeInventory(trial.destination, trial.release), code('PAYLOAD_FILE_SIZE_MISMATCH')); }
    finally { mock.mock.restore(); }
  }
});
