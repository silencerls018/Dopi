import { afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assertOfficialHermesRelease, downloadOfficialHermesSource, fetchOfficialHermesRelease, fetchOfficialHermesReleaseAt } from './officialRelease';

const sha = 'a'.repeat(40);
const release = { tag_name: 'v0.22.6', name: 'Hermes v0.22.6', draft: false, prerelease: false, body: '' };
const roots: string[] = [];
afterEach(async () => { vi.unstubAllEnvs(); for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true }); });
function api(replies: unknown[] = [release, { sha }]) {
  return vi.fn(async () => {
    const reply = replies.shift();
    return reply instanceof Response ? reply : new Response(JSON.stringify(reply), { status: 200 });
  });
}
async function destination() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'official-source-test-')); roots.push(root); return path.join(root, 'source.zip');
}

describe('official source acquisition', () => {
  it('resolves the official release to an immutable commit and admits only the original main-process object', async () => {
    const transport = api(), result = await fetchOfficialHermesRelease(undefined, transport as typeof fetch);
    expect(result).toEqual({ version: '0.22.6', sha, tagName: 'v0.22.6' });
    expect(() => assertOfficialHermesRelease(result)).not.toThrow();
    expect(() => assertOfficialHermesRelease({ ...result })).toThrow('OFFICIAL_RELEASE_NOT_VERIFIED');
    expect(transport.mock.calls[0][0]).toBe('https://api.github.com/repos/NousResearch/hermes-agent/releases/latest');
    expect(transport.mock.calls[1][0]).toBe('https://api.github.com/repos/NousResearch/hermes-agent/commits/v0.22.6');
    for (const [, init] of transport.mock.calls) {
      expect(init).toMatchObject({ redirect: 'manual', credentials: 'omit', cache: 'no-store' });
      expect(JSON.stringify(init.headers)).not.toMatch(/authorization|cookie/i);
    }
  });
  it('repairs the fixed installed identity and rejects a tag moved to another commit', async () => {
    const transport = api(), identity = { version: '0.22.6', sha, tagName: 'v0.22.6' };
    await expect(fetchOfficialHermesReleaseAt(identity, undefined, transport as typeof fetch)).resolves.toEqual(identity);
    expect(transport.mock.calls[0][0]).toContain('/releases/tags/v0.22.6');
    await expect(fetchOfficialHermesReleaseAt(identity, undefined, api([release, { sha: 'b'.repeat(40) }]) as typeof fetch))
      .rejects.toThrow('OFFICIAL_RELEASE_IDENTITY_CHANGED');
  });
  it.each([
    [{ ...release, prerelease: true }, 'OFFICIAL_RELEASE_NOT_STABLE'],
    [{ ...release, tag_name: '../main' }, 'INVALID_OFFICIAL_RELEASE_TAG'],
    [{ ...release, name: 'unnumbered', body: '' }, 'INVALID_OFFICIAL_RELEASE_VERSION'],
  ])('rejects an invalid official response before requesting source', async (response, error) => {
    const transport = api([response]);
    await expect(fetchOfficialHermesRelease(undefined, transport as typeof fetch)).rejects.toThrow(String(error));
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('rejects untrusted redirects before contacting them', async () => {
    const transport = api([new Response('', { status: 302, headers: { location: 'https://api.github.com.evil.test/payload' } })]);
    await expect(fetchOfficialHermesRelease(undefined, transport as typeof fetch)).rejects.toThrow('UNTRUSTED_OFFICIAL_DOWNLOAD_URL');
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('streams only the fixed commit archive through allowed redirects and hashes actual bytes', async () => {
    const target = await fetchOfficialHermesRelease(undefined, api() as typeof fetch), file = await destination();
    const data = 'not executed; test archive bytes';
    const transport = api([new Response('', { status: 302, headers: { location: `https://codeload.github.com/NousResearch/hermes-agent/zip/${sha}` } }), new Response(data)]);
    const digest = await downloadOfficialHermesSource(target, file, undefined, undefined, transport as typeof fetch);
    expect(digest).toBe(createHash('sha256').update(data).digest('hex'));
    expect(await fs.readFile(file, 'utf8')).toBe(data);
    expect(transport.mock.calls[0][0]).toBe(`https://github.com/NousResearch/hermes-agent/archive/${sha}.zip`);
  });
  it('refuses forged source targets and preserves an existing download destination', async () => {
    const target = await fetchOfficialHermesRelease(undefined, api() as typeof fetch), file = await destination(), transport = api();
    await expect(downloadOfficialHermesSource({ ...target }, file, undefined, undefined, transport as typeof fetch)).rejects.toThrow('OFFICIAL_RELEASE_NOT_VERIFIED');
    await fs.writeFile(file, 'keep');
    await expect(downloadOfficialHermesSource(target, file, undefined, undefined, transport as typeof fetch)).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await fs.readFile(file, 'utf8')).toBe('keep'); expect(transport).not.toHaveBeenCalled();
  });
  it.each([
    [{ 'content-length': String(161 * 1024 ** 2) }, 'OFFICIAL_DOWNLOAD_SIZE_LIMIT'],
    [{ 'content-length': '40' }, 'OFFICIAL_DOWNLOAD_LENGTH_MISMATCH'],
    [{ 'content-encoding': 'gzip' }, 'UNEXPECTED_OFFICIAL_CONTENT_ENCODING'],
  ])('cleans a failed exclusive download on invalid transport metadata', async (headers, error) => {
    const target = await fetchOfficialHermesRelease(undefined, api() as typeof fetch), file = await destination();
    await expect(downloadOfficialHermesSource(target, file, undefined, undefined, api([new Response('abc', { headers })]) as typeof fetch)).rejects.toThrow(error);
    await expect(fs.stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('propagates cancellation and removes partial archive bytes', async () => {
    const target = await fetchOfficialHermesRelease(undefined, api() as typeof fetch), file = await destination();
    const controller = new AbortController();
    const transport = api([new Response(new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array([1, 2])); } }))]);
    await expect(downloadOfficialHermesSource(target, file, controller.signal,
      () => controller.abort(Error('cancelled by test')), transport as typeof fetch)).rejects.toThrow('cancelled by test');
    await expect(fs.stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
