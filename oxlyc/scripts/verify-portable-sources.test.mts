import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { PORTABLE_CNB_ASSETS, portableDownloadConfiguration, portableReleasePolicy, PORTABLE_BUNDLE_POLICY } from '../electron/ai/hermes/portable/config';
import { verifyReleaseEnvelope } from '../electron/ai/hermes/portable/manifest';
import { verifyPortableSources } from './verify-portable-sources.mts';

const legacy = generateKeyPairSync('ed25519');
const current = generateKeyPairSync('ed25519');
const original = portableReleasePolicy('1.0.5');
const policy = { ...original, platform: 'win32', arch: 'x64',
  publicKeyPem: legacy.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
  successor: { ...original.successor!, publicKeyPem: current.publicKey.export({ format: 'pem', type: 'spki' }).toString() } };
const cnb = portableDownloadConfiguration('cnb');
const github = portableDownloadConfiguration('github');
const gzip = new Uint8Array([0x1f, 0x8b]);
const range = { status: 206, headers: { 'content-range': 'bytes 0-1/100' } };
function signed(url: string, overrides: { id?: string; sequence?: number; signer?: typeof current; archive?: string } = {}) {
  const modern = url.startsWith(PORTABLE_CNB_ASSETS);
  const releaseId = overrides.id ?? (modern ? cnb : github).bootstrapReleaseId;
  const sequence = overrides.sequence ?? (modern ? 5 : 4);
  const { publicKey, privateKey } = overrides.signer ?? (modern ? current : legacy);
  const keyId = createHash('sha256').update(publicKey.export({ format: 'der', type: 'spki' })).digest('hex').slice(0, 16);
  const base = modern ? PORTABLE_CNB_ASSETS : `https://github.com/silencerls018/hermes-portable/releases/download/${releaseId}`;
  const files = ['manifest.json', 'bin/tool', 'desktop/index.html', 'desktop/oxlyc-build.json'];
  const payload = Buffer.from(JSON.stringify({
    schema: 'dopi-hermes-release/v1', releaseId, sequence, platform: 'win32', arch: 'x64',
    hermes: { version: modern ? '1.0.8' : '0.23.1', sha: 'a'.repeat(40) }, minimumAppVersion: modern ? '1.0.5' : '0.19.14', createdAt: '2026-11-10T00:00:00.000Z',
    archive: { format: 'tar.gz', size: 100, sha256: 'b'.repeat(64), unpackedSize: files.length,
      url: overrides.archive ?? `${base}/Hermes-${releaseId.slice(7)}.tar.gz` },
    runtime: { python: 'bin/tool', worker: 'bin/tool', bootstrap: 'bin/tool', repo: 'bin', sitePackages: 'bin', desktop: 'desktop' },
    files: Object.fromEntries(files.map(name => [name, { size: 1, sha256: 'c'.repeat(64) }])),
  }));
  return JSON.stringify({ keyId, payload: payload.toString('base64'), signature: sign(null, payload, privateKey).toString('base64') });
}

test('probes both anonymous paths per source with signed manifests and stops when Range is ignored', async () => {
  const requests: string[] = [];
  let cancelled = 0;
  const result = await verifyPortableSources(policy, async (url, init) => {
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'manual'); assert.equal(init.method, 'GET');
    requests.push(url);
    if (url.endsWith('.json')) return new Response(signed(url));
    assert.equal(new Headers(init.headers).get('range'), 'bytes=0-1');
    if (url.startsWith('https://github.com/')) return new Response(gzip, range);
    if (url.startsWith('https://cnb.cool/')) return Response.redirect('https://asset.cnb.cool/file?ticket=hidden');
    return new Response(new ReadableStream({ start(controller) { controller.enqueue(gzip); }, cancel() { cancelled++; } }),
      { headers: { 'content-length': '100' } });
  });
  assert.equal(result.ok, true, result.lines.join('\n'));
  assert.equal(cancelled, 2);
  assert.equal(new Set(requests.filter(url => url.endsWith('.json'))).size, 4);
  assert.equal(result.lines.length, 4);
});

test('reports CNB 404 and wrong bootstrap identity even when GitHub works', async () => {
  const result = await verifyPortableSources(policy, async url => {
    if (url === cnb.updateUrl) return new Response(null, { status: 404 });
    if (url === cnb.bootstrapUrl) return new Response(signed(url, { id: 'hermes-unexpected' }));
    return url.endsWith('.json') ? new Response(signed(url)) : new Response(gzip, range);
  });
  assert.equal(result.ok, false);
  assert.ok(result.lines.includes('FAIL cnb updateUrl manifest DOWNLOAD_HTTP_ERROR: 404'), result.lines.join('\n'));
  assert.ok(result.lines.includes('FAIL cnb bootstrapUrl manifest RELEASE_ID_MISMATCH'), result.lines.join('\n'));
  assert.equal(result.lines.filter(line => line.startsWith('OK github')).length, 2);
});

