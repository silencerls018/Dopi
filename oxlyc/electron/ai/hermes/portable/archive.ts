import { constants, createWriteStream, promises as fs } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Transform, type TransformCallback, type Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { Header, Parser, Pax, type ReadEntry } from 'tar';
import { hasOfficialWebapp } from '../webappAssets';
import { runtimeCleanupError } from './diagnostics';
import { assertVerifiedRelease, fail, limitsFor, PortableRuntimeError, releaseDirectories, safeRelativePath,
  type PortableLimits, type VerifiedRelease } from './manifest';

export class MeasuredBytes extends Transform {
  private readonly hash = createHash('sha256');
  count = 0;
  constructor(readonly expectedSize: number, readonly expectedHash: string, readonly onProgress?: (bytes: number) => void) { super(); }
  _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.count += chunk.length;
    if (this.count > this.expectedSize) return done(new PortableRuntimeError('ARCHIVE_SIZE_MISMATCH'));
    this.hash.update(chunk); this.onProgress?.(this.count); done(null, chunk);
  }
  _flush(done: TransformCallback): void {
    if (this.count !== this.expectedSize) return done(new PortableRuntimeError('ARCHIVE_SIZE_MISMATCH'));
    if (this.hash.digest('hex') !== this.expectedHash) return done(new PortableRuntimeError('ARCHIVE_HASH_MISMATCH'));
    done();
  }
}
export async function assertSafeAncestors(target: string, includeTarget = true): Promise<void> {
  const full = path.resolve(target), root = path.parse(full).root;
  const parts = full.slice(root.length).split(path.sep).filter(Boolean);
  let current = root; const ancestors: string[] = [];
  for (let n = 0; n < parts.length - (includeTarget ? 0 : 1); n++) {
    current = path.join(current, parts[n]); ancestors.push(current);
  }
  // Bound only this check's read-only queries. Never cache a verified ancestor,
  // and settle the whole batch before returning or permitting a filesystem write.
  for (let offset = 0; offset < ancestors.length; offset += 4) {
    const results = await Promise.allSettled(ancestors.slice(offset, offset + 4).map(async ancestor => {
      let info; try { info = await fs.lstat(ancestor); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
      if (!info.isDirectory() || info.isSymbolicLink()) fail('UNSAFE_DESTINATION', ancestor);
    }));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
}

/** Extra framing validation around tar's parser: no truncated terminator, ignored
 * types, raw Windows aliases, or hidden second archive after the end markers. */
class StrictTarFrames extends Transform {
  private buffer = Buffer.alloc(0);
  private bodyBlocks = 0;
  private zeros = 0;
  private ended = false;
  private total = 0;
  private headers = 0;
  private metadata: Buffer[] | undefined;
  private metadataSize = 0;
  private extended: Pax | undefined;
  constructor(private readonly maximum: number, private readonly maxHeaders: number) { super(); }
  _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    try {
      this.total += chunk.length;
      if (this.total > this.maximum) fail('TAR_EXPANSION_LIMIT');
      const data = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
      let offset = 0;
      for (; offset + 512 <= data.length; offset += 512) {
        const block = data.subarray(offset, offset + 512);
        if (this.bodyBlocks) {
          this.bodyBlocks--;
          if (this.metadata) {
            this.metadata.push(block);
            if (!this.bodyBlocks) {
              const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(this.metadata).subarray(0, this.metadataSize));
              validatePax(raw); this.extended = Pax.parse(raw); this.metadata = undefined;
            }
          }
          continue;
        }
        const isZero = block.every(byte => byte === 0);
        if (this.ended) { if (!isZero) fail('TAR_TRAILING_DATA'); continue; }
        if (isZero) { if (++this.zeros === 2) this.ended = true; continue; }
        if (this.zeros) fail('INVALID_TAR_TERMINATOR');
        if (++this.headers > this.maxHeaders) fail('TAR_MEMBER_LIMIT');
        const rawHeader = new Header(block), extended = this.extended;
        const header = new Header(block, 0, extended);
        this.extended = undefined;
        if (!header.cksumValid || !Number.isSafeInteger(header.size) || (header.size ?? -1) < 0) fail('INVALID_TAR_HEADER');
        if (!['File', 'OldFile', 'Directory', 'ExtendedHeader'].includes(header.type)) fail('UNSUPPORTED_TAR_MEMBER', header.type);
        if (header.linkpath) fail('UNSUPPORTED_TAR_MEMBER', 'link');
        if (header.type === 'ExtendedHeader') {
          if ((header.size ?? 0) > 16384 || !header.size) fail('TAR_METADATA_LIMIT');
          this.metadata = []; this.metadataSize = header.size;
        } else {
          // Python's PAX writer truncates its redundant 100-byte name field.
          // That placeholder may end in a dot/space; only an admitted PAX path
          // replaces it. With no path override retain every raw Windows check.
          const effective = extended?.path !== undefined ? header.path : rawHeader.path;
          const name = header.type === 'Directory' ? effective?.replace(/\/$/, '') : effective;
          if (!safeRelativePath(name)) fail('UNSAFE_ARCHIVE_PATH', String(effective));
          if (header.type === 'Directory' && header.size !== 0) fail('INVALID_TAR_DIRECTORY');
        }
        this.bodyBlocks = Math.ceil((header.size ?? 0) / 512);
      }
      this.buffer = Buffer.from(data.subarray(offset));
      done(null, chunk);
    } catch (error) { done(error as Error); }
  }
  _flush(done: TransformCallback): void {
    if (!this.ended || this.bodyBlocks || this.buffer.length) return done(new PortableRuntimeError('TRUNCATED_TAR'));
    done();
  }
}

