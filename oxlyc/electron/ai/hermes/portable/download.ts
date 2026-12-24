import { request, type Agent } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { assertVerifiedRelease, fail, limitsFor, PortableRuntimeError, trustedHttpsUrl, verifyReleaseEnvelope,
  type PortableLimits, type ReleasePolicy, type VerifiedRelease } from './manifest';
import { assertSafeAncestors, extractReleaseArchive } from './archive';

/** Origins and optional TLS agent are trusted main-process construction inputs,
 * never renderer inputs. No API, cookie or authorization headers are accepted. */
export type DownloadPolicy = { allowedOrigins: ReadonlySet<string>; signal?: AbortSignal; agent?: Agent;
  /** Admission for remote manifests only. Local recovery keeps the original signed release. */
  validateRemoteRelease?: (release: VerifiedRelease) => void;
  /** Trusted host transport mapping only; the admitted signed release stays unchanged. */
  resolveArchiveUrl?: (release: VerifiedRelease) => string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  idleTimeoutMs?: number; timeoutMs?: number; maxRedirects?: number; retries?: number; limits?: Partial<PortableLimits> };
type DownloadResponse = { body: Readable; status?: number; header: (name: string) => string | undefined };
const headers = { Accept: 'application/octet-stream, application/json', 'Accept-Encoding': 'identity', 'User-Agent': 'DOPI-Hermes-Portable/1' };
/** The installed host supplies its existing proxy-aware fetch. Redirect admission
 * stays here, and no browser cookies or account credentials are sent. */
