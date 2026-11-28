import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Header } from 'tar';
import { downloadArtifact, extractArtifact } from './runtimeDownload';

const roots: string[] = [], servers: http.Server[] = [];
const root = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-download-')); roots.push(dir); return dir; };
afterEach(async () => { for (const server of servers.splice(0)) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); } for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler); servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/bundle`;
}
describe('independent runtime downloads', () => {
  it('resumes an interrupted archive at the correct byte and verifies its digest', async () => {
    const data = Buffer.from('a complete pinned runtime archive'), sha256 = crypto.createHash('sha256').update(data).digest('hex'), dir = root();
    fs.writeFileSync(path.join(dir, sha256 + '.tar.gz.part'), data.subarray(0, 12));
    let range: string | undefined;
    const url = await serve((req, res) => { range = req.headers.range; res.writeHead(206, { 'Content-Range': `bytes 12-${data.length - 1}/${data.length}` }); res.end(data.subarray(12)); });
    const file = await downloadArtifact({ url, bytes: data.length, sha256 }, dir, new AbortController().signal, () => {});
    expect(range).toBe('bytes=12-'); expect(fs.readFileSync(file)).toEqual(data);
  });
  it('restarts safely if the server ignores Range, without appending duplicate bytes', async () => {
    const data = Buffer.from('archive'), sha256 = crypto.createHash('sha256').update(data).digest('hex'), dir = root();
    fs.writeFileSync(path.join(dir, sha256 + '.tar.gz.part'), data.subarray(0, 3));
    const url = await serve((_req, res) => res.end(data));
    const file = await downloadArtifact({ url, bytes: data.length, sha256 }, dir, new AbortController().signal, () => {});
    expect(fs.readFileSync(file)).toEqual(data);
  });
  it('quarantines corrupt bytes and never exposes a usable archive', async () => {
    const dir = root(), sha256 = '0'.repeat(64), url = await serve((_req, res) => res.end('bad'));
    await expect(downloadArtifact({ url, bytes: 3, sha256 }, dir, new AbortController().signal, () => {})).rejects.toThrow('SHA-256');
    expect(fs.existsSync(path.join(dir, sha256 + '.tar.gz'))).toBe(false);
    expect(fs.readdirSync(dir).some(name => name.includes('.invalid-'))).toBe(true);
  });
  it('cancels a stalled download and retains the partial file for resuming', async () => {
    const dir = root(), controller = new AbortController();
    const url = await serve((_req, res) => { res.writeHead(200); res.write('part'); });
    await expect(downloadArtifact({ url, bytes: 100, sha256: '1'.repeat(64) }, dir, controller.signal, () => controller.abort())).rejects.toThrow();
    expect(fs.existsSync(path.join(dir, '1'.repeat(64) + '.tar.gz'))).toBe(false);
  });
  it.each(['../escape.txt', 'C:/outside.txt', 'python/link'])('rejects unsafe archive entry %s', async name => {
    const dir = root(), file = path.join(dir, 'unsafe.tar.gz'), output = path.join(dir, 'unpacked');
    const header = new Header({ path: name, type: name.endsWith('link') ? 'SymbolicLink' : 'File', linkpath: name.endsWith('link') ? '../outside' : undefined, mode: 0o644, size: 0 });
    header.encode(); fs.writeFileSync(file, gzipSync(Buffer.concat([header.block!, Buffer.alloc(1024)])));
    await expect(extractArtifact(file, output, 1024, new AbortController().signal)).rejects.toThrow('不安全');
    expect(fs.existsSync(path.join(dir, 'escape.txt'))).toBe(false);
  });
});