test('rejects wrong archive totals, non-gzip bodies, cross-origin redirects and unsafe diagnostics', async () => {
  for (const [reply, code] of [
    [() => new Response(gzip, { status: 206, headers: { 'content-range': 'bytes 0-1/99' } }), 'DOWNLOAD_RANGE_MISMATCH'],
    [() => new Response('xx', range), 'INVALID_GZIP_HEADER'],
    [() => Response.redirect('https://example.org/private?ticket=secret'), 'UNTRUSTED_DOWNLOAD_URL'],
    [() => { throw Error('https://example.org/private?ticket=secret'); }, 'REQUEST_FAILED'],
  ] as const) {
    const result = await verifyPortableSources(policy, async url => url.endsWith('.json') ? new Response(signed(url)) : reply());
    assert.equal(result.ok, false);
    assert.ok(result.lines.every(line => line.endsWith(`archive ${code}`) && !line.includes('secret')));
  }
});

test('rejects inconsistent manifests for the same release within a source', async () => {
  const result = await verifyPortableSources(policy, async url => url.endsWith('.json')
    ? new Response(signed(url, url === cnb.updateUrl ? { sequence: 6 } : {})) : new Response(gzip, range));
  assert.equal(result.ok, false);
  assert.ok(result.lines.includes('FAIL cnb SIGNED_MANIFEST_MISMATCH'));
});

test('limits signer authority by sequence and preserves the original channel and local receipts', () => {
  const old = verifyReleaseEnvelope(signed(github.updateUrl), policy);
  const next = verifyReleaseEnvelope(signed(cnb.updateUrl), { ...policy, ...PORTABLE_BUNDLE_POLICY });
  assert.equal(next.hermes.version, '1.0.8');
  assert.equal(old.hermes.version, '0.23.1');
  assert.equal(github.updateUrl, 'https://github.com/silencerls018/hermes-portable/releases/latest/download/release.json');
  assert.throws(() => cnb.network.validateRemoteRelease!(old), /RELEASE_ROLLBACK_REJECTED/);
  assert.throws(() => verifyReleaseEnvelope(signed(cnb.updateUrl, { signer: legacy }), policy), /RELEASE_KEY_SEQUENCE_MISMATCH/);
  assert.throws(() => verifyReleaseEnvelope(signed(github.updateUrl, { signer: current }), policy), /RELEASE_KEY_SEQUENCE_MISMATCH/);
  assert.throws(() => verifyReleaseEnvelope(signed(cnb.updateUrl), { ...policy, appVersion: '1.0.4' }), /APP_UPDATE_REQUIRED/);
  assert.throws(() => verifyReleaseEnvelope(signed(cnb.updateUrl), { ...policy, successor: undefined }), /RELEASE_KEY_MISMATCH/);
  assert.throws(() => verifyReleaseEnvelope(signed(cnb.updateUrl, { archive: 'https://github.com/other' }), policy), /UNTRUSTED_DOWNLOAD_URL/);
});

test('rejects CNB manifests served from GitHub and archives outside the pinned CNB repository', async () => {
  const result = await verifyPortableSources(policy, async url => {
    if (url === github.updateUrl) return new Response(signed(cnb.updateUrl));
    if (url === cnb.updateUrl) return new Response(signed(url, { archive: 'https://cnb.cool/other/file.tar.gz' }));
    return url.endsWith('.json') ? new Response(signed(url)) : new Response(gzip, range);
  });
  assert.equal(result.ok, false);
  assert.ok(result.lines.includes('FAIL github updateUrl manifest RUNTIME_CNB_REQUIRED'));
  assert.ok(result.lines.includes('FAIL cnb updateUrl manifest UNSUPPORTED_RUNTIME_MIRROR_ARCHIVE'));
});

test('a newer signed stable version can supersede the pinned repair version without a client rebuild', async () => {
  const result = await verifyPortableSources(policy, async url => url.endsWith('.json')
    ? new Response(signed(url, url === cnb.updateUrl ? { id: 'hermes-1.0.8-dopi.2-win-x64', sequence: 6 } : {}))
    : new Response(gzip, range));
  assert.equal(result.ok, true, result.lines.join('\n'));
});
