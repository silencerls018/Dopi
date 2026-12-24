// Live Windows x64 distribution check. Full archive hashes are verified during installation.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { portableDownloadConfiguration, portableReleasePolicy } from '../electron/ai/hermes/portable/config';
import { fetchReleaseEnvelope, type DownloadPolicy } from '../electron/ai/hermes/portable/download';
import { fail, trustedHttpsUrl, type ReleasePolicy } from '../electron/ai/hermes/portable/manifest';

type Transport = NonNullable<DownloadPolicy['fetch']>;

// Read only the gzip header, including when a server ignores Range. Admit every redirect.
async function probeArchive(url: string, size: number, origins: ReadonlySet<string>, request: Transport) {
  const signal = AbortSignal.timeout(60_000);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await request(trustedHttpsUrl(url, origins).href, {
      method: 'GET', credentials: 'omit', redirect: 'manual', cache: 'no-store', signal,
      headers: { Range: 'bytes=0-1', 'Accept-Encoding': 'identity', 'User-Agent': 'DOPI-Hermes-Portable/1' },
    });
    const reader = response.body?.getReader();
    try {
      if (response.redirected) fail('UNCONTROLLED_DOWNLOAD_REDIRECT');
      const { status, headers } = response;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = headers.get('location');
        if (!location) fail('DOWNLOAD_REDIRECT_LIMIT');
        url = new URL(location, url).href;
        continue;
      }
      if (status !== 200 && status !== 206) fail('DOWNLOAD_HTTP_ERROR', String(status));
      if (headers.has('content-encoding') && headers.get('content-encoding') !== 'identity') fail('UNEXPECTED_CONTENT_ENCODING');
      if (status === 206 && (headers.get('content-range') !== `bytes 0-1/${size}`
        || (headers.has('content-length') && headers.get('content-length') !== '2'))) fail('DOWNLOAD_RANGE_MISMATCH');
      if (status === 200 && headers.get('content-length') !== String(size)) fail('DOWNLOAD_CONTENT_LENGTH_MISMATCH');
      if (!reader) fail('DOWNLOAD_TRUNCATED');
      const magic = [0x1f, 0x8b];
      let offset = 0;
      while (offset < magic.length) {
        const { done, value } = await reader.read();
        if (done) fail('DOWNLOAD_TRUNCATED');
        for (const byte of value.subarray(0, magic.length - offset)) {
          if (byte !== magic[offset++]) fail('INVALID_GZIP_HEADER');
        }
      }
      return;
    } finally { await reader?.cancel().catch(() => {}); }
  }
  fail('DOWNLOAD_REDIRECT_LIMIT');
}

// Network errors may contain signed query parameters. Never print raw messages, URLs or stacks.
function errorCode(error: unknown): string {
  // tsx may load the runtime via CJS and ESM in the same process.
  if (error instanceof Error && error.name === 'PortableRuntimeError')
    return error.message.match(/^(?:DOWNLOAD_HTTP_ERROR: \d{3}|[A-Z_]{1,80})(?=:|$)/)?.[0] ?? 'RUNTIME_ERROR';
  if (error instanceof Error && error.name === 'TimeoutError') return 'DOWNLOAD_TIMEOUT';
  const code = (error as { cause?: { code?: string } })?.cause?.code ?? '';
  return /^(?:E[A-Z_]+|UND_ERR_[A-Z_]+)$/.test(code) ? code : 'REQUEST_FAILED';
}

export async function verifyPortableSources(policy: ReleasePolicy, request: Transport = fetch) {
  const lines: string[] = [];
  let ok = true;
  await Promise.all((['github', 'cnb'] as const).map(async source => {
    const config = portableDownloadConfiguration(source);
    const [stable, baseline] = await Promise.all((['updateUrl', 'bootstrapUrl'] as const).map(async key => {
      const verification = key === 'bootstrapUrl' ? { ...policy, fixedReleaseId: config.bootstrapReleaseId } : policy;
      let stage = 'manifest';
      try {
        const { release, envelope } = await fetchReleaseEnvelope(config[key], verification,
          { ...config.network, fetch: request, idleTimeoutMs: 60_000, timeoutMs: 180_000 });
        stage = 'archive';
        const url = config.network.resolveArchiveUrl?.(release) ?? release.archive.url;
        await probeArchive(url, release.archive.size, config.network.allowedOrigins, request);
        lines.push(`OK ${source} ${key} ${release.releaseId} ${release.archive.size} bytes`);
        return { id: release.releaseId, sequence: release.sequence, digest: createHash('sha256').update(envelope).digest('hex') };
      } catch (error) {
        ok = false;
        lines.push(`FAIL ${source} ${key} ${stage} ${errorCode(error)}`);
      }
    }));
    if (!stable || !baseline) return;
    // A newer stable release may supersede the repair baseline. Reissuing a
    // different signed payload under the same identity or sequence is unsafe.
    if (stable.sequence < baseline.sequence) {
      ok = false;
      lines.push(`FAIL ${source} RELEASE_ROLLBACK_REJECTED`);
    } else if ((stable.id === baseline.id || stable.sequence === baseline.sequence) && stable.digest !== baseline.digest) {
      ok = false;
      lines.push(`FAIL ${source} SIGNED_MANIFEST_MISMATCH`);
    }
  }));
  return { ok, lines: lines.sort() };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const policy = { ...portableReleasePolicy(version), platform: 'win32', arch: 'x64' };
    const result = await verifyPortableSources(policy);
    console.log(result.lines.join('\n'));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error('FAIL', errorCode(error));
    process.exitCode = 1;
  }
}
