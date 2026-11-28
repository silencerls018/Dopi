import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';

const API = 'https://api.github.com/repos/NousResearch/hermes-agent';
const apiOrigins = new Set(['https://api.github.com']);
const sourceOrigins = new Set(['https://github.com', 'https://codeload.github.com']);
declare const officialRelease: unique symbol;
export type OfficialHermesRelease = Readonly<{ version: string; sha: string; tagName: string }> & { readonly [officialRelease]: true };
const admitted = new WeakSet<object>();
type Fetch = typeof globalThis.fetch;

export function assertOfficialHermesRelease(release: OfficialHermesRelease): void {
  if (!admitted.has(release)) throw Error('OFFICIAL_RELEASE_NOT_VERIFIED');
}

function trustedUrl(value: string, origins: ReadonlySet<string>): URL {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || !origins.has(url.origin)) throw Error('UNTRUSTED_OFFICIAL_DOWNLOAD_URL');
  return url;
}

/** Every redirect is checked before a request; no browser/account credentials
 * enter official source acquisition. Timeout covers response bodies as well. */
async function consumeOfficial<T>(url: string, origins: ReadonlySet<string>, maximum: number, timeoutMs: number,
  consume: (chunks: AsyncIterable<Uint8Array>) => Promise<T>, signal?: AbortSignal, fetchImpl: Fetch = globalThis.fetch): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(Error('OFFICIAL_DOWNLOAD_TIMEOUT')), timeoutMs); timeout.unref();
  let idle: ReturnType<typeof setTimeout> | undefined;
  const resetIdle = () => { clearTimeout(idle); idle = setTimeout(() => controller.abort(Error('OFFICIAL_DOWNLOAD_IDLE_TIMEOUT')), 60_000); idle.unref(); };
  const cancel = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', cancel, { once: true }); if (signal?.aborted) cancel();
  let body: ReadableStream<Uint8Array> | null = null;
  try {
    let current = trustedUrl(url, origins); resetIdle();
    for (let hop = 0; hop <= 5; hop++) {
      controller.signal.throwIfAborted();
      const response = await fetchImpl(current.href, { method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store', signal: controller.signal,
        headers: { Accept: 'application/vnd.github+json, application/octet-stream', 'Accept-Encoding': 'identity', 'User-Agent': 'DOPI-Hermes-Official/1' } });
      if (response.redirected) { await response.body?.cancel(); throw Error('UNCONTROLLED_OFFICIAL_DOWNLOAD_REDIRECT'); }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel(); const location = response.headers.get('location');
        if (!location || hop === 5) throw Error('OFFICIAL_DOWNLOAD_REDIRECT_LIMIT');
        current = trustedUrl(new URL(location, current).href, origins); continue;
      }
      if (response.status !== 200) { await response.body?.cancel(); throw Error(`OFFICIAL_DOWNLOAD_HTTP_ERROR: ${response.status}`); }
      const declared = response.headers.get('content-length');
      if (declared && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared)) || Number(declared) > maximum)) {
        await response.body?.cancel(); throw Error('OFFICIAL_DOWNLOAD_SIZE_LIMIT');
      }
      if (response.headers.get('content-encoding') && response.headers.get('content-encoding') !== 'identity') {
        await response.body?.cancel(); throw Error('UNEXPECTED_OFFICIAL_CONTENT_ENCODING');
      }
      body = response.body;
      const reader = body?.getReader(); let total = 0;
      const chunks = (async function* () {
        try {
          if (!reader) throw Error('EMPTY_OFFICIAL_DOWNLOAD');
          for (;;) {
            controller.signal.throwIfAborted(); const value = await reader.read();
            if (value.done) break;
            resetIdle(); total += value.value.byteLength;
            if (total > maximum) throw Error('OFFICIAL_DOWNLOAD_SIZE_LIMIT');
            yield value.value;
          }
          if (declared && total !== Number(declared)) throw Error('OFFICIAL_DOWNLOAD_LENGTH_MISMATCH');
        } finally { await reader?.cancel().catch(() => undefined); reader?.releaseLock(); }
      })();
      return await consume(chunks);
    }
    throw Error('OFFICIAL_DOWNLOAD_REDIRECT_LIMIT');
  } finally { clearTimeout(timeout); clearTimeout(idle); signal?.removeEventListener('abort', cancel); controller.abort(); }
}

