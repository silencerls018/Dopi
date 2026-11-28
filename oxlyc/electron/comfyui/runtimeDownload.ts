import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import * as tar from 'tar';
import type { RuntimeArtifact } from './runtimeContract';

export async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function downloadArtifact(artifact: RuntimeArtifact, directory: string, signal: AbortSignal, progress: (received: number) => void): Promise<string> {
  fs.mkdirSync(directory, { recursive: true });
  const final = path.join(directory, artifact.sha256 + '.tar.gz'), partial = final + '.part';
  if (fs.existsSync(final) && fs.statSync(final).size === artifact.bytes && await sha256File(final) === artifact.sha256) return final;
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    signal.throwIfAborted();
    const idle = new AbortController();
    let timer = setTimeout(() => idle.abort(new Error('下载连接超时，请检查网络后重试')), 45_000);
    const reset = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(new Error('下载停滞，已保留断点')), 45_000); };
    try {
      let offset = fs.existsSync(partial) ? fs.statSync(partial).size : 0;
      if (offset > artifact.bytes) { fs.truncateSync(partial); offset = 0; }
      if (offset < artifact.bytes) {
        const response = await fetch(artifact.url, { headers: offset ? { Range: `bytes=${offset}-` } : {}, signal: AbortSignal.any([signal, idle.signal]) });
        if (!response.ok || !response.body) throw new Error(`下载失败：HTTP ${response.status}`);
        if (offset && response.status === 206) {
          const range = response.headers.get('content-range');
          if (!range?.startsWith(`bytes ${offset}-`) || !range.endsWith(`/${artifact.bytes}`)) throw new Error('下载服务器返回了不匹配的断点范围');
        } else if (response.status === 200) offset = 0;
        else if (response.status !== 206 || offset) throw new Error('不支持的下载响应');
        let received = offset;
        const meter = new Transform({ transform(chunk: Buffer, _encoding, done) {
          received += chunk.length; reset();
          if (received > artifact.bytes) return done(new Error('下载大小超出固定版本清单'));
          progress(received); done(null, chunk);
        } });
        await pipeline(Readable.fromWeb(response.body as never), meter, fs.createWriteStream(partial, { flags: offset ? 'a' : 'w' }), { signal: AbortSignal.any([signal, idle.signal]) });
      }
      clearTimeout(timer);
      signal.throwIfAborted();
      if (fs.statSync(partial).size !== artifact.bytes) throw new Error('下载尚未完成，已保留断点');
      if (await sha256File(partial) !== artifact.sha256) {
        fs.renameSync(partial, partial + '.invalid-' + Date.now());
        throw new Error('SHA-256 校验失败，损坏文件已隔离，请重试');
      }
      signal.throwIfAborted();
      fs.renameSync(partial, final); return final;
    } catch (error) { last = error; if (signal.aborted) throw error; }
    finally { clearTimeout(timer); }
  }
  throw last;
}
export async function extractArtifact(file: string, destination: string, maxBytes: number, signal: AbortSignal): Promise<void> {
  fs.mkdirSync(destination, { recursive: true });
  let total = 0, rejected: Error | undefined;
  // Hash-pinned archives only. Reject links and traversal even if a future manifest is incorrect.
  const unpack = tar.x({ cwd: destination, strict: true, preservePaths: false,
    filter: (name, entry) => {
      if (signal.aborted || rejected) return false;
      const parts = name.replace(/\\/g, '/').split('/');
      if (name.startsWith('/') || parts.includes('..') || parts.some(part => part.includes(':')) || !('type' in entry) || !['File', 'Directory', 'OldFile'].includes(entry.type)) {
        rejected = new Error('安装包包含不安全的路径或链接'); return false;
      }
      total += entry.size || 0;
      if (total > maxBytes) { rejected = new Error('安装包展开大小超出限制'); return false; }
      return true;
    },
  });
  await pipeline(fs.createReadStream(file), unpack, { signal });
  if (rejected) throw rejected;
  signal.throwIfAborted();
}
