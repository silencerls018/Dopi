import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const windows = process.platform === 'win32';
const installer = resolve(dirname(fileURLToPath(import.meta.url)), '../../install-devkit.ps1');
const payload = Buffer.from('verified offline dependency bytes\n'.repeat(100));
const digest = createHash('sha256').update(payload).digest('hex');
const requests = [];
let server, base;
before(async () => {
  if (!windows) return;
  server = createServer((req, res) => {
    requests.push({ path: req.url, range: req.headers.range, authorization: req.headers.authorization, mirrorHeader: req.headers['x-devkit-download'] });
    if (req.url === '/batch') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        const object = JSON.parse(body).objects[0];
        res.writeHead(200, { 'Content-Type': 'application/vnd.git-lfs+json' }).end(JSON.stringify({
          objects: [{ ...object, actions: { download: { href: base + '/good', header: { 'X-Devkit-Download': '1' } } } }],
        }));
      });
      return;
    }
    if (req.url === '/missing') { res.writeHead(404).end(); return; }
    const content = req.url === '/wrong' ? Buffer.alloc(payload.length, 1) : payload;
    const start = req.url !== '/no-range' && req.headers.range ? Number(req.headers.range.match(/bytes=(\d+)-/)[1]) : 0;
    if (start) res.writeHead(206, { 'Content-Range': `bytes ${start}-${content.length - 1}/${content.length}`, 'Content-Length': content.length - start });
    else res.writeHead(200, { 'Content-Length': content.length });
    res.end(content.subarray(start));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(done => server.close(done)); });

async function run({ routes = ['/good'], local, partial, lfs = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'dopi-devkit-download-'));
  const depot = join(root, 'dependencies');
  mkdirSync(depot);
  if (local) writeFileSync(join(root, local.folder, 'devkit-win-x64.zip'), local.data);
  if (partial) writeFileSync(join(depot, 'devkit-win-x64.zip.partial'), partial);
  const config = join(root, 'release.json');
  writeFileSync(config, JSON.stringify({ file: 'devkit-win-x64.zip', size: payload.length, sha256: digest, urls: routes.map(route => base + route), ...(lfs ? { lfsBatchUrl: base + '/batch' } : {}) }));
  const harness = join(root, 'check.ps1');
  writeFileSync(harness, `param($Installer,$Root,$Config)
$ErrorActionPreference='Stop'
function Read-Host { throw 'Unexpected user interaction' }
. $Installer
$result = Get-DopiDevkitArchive -Root $Root -Release (Get-Content -Raw $Config | ConvertFrom-Json)
Write-Output ('RESULT=' + $result)
`);
  const index = requests.length;
  const result = await new Promise((done, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', harness, installer, root, config], {
      env: { ...process.env, OXLYC_DEPENDENCY_DIR: '', USERPROFILE: root, HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '', NO_PROXY: '127.0.0.1' },
      windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', data => output += data);
    child.stderr.on('data', data => output += data);
    child.on('error', reject);
    child.on('close', code => done({ code, output }));
  });
  return { ...result, root, depot, requests: requests.slice(index) };
}
function success(result) {
  assert.equal(result.code, 0, result.output);
  const file = result.output.match(/RESULT=([^\r\n]+)/)?.[1];
  assert.ok(file, result.output);
  assert.deepEqual(readFileSync(file), payload);
}

test('reuses a verified archive beside the launcher without network requests', { skip: !windows }, async () => {
  const result = await run({ local: { folder: '', data: payload } });
  success(result); assert.equal(result.requests.length, 0);
});
test('downloads automatically and falls back from an unavailable mirror', { skip: !windows }, async () => {
  const result = await run({ routes: ['/missing', '/good'] });
  success(result); assert.equal(result.requests.at(-1).path, '/good');
});
test('resumes an interrupted download', { skip: !windows }, async () => {
  const result = await run({ partial: payload.subarray(0, 313) });
  success(result); assert.equal(result.requests[0].range, 'bytes=313-');
});
test('repairs a corrupt partial transfer without asking the user', { skip: !windows }, async () => {
  const result = await run({ partial: Buffer.alloc(313, 1) });
  success(result); assert.equal(result.requests.length, 2); assert.equal(result.requests[1].range, undefined);
});
test('restarts a complete corrupt partial instead of requesting an invalid range', { skip: !windows }, async () => {
  const result = await run({ partial: Buffer.alloc(payload.length, 1) });
  success(result); assert.equal(result.requests[0].range, undefined);
});
test('preserves a damaged local archive while automatically obtaining a valid copy', { skip: !windows }, async () => {
  const result = await run({ local: { folder: 'dependencies', data: Buffer.alloc(payload.length, 1) } });
  success(result); assert.ok(readdirSync(result.depot).some(name => name.startsWith('devkit-win-x64.zip.invalid-')));
});
test('rejects a bad mirror checksum and uses the next mirror', { skip: !windows }, async () => {
  const result = await run({ routes: ['/wrong', '/good'] });
  success(result); assert.equal(result.requests.at(-1).path, '/good');
});
test('retries without ranges when a mirror cannot resume', { skip: !windows }, async () => {
  const result = await run({ routes: ['/no-range'], partial: payload.subarray(0, 313) });
  success(result); assert.equal(result.requests.length, 2); assert.equal(result.requests[1].range, undefined);
});
test('resolves a public LFS mirror anonymously and forwards its download headers', { skip: !windows }, async () => {
  const result = await run({ routes: [], lfs: true });
  success(result);
  assert.equal(result.requests[0].path, '/batch');
  assert.equal(result.requests[0].authorization, undefined);
  assert.equal(result.requests[1].mirrorHeader, '1');
});