async function json(url: string, signal?: AbortSignal, fetchImpl?: Fetch): Promise<Record<string, unknown>> {
  return consumeOfficial(url, apiOrigins, 1024 * 1024, 60_000, async chunks => {
    const buffers: Buffer[] = []; for await (const chunk of chunks) buffers.push(Buffer.from(chunk));
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('INVALID_OFFICIAL_RELEASE_RESPONSE');
    return value;
  }, signal, fetchImpl);
}

async function resolveRelease(endpoint: string, signal?: AbortSignal, fetchImpl?: Fetch): Promise<OfficialHermesRelease> {
  const release = await json(endpoint, signal, fetchImpl);
  if (release.draft !== false || release.prerelease !== false) throw Error('OFFICIAL_RELEASE_NOT_STABLE');
  const tagName = typeof release.tag_name === 'string' ? release.tag_name : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(tagName)) throw Error('INVALID_OFFICIAL_RELEASE_TAG');
  const name = typeof release.name === 'string' ? release.name : '';
  const body = typeof release.body === 'string' ? release.body : '';
  const versions = `${name}\n${body}`.matchAll(/\bv?(\d{1,3}\.\d+\.\d+)\b/g);
  const version = [...versions].map(match => match[1]).find(value => Number(value.split('.')[0]) < 1000);
  if (!version) throw Error('INVALID_OFFICIAL_RELEASE_VERSION');
  const commit = await json(`${API}/commits/${encodeURIComponent(tagName)}`, signal, fetchImpl);
  if (typeof commit.sha !== 'string' || !/^[a-f0-9]{40}$/.test(commit.sha)) throw Error('INVALID_OFFICIAL_RELEASE_COMMIT');
  const result = Object.freeze({ version, sha: commit.sha, tagName }) as OfficialHermesRelease;
  admitted.add(result); return result;
}

export function fetchOfficialHermesRelease(signal?: AbortSignal, fetchImpl?: Fetch): Promise<OfficialHermesRelease> {
  return resolveRelease(`${API}/releases/latest`, signal, fetchImpl);
}

/** Repair re-resolves the exact official tag recorded by local admission, and
 * refuses a moved/deleted tag instead of silently upgrading an installed copy. */
export async function fetchOfficialHermesReleaseAt(identity: { version: string; sha: string; tagName: string }, signal?: AbortSignal, fetchImpl?: Fetch): Promise<OfficialHermesRelease> {
  if (!identity || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(identity.tagName)
    || !/^[a-f0-9]{40}$/.test(identity.sha) || !/^\d+\.\d+\.\d+$/.test(identity.version)) throw Error('INVALID_OFFICIAL_RELEASE_IDENTITY');
  const release = await resolveRelease(`${API}/releases/tags/${encodeURIComponent(identity.tagName)}`, signal, fetchImpl);
  if (release.tagName !== identity.tagName || release.sha !== identity.sha || release.version !== identity.version) throw Error('OFFICIAL_RELEASE_IDENTITY_CHANGED');
  return release;
}

export async function downloadOfficialHermesSource(release: OfficialHermesRelease, destination: string, signal?: AbortSignal,
  onProgress?: (bytes: number, total?: number) => void, fetchImpl?: Fetch): Promise<string> {
  assertOfficialHermesRelease(release);
  const handle = await fs.open(destination, 'wx', 0o600); let completed = false;
  try {
    const digest = createHash('sha256'); let bytes = 0;
    await consumeOfficial(`https://github.com/NousResearch/hermes-agent/archive/${release.sha}.zip`, sourceOrigins, 160 * 1024 ** 2, 10 * 60_000,
      async chunks => { for await (const chunk of chunks) {
        let offset = 0; while (offset < chunk.byteLength) { const written = await handle.write(chunk, offset, chunk.byteLength - offset); offset += written.bytesWritten; }
        digest.update(chunk); bytes += chunk.byteLength; onProgress?.(bytes);
      } }, signal, fetchImpl);
    completed = true; return digest.digest('hex');
  } finally { await handle.close(); if (!completed) await fs.unlink(destination).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
