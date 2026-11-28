import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { NativeMediaKind, NativeMediaProvider } from './contract';
import { antigravityImageReceipts } from './antigravityReceipts';

export function mediaFileKind(file: string): NativeMediaKind | null {
  const fd = fs.openSync(file, 'r');
  try {
    const bytes = Buffer.alloc(16); fs.readSync(fd, bytes, 0, 16, 0);
    if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || bytes[0] === 0xff && bytes[1] === 0xd8
      || bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image';
    if (bytes.toString('ascii', 4, 8) === 'ftyp' || bytes.subarray(0, 4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]))) return 'video';
    return null;
  } finally { fs.closeSync(fd); }
}
const within = (root: string, file: string) => { const relative = path.relative(root, file); return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative); };
export function mediaArtifactPaths(input: { provider: NativeMediaProvider; kind: NativeMediaKind; workDir: string;
  sessionId: string; startedAt: number; toolOutput: string; references: string[] }): string[] {
  const candidates = new Set<string>();
  const outputDir = path.join(input.workDir, 'output');
  const scan = (dir: string, depth = 0) => {
    if (depth > 3 || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).slice(0, 100)) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) scan(file, depth + 1); else candidates.add(file);
    }
  };
  scan(outputDir);
  if (input.provider === 'qoder') scan(path.join(input.workDir, input.kind === 'video' ? 'vibe_videos' : 'vibe_images'));
  // Only paths from actual native media tool results, never the assistant's final claims.
  const strings: string[] = [input.toolOutput];
  const visit = (value: unknown, depth = 0) => {
    if (depth > 8) return;
    if (typeof value === 'string') { strings.push(value); try { visit(JSON.parse(value), depth + 1); } catch { /* plain tool text */ } }
    else if (Array.isArray(value)) value.forEach(v => visit(v, depth + 1));
    else if (value && typeof value === 'object') {
      const children = (value as { nativeImageChildren?: unknown }).nativeImageChildren;
      if (input.provider === 'antigravity' && Array.isArray(children)) antigravityImageReceipts(children).forEach(file => candidates.add(file));
      Object.values(value).forEach(v => visit(v, depth + 1));
    }
  };
  for (const line of input.toolOutput.split('\n')) try { visit(JSON.parse(line)); } catch { /* plain tool text */ }
  for (const text of strings) for (const match of text.matchAll(/(?:[A-Za-z]:[\\/]|\/(?:tmp|var|home|Users)\/)[^\r\n<>"`]*?\.(?:png|jpe?g|webp|mp4|webm)(?=[\s"'`),\]}]|$)/gi)) {
    candidates.add(match[0].replace(/\\\\/g, '\\'));
  }
  const nativeRoot = path.join(os.homedir(), input.provider === 'antigravity' ? '.gemini' : `.${input.provider}`);
  return [...candidates].filter(file => {
    try {
      const real = fs.realpathSync(file);
      if (!within(fs.realpathSync(input.workDir), real) && !(within(nativeRoot, real) && !!input.sessionId &&
        (real.includes(input.sessionId) || /[\\/]vibe_(images|videos)[\\/]/.test(real)))) return false;
      if (input.references.some(ref => fs.realpathSync(ref) === real)) return false;
      const stat = fs.statSync(real);
      return stat.isFile() && stat.size > 32 && stat.size <= 500 * 1024 * 1024 && stat.mtimeMs >= input.startedAt - 1000 && mediaFileKind(real) === input.kind;
    } catch { return false; }
  });
}