async function fetchResponse(url: URL, policy: DownloadPolicy, signal: AbortSignal, idle: number, offset: number): Promise<DownloadResponse> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const reset = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(new PortableRuntimeError('DOWNLOAD_IDLE_TIMEOUT')), idle); timer.unref(); };
  const abort = () => controller.abort(signal.reason);
  const dispose = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
  signal.addEventListener('abort', abort, { once: true }); if (signal.aborted) abort(); reset();
  try {
    const result = await policy.fetch!(url.href, { method: 'GET', headers: { ...headers, ...(offset ? { Range: `bytes=${offset}-` } : {}) }, redirect: 'manual', credentials: 'omit', cache: 'no-store', signal: controller.signal });
    if (result.redirected) { await result.body?.cancel(); fail('UNCONTROLLED_DOWNLOAD_REDIRECT'); }
    const body = result.body ? Readable.fromWeb(result.body as Parameters<typeof Readable.fromWeb>[0]) : Readable.from([]);
    // Reset only as the consumer takes bytes; disk backpressure is bounded by the
    // same idle timeout and cannot leave an abandoned connection open forever.
    const measured = Readable.from((async function* () {
      try { for await (const chunk of body) { reset(); yield chunk; } }
      finally { dispose(); controller.abort(); body.destroy(); }
    })());
    measured.once('close', () => { dispose(); controller.abort(); body.destroy(); });
    return { body: measured, status: result.status, header: name => result.headers.get(name) ?? undefined };
  } catch (error) { dispose(); controller.abort(); throw error; }
}
function operation(policy: DownloadPolicy): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController(), timeout = policy.timeoutMs ?? 30 * 60_000;
  if (!Number.isSafeInteger(timeout) || timeout < 1) fail('INVALID_DOWNLOAD_TIMEOUT');
  const timer = setTimeout(() => controller.abort(new PortableRuntimeError('DOWNLOAD_TIMEOUT')), timeout); timer.unref();
  const abort = () => controller.abort(policy.signal?.reason);
  policy.signal?.addEventListener('abort', abort, { once: true }); if (policy.signal?.aborted) abort();
  return { signal: controller.signal, dispose: () => { clearTimeout(timer); policy.signal?.removeEventListener('abort', abort); } };
}
async function response(urlText: string, policy: DownloadPolicy, signal: AbortSignal, resource: 'manifest' | 'archive', offset = 0): Promise<DownloadResponse> {
  const maximum = policy.maxRedirects ?? 5, idle = policy.idleTimeoutMs ?? 30_000;
  if (!Number.isSafeInteger(maximum) || maximum < 0 || maximum > 10 || !Number.isSafeInteger(idle) || idle < 1) fail('INVALID_DOWNLOAD_POLICY');
  const initial = trustedHttpsUrl(urlText, policy.allowedOrigins);
  let url = initial;
  for (let hop = 0; hop <= maximum; hop++) {
    const incoming = policy.fetch ? undefined : await new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(url, { method: 'GET', agent: policy.agent, signal,
        headers: { ...headers, ...(offset ? { Range: `bytes=${offset}-` } : {}) } }, resolve);
      req.once('error', reject); req.setTimeout(idle, () => req.destroy(new PortableRuntimeError('DOWNLOAD_IDLE_TIMEOUT'))); req.end();
    });
    const res: DownloadResponse = incoming ? { body: incoming, status: incoming.statusCode,
      header: name => { const value = incoming.headers[name]; return typeof value === 'string' ? value : undefined; } } : await fetchResponse(url, policy, signal, idle, offset);
    if ([301, 302, 303, 307, 308].includes(res.status || 0)) {
      const location = res.header('location'); res.body.destroy();
      if (!location || hop === maximum) fail('DOWNLOAD_REDIRECT_LIMIT');
      url = trustedHttpsUrl(new URL(location, url).href, policy.allowedOrigins); continue;
    }
    if (res.status !== 200 && !(offset > 0 && res.status === 206)) {
      res.body.destroy();
      // Keep the selected origin even after a redirect, never the signed CDN URL.
      throw Object.assign(new PortableRuntimeError('DOWNLOAD_HTTP_ERROR', String(res.status)), {
        resource, sourceOrigin: initial.origin, responseOrigin: url.origin, httpStatus: res.status,
      });
    }
    if (res.header('content-encoding') && res.header('content-encoding') !== 'identity') { res.body.destroy(); fail('UNEXPECTED_CONTENT_ENCODING'); }
    return res;
  }
  return fail('DOWNLOAD_REDIRECT_LIMIT');
}
function checkContentLength(res: DownloadResponse, maximum: number, exact?: number): void {
  const text = res.header('content-length');
  if (text === undefined) return;
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) > maximum
    || (exact !== undefined && Number(text) !== exact)) { res.body.destroy(); fail('DOWNLOAD_CONTENT_LENGTH_MISMATCH'); }
}
export async function fetchReleaseEnvelope(url: string, verification: ReleasePolicy, network: DownloadPolicy): Promise<{ envelope: string; release: VerifiedRelease }> {
  const maximum = Math.ceil(limitsFor(verification.limits).maxPayloadBytes / 3) * 4 + 1024;
  const active = operation({ ...network, timeoutMs: network.timeoutMs ?? 60_000 });
  try {
    const res = await response(url, network, active.signal, 'manifest'); checkContentLength(res, maximum);
    const chunks: Buffer[] = []; let size = 0;
    try {
      for await (const chunk of res.body) {
        size += chunk.length; if (size > maximum) fail('MANIFEST_SIZE_LIMIT'); chunks.push(Buffer.from(chunk));
      }
    } finally { res.body.destroy(); }
    const envelope = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const release = verifyReleaseEnvelope(envelope, verification);
    network.validateRemoteRelease?.(release);
    return { envelope, release };
  } finally { active.dispose(); }
}
export async function downloadReleaseArchive(release: VerifiedRelease, archivePath: string, policy: DownloadPolicy,
  onProgress?: (bytes: number, total: number) => void): Promise<string> {
  assertVerifiedRelease(release);
  // Resolve once after signature admission. Retries always use the same source,
  // and every mirror byte still has to match the publisher's signed hash/size.
  const archiveUrl = policy.resolveArchiveUrl?.(release) ?? release.archive.url;
  trustedHttpsUrl(archiveUrl, policy.allowedOrigins);
  if (release.archive.size > limitsFor(policy.limits).maxArchiveBytes) fail('ARCHIVE_SIZE_LIMIT');
  const target = path.resolve(archivePath); await assertSafeAncestors(target, false);
  await fs.mkdir(path.dirname(target), { recursive: true }); await assertSafeAncestors(target, false);
  const active = operation(policy);
  let reserved: FileHandle | undefined;
  try {
    // Keep the exclusively opened handle until completion; never reopen a path
    // that another process could replace between reservation and download.
    reserved = await fs.open(target, 'wx', 0o600);
    const retries = policy.retries ?? 2;
    if (!Number.isSafeInteger(retries) || retries < 0 || retries > 5) fail('INVALID_DOWNLOAD_POLICY');
    let offset = 0, hash = createHash('sha256');
    for (let attempt = 0; ; attempt++) {
      let res: DownloadResponse | undefined;
      try {
        res = await response(archiveUrl, policy, active.signal, 'archive', offset);
        if (offset && res.status === 200) { await reserved.truncate(0); offset = 0; hash = createHash('sha256'); }
        if (res.status === 206 && res.header('content-range') !== `bytes ${offset}-${release.archive.size - 1}/${release.archive.size}`) fail('DOWNLOAD_RANGE_MISMATCH');
        checkContentLength(res, release.archive.size - offset, release.archive.size - offset);
        for await (const data of res.body) {
          active.signal.throwIfAborted();
          const chunk = Buffer.from(data);
          if (offset + chunk.length > release.archive.size) fail('DOWNLOAD_CONTENT_LENGTH_MISMATCH');
          let written = 0;
          while (written < chunk.length) {
            const result = await reserved.write(chunk, written, chunk.length - written, offset);
            if (!result.bytesWritten) fail('DOWNLOAD_WRITE_FAILED');
            hash.update(chunk.subarray(written, written + result.bytesWritten));
            offset += result.bytesWritten; written += result.bytesWritten;
          }
          onProgress?.(offset, release.archive.size);
        }
        if (offset !== release.archive.size) fail('DOWNLOAD_TRUNCATED');
        if (hash.digest('hex') !== release.archive.sha256) fail('DOWNLOAD_HASH_MISMATCH');
        break;
      } catch (error) {
        const value = error as { code?: string; cause?: { code?: string } };
        const retryable = ['ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ETIMEDOUT', 'ERR_STREAM_PREMATURE_CLOSE', 'UND_ERR_SOCKET',
          'DOWNLOAD_IDLE_TIMEOUT', 'DOWNLOAD_TRUNCATED'].includes(value.code || value.cause?.code || '');
        if (active.signal.aborted || !retryable || attempt >= retries) throw error;
      } finally { res?.body.destroy(); }
    }
    return target;
  } catch (error) {
    if (reserved) { await reserved.close(); reserved = undefined; await fs.unlink(target).catch(() => undefined); }
    throw error;
  } finally { await reserved?.close(); active.dispose(); }
}
export async function downloadAndExtractRelease(release: VerifiedRelease, options: DownloadPolicy & {
  archivePath: string; destination: string; onProgress?: (bytes: number, total: number) => void;
  onArchiveVerified?: () => void;
}): Promise<string> {
  const archive = await downloadReleaseArchive(release, options.archivePath, options, options.onProgress);
  options.onArchiveVerified?.();
  return extractReleaseArchive(archive, release, options);
}
