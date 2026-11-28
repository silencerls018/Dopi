import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, expect, it } from 'vitest';
import { mediaArtifactPaths, mediaFileKind } from './artifacts';
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
it('imports only new verified media files and excludes references and forged extensions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-media-test-')); dirs.push(dir);
  fs.mkdirSync(path.join(dir, 'output'));
  const good = path.join(dir, 'output', 'boat.png'), fake = path.join(dir, 'output', 'fake.png'), ref = path.join(dir, 'reference.png');
  const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(100)]);
  fs.writeFileSync(good, png); fs.writeFileSync(ref, png); fs.writeFileSync(fake, 'text is not an image'.repeat(5));
  expect(mediaFileKind(good)).toBe('image'); expect(mediaFileKind(fake)).toBeNull();
  expect(mediaArtifactPaths({ provider: 'qoder', kind: 'image', workDir: dir, sessionId: 'test', startedAt: Date.now() - 100, toolOutput: ref, references: [ref] })).toEqual([good]);
  expect(mediaArtifactPaths({ provider: 'qoder', kind: 'video', workDir: dir, sessionId: 'test', startedAt: Date.now() - 100, toolOutput: good, references: [] })).toEqual([]);
  fs.utimesSync(good, new Date(0), new Date(0));
  expect(mediaArtifactPaths({ provider: 'qoder', kind: 'image', workDir: dir, sessionId: 'test', startedAt: Date.now(), toolOutput: good, references: [] })).toEqual([]);
});