function validatePax(raw: string): void {
  const bytes = Buffer.from(raw, 'utf8'); let offset = 0;
  while (offset < bytes.length) {
    const space = bytes.indexOf(32, offset);
    if (space < 0 || space - offset > 8) fail('INVALID_TAR_METADATA');
    const digits = bytes.subarray(offset, space).toString('ascii');
    if (!/^[1-9]\d*$/.test(digits)) fail('INVALID_TAR_METADATA');
    const size = Number(digits), end = offset + size;
    if (end > bytes.length || end <= space + 2 || bytes[end - 1] !== 10) fail('INVALID_TAR_METADATA');
    const record = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(space + 1, end - 1));
    const eq = record.indexOf('=');
    if (eq < 1) fail('INVALID_TAR_METADATA');
    const key = record.slice(0, eq), value = record.slice(eq + 1);
    // Python pack_runtime.py emits PAX only for paths/large file sizes.
    if (key === 'path') { if (!safeRelativePath(value)) fail('UNSAFE_ARCHIVE_PATH', value); }
    else if (key === 'size') { if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) fail('INVALID_TAR_METADATA'); }
    else fail('UNSUPPORTED_TAR_METADATA', key);
    offset = end;
  }
}

async function hashFile(file: string, expectedSize: number, expectedHash: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    signal?.throwIfAborted();
    const info = await handle.stat();
    signal?.throwIfAborted();
    if (!info.isFile() || info.size !== expectedSize) fail('PAYLOAD_FILE_SIZE_MISMATCH', file);
    const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(Math.max(1, Math.min(64 * 1024, expectedSize)));
    let position = 0;
    // Promise reads avoid constructing a ReadStream with an already-aborted
    // signal after open/stat, which can emit an error outside its iterator.
    for (;;) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      signal?.throwIfAborted();
      if (!bytesRead) break;
      position += bytesRead;
      if (position > expectedSize) fail('PAYLOAD_FILE_SIZE_MISMATCH', file);
      hash.update(buffer.subarray(0, bytesRead));
    }
    if (position !== expectedSize) fail('PAYLOAD_FILE_SIZE_MISMATCH', file);
    signal?.throwIfAborted();
    if (hash.digest('hex') !== expectedHash) fail('PAYLOAD_FILE_HASH_MISMATCH', file);
  } catch (failure) {
    try { await handle.close(); }
    catch (error) { throw runtimeCleanupError('RUNTIME_FILE_CHECK_CLOSE_FAILED', failure, error); }
    throw failure;
  }
  await handle.close();
}
export async function verifyRuntimeInventory(root: string, release: VerifiedRelease, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  assertVerifiedRelease(release); await assertSafeAncestors(root);
  const directories = releaseDirectories(release.files), seen = new Set<string>();
  const files: { full: string; size: number; sha256: string }[] = [];
  async function visit(folder: string, prefix = ''): Promise<void> {
    signal?.throwIfAborted();
    for (const item of await fs.readdir(folder)) {
      signal?.throwIfAborted();
      const relative = prefix + item, full = path.join(folder, item), info = await fs.lstat(full);
      if (!safeRelativePath(relative) || info.isSymbolicLink()) fail('UNSAFE_PAYLOAD_MEMBER', relative);
      if (info.isDirectory()) {
        if (!directories.has(relative)) fail('UNKNOWN_PAYLOAD_MEMBER', relative);
        await visit(full, relative + '/');
      } else if (info.isFile()) {
        const expected = Object.hasOwn(release.files, relative) && release.files[relative];
        if (!expected) fail('UNKNOWN_PAYLOAD_MEMBER', relative);
        files.push({ full, ...expected }); seen.add(relative);
      } else fail('UNSUPPORTED_PAYLOAD_MEMBER', relative);
    }
  }
  await visit(path.resolve(root));
  if (seen.size !== Object.keys(release.files).length) fail('MISSING_PAYLOAD_MEMBER');
  // A full Windows runtime contains tens of thousands of small files. Bound
  // parallel reads to four so verification does not serialize every disk wait
  // or exhaust file handles. All readers settle before failure is returned.
  let next = 0; const failures: unknown[] = [];
  await Promise.all(Array.from({ length: Math.min(4, files.length) }, async () => {
    while (next < files.length && !failures.length) {
      const file = files[next++];
      try { signal?.throwIfAborted(); await hashFile(file.full, file.size, file.sha256, signal); }
      catch (error) { if (!failures.includes(error)) failures.push(error); }
    }
  }));
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, 'RUNTIME_INVENTORY_VERIFICATION_FAILED', { cause: failures[0] });
  signal?.throwIfAborted();
  const stamp = JSON.parse(await fs.readFile(path.join(root, release.runtime.desktop, 'oxlyc-build.json'), 'utf8'));
  if (stamp.version !== release.hermes.version || stamp.sha !== release.hermes.sha) fail('DESKTOP_VERSION_MISMATCH');
  if (Number(stamp.version.split('.')[0]) >= 1 && !hasOfficialWebapp(path.join(root, release.runtime.desktop))) fail('MISSING_OFFICIAL_WEBAPP');
  signal?.throwIfAborted();
}

export type ExtractOptions = { destination: string; signal?: AbortSignal; limits?: Partial<PortableLimits> };
/** Destination must not exist. Failure removes only this newly created directory. */
export async function extractReleaseArchive(archivePath: string, release: VerifiedRelease, options: ExtractOptions): Promise<string> {
  assertVerifiedRelease(release);
  const limits = limitsFor(options.limits), destination = path.resolve(options.destination);
  if (release.archive.size > limits.maxArchiveBytes || release.archive.unpackedSize > limits.maxUnpackedBytes) fail('ARCHIVE_SIZE_LIMIT');
  await assertSafeAncestors(destination, false); await assertSafeAncestors(archivePath, false);
  const sourceInfo = await fs.lstat(archivePath);
  if (!sourceInfo.isFile() || sourceInfo.isSymbolicLink() || sourceInfo.size !== release.archive.size) fail('ARCHIVE_SIZE_MISMATCH');
  await fs.mkdir(path.dirname(destination), { recursive: true }); await assertSafeAncestors(destination, false);
  await fs.mkdir(destination, { mode: 0o700 }); // EEXIST is deliberately an error; never merge.
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(options.signal?.reason);
  options.signal?.addEventListener('abort', forwardAbort, { once: true });
  if (options.signal?.aborted) forwardAbort();
  const directories = releaseDirectories(release.files), seen = new Set<string>(), seenDirectories = new Set<string>();
  const jobs: Promise<void>[] = [];
  let firstError: Error | undefined, expanded = 0;
  const parser = new Parser({ strict: true, maxMetaEntrySize: 16384 });
  function stop(error: Error): void { if (!firstError) { firstError = error; controller.abort(error); parser.abort(error); } }
  parser.on('error', error => { firstError ||= error; });
  parser.on('ignoredEntry', () => stop(new PortableRuntimeError('UNSUPPORTED_TAR_MEMBER')));
  parser.on('meta', raw => { try { validatePax(raw); } catch (error) { stop(error as Error); } });
  async function consume(entry: ReadEntry): Promise<void> {
    controller.signal.throwIfAborted();
    const relative = entry.type === 'Directory' ? entry.path.replace(/\/$/, '') : entry.path;
    if (!safeRelativePath(relative) || entry.linkpath) fail('UNSAFE_ARCHIVE_PATH', relative);
    if (entry.type === 'Directory') {
      if (entry.size !== 0 || !directories.has(relative) || seenDirectories.has(relative)) fail('UNKNOWN_ARCHIVE_MEMBER', relative);
      seenDirectories.add(relative); entry.resume(); return;
    }
    if (!['File', 'OldFile'].includes(entry.type)) fail('UNSUPPORTED_TAR_MEMBER', entry.type);
    const expected = Object.hasOwn(release.files, relative) && release.files[relative];
    if (!expected || seen.has(relative)) fail('UNKNOWN_ARCHIVE_MEMBER', relative);
    if (entry.size !== expected.size) fail('PAYLOAD_FILE_SIZE_MISMATCH', relative);
    expanded += entry.size;
    if (expanded > release.archive.unpackedSize || expanded > limits.maxUnpackedBytes) fail('UNPACKED_SIZE_LIMIT');
    seen.add(relative);
    const target = path.join(destination, ...relative.split('/'));
    await assertSafeAncestors(target, false); controller.signal.throwIfAborted();
    await fs.mkdir(path.dirname(target), { recursive: true }); controller.signal.throwIfAborted();
    await assertSafeAncestors(target, false); controller.signal.throwIfAborted();
    const output = createWriteStream(target, { flags: 'wx', mode: 0o600 });
    await pipeline(entry as unknown as Readable, new MeasuredBytes(expected.size, expected.sha256), output, { signal: controller.signal });
  }
  parser.on('entry', (entry: ReadEntry) => {
    // tar can release buffered empty entries as earlier writers settle. Once
    // aborted, don't enqueue new filesystem jobs behind cleanup's snapshot.
    if (controller.signal.aborted) { entry.resume(); return; }
    const job = consume(entry).catch(error => { stop(error); }); jobs.push(job);
  });
  let input: FileHandle | undefined;
  try {
    input = await fs.open(archivePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    await pipeline(input.createReadStream({ autoClose: true }),
      new MeasuredBytes(release.archive.size, release.archive.sha256), createGunzip(),
      new StrictTarFrames(release.archive.unpackedSize + limits.maxTarOverheadBytes, Object.keys(release.files).length * 3 + directories.size),
      parser as unknown as Writable, { signal: controller.signal });
    await Promise.all(jobs);
    if (firstError) throw firstError;
    if (seen.size !== Object.keys(release.files).length || expanded !== release.archive.unpackedSize) fail('MISSING_PAYLOAD_MEMBER');
    await verifyRuntimeInventory(destination, release, controller.signal);
    return destination;
  } catch (error) {
    controller.abort(error); await Promise.allSettled(jobs);
    await assertSafeAncestors(destination, false);
    const info = await fs.lstat(destination).catch(() => null);
    if (info?.isDirectory() && !info.isSymbolicLink()) await fs.rm(destination, { recursive: true, force: true });
    throw firstError || error;
  } finally { await input?.close(); options.signal?.removeEventListener('abort', forwardAbort); }
}
