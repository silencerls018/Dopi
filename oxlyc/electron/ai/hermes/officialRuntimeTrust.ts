import { constants, promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SafeStorage } from 'electron';
import { assertSafeAncestors } from './portable/archive';
import { fail, safeRelativePath, type ReleaseData } from './portable/manifest';
import { hasOfficialWebapp } from './webappAssets';

export type OfficialReleaseIdentity = { version: string; sha: string; tagName: string };
export type OfficialVerifiedRelease = Readonly<{
  releaseId: string; hermes: Readonly<{ version: string; sha: string }>; tagName: string;
  runtime: Readonly<ReleaseData['runtime']>; distribution: 'official'; root: string; slot: string;
}>;
export type OfficialInstalledRuntime = Readonly<{ root: string; slot: string; release: OfficialVerifiedRelease }>;
const admissions = new WeakSet<object>();
export function assertOfficialVerifiedRelease(value: unknown): asserts value is OfficialVerifiedRelease {
  if (!value || typeof value !== 'object' || !admissions.has(value)) fail('OFFICIAL_RUNTIME_NOT_VERIFIED');
}

type Storage = Pick<SafeStorage, 'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'>
  & Partial<Pick<SafeStorage, 'getSelectedStorageBackend'>>;
type Options = { storage?: () => Promise<Storage> };
type Entry = { size: number; sha256: string };
type Inventory = { files: Record<string, Entry>; directories: string[] };
type Receipt = Inventory & {
  schema: 'dopi-hermes-official-local/v1'; root: string; slot: string; createdAt: string;
  identity: OfficialReleaseIdentity; runtime: ReleaseData['runtime'];
};
const MAX_RECEIPT = 32 * 1024 ** 2, MAX_BYTES = 16 * 1024 ** 3, MAX_ENTRIES = 100_000;
const KEY_PREFIX = 'dopi-hermes-official-key/v1:';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const runtimeKeys = ['python', 'bootstrap', 'worker', 'repo', 'sitePackages', 'desktop'] as const;

function fields(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
    || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) fail('OFFICIAL_RECEIPT_INVALID');
}
function identity(value: unknown): asserts value is OfficialReleaseIdentity {
  fields(value, ['version', 'sha', 'tagName']);
  if (typeof value.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(value.version)
    || typeof value.sha !== 'string' || !/^[a-f0-9]{40}$/.test(value.sha)
    || typeof value.tagName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(value.tagName)) fail('OFFICIAL_IDENTITY_INVALID');
}
function sameFile(before: Stats, after: Stats): boolean {
  return after.isFile() && !after.isSymbolicLink() && after.nlink === 1
    && before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs;
}
async function readFile(file: string, maximum: number, signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted();
  await assertSafeAncestors(file, false);
  const info = await fs.lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > maximum) fail('OFFICIAL_UNSAFE_FILE');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    if (!sameFile(info, await handle.stat())) fail('OFFICIAL_FILE_CHANGED');
    const bytes = Buffer.alloc(info.size);
    let position = 0;
    while (position < bytes.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(bytes, position, Math.min(bytes.length - position, 64 * 1024), position);
      if (!bytesRead) fail('OFFICIAL_FILE_CHANGED');
      position += bytesRead;
    }
    signal?.throwIfAborted();
    if (!sameFile(info, await handle.stat()) || !sameFile(info, await fs.lstat(file))) fail('OFFICIAL_FILE_CHANGED');
    return bytes;
  } finally { await handle.close(); }
}
async function hashFile(file: string, info: Stats, signal?: AbortSignal): Promise<Entry> {
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    if (!sameFile(info, await handle.stat())) fail('OFFICIAL_FILE_CHANGED');
    const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(256 * 1024);
    let position = 0;
    for (;;) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      position += bytesRead;
      if (position > info.size) fail('OFFICIAL_FILE_CHANGED');
      hash.update(buffer.subarray(0, bytesRead));
    }
    if (position !== info.size || !sameFile(info, await handle.stat()) || !sameFile(info, await fs.lstat(file))) fail('OFFICIAL_FILE_CHANGED');
    return { size: position, sha256: hash.digest('hex') };
  } finally { await handle.close(); }
}
async function canonicalDirectory(directory: string): Promise<void> {
  const info = await fs.lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) fail('OFFICIAL_UNSAFE_PATH');
  const canonical = await fs.realpath(directory), resolved = path.resolve(directory);
  const fold = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
  // realpath resolves the full ancestor chain, including directory junctions.
  if (fold(canonical) !== fold(resolved)) fail('OFFICIAL_UNSAFE_PATH');
}
async function inventory(root: string, signal?: AbortSignal): Promise<Inventory> {
  const files: Record<string, Entry> = Object.create(null), directories: string[] = [], seen = new Set<string>();
  const pending: Array<{ file: string; relative: string; info: Stats }> = [];
  const directoryNames: Array<{ directory: string; names: string[] }> = [];
  let total = 0;
  async function visit(relative: string): Promise<void> {
    signal?.throwIfAborted();
    const directory = path.join(root, relative);
    await canonicalDirectory(directory);
    const names = (await fs.readdir(directory)).sort();
    directoryNames.push({ directory, names });
    for (const name of names) {
      signal?.throwIfAborted();
      const child = relative ? `${relative}/${name}` : name;
      if (!safeRelativePath(child)) fail('OFFICIAL_UNSAFE_PATH');
      const folded = child.normalize('NFC').toUpperCase();
      if (seen.has(folded) || seen.size >= MAX_ENTRIES) fail('OFFICIAL_INVENTORY_LIMIT');
      seen.add(folded);
      const file = path.join(root, child), info = await fs.lstat(file);
      if (info.isSymbolicLink()) fail('OFFICIAL_UNSAFE_FILE');
      if (info.isDirectory()) { directories.push(child); await visit(child); }
      else {
        if (!info.isFile() || info.nlink !== 1 || !Number.isSafeInteger(info.size) || info.size < 0) fail('OFFICIAL_UNSAFE_FILE');
        total += info.size;
        if (total > MAX_BYTES) fail('OFFICIAL_INVENTORY_LIMIT');
        // Reserve deterministic key order before bounded concurrent hashing.
        files[child] = { size: info.size, sha256: '' };
        pending.push({ file, relative: child, info });
      }
    }
  }
  await visit('');
  if (!Object.keys(files).length) fail('OFFICIAL_EMPTY_RUNTIME');
  // A real runtime contains tens of thousands of small files. Keep four I/O
  // operations in flight without skipping any byte or caching prior hashes.
  const failures: unknown[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, async () => {
    while (next < pending.length && !failures.length) {
      const entry = pending[next++];
      try { files[entry.relative] = await hashFile(entry.file, entry.info, signal); }
      catch (error) { failures.push(error); }
    }
  }));
  if (failures.length) throw failures[0];
  for (let offset = 0; offset < directoryNames.length; offset += 4) {
    const results = await Promise.allSettled(directoryNames.slice(offset, offset + 4).map(async ({ directory, names }) => {
      signal?.throwIfAborted();
      await canonicalDirectory(directory);
      // A different name set during hashing cannot be sealed as a complete tree.
      if (JSON.stringify(names) !== JSON.stringify((await fs.readdir(directory)).sort())) fail('OFFICIAL_FILE_CHANGED');
    }));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
  return { files, directories: directories.sort() };
}
function validateRuntime(runtime: unknown, contents: Inventory, root: string, version: string): asserts runtime is ReleaseData['runtime'] {
  fields(runtime, runtimeKeys);
  for (const key of runtimeKeys) {
    const relative = runtime[key];
    if (!safeRelativePath(relative)) fail('OFFICIAL_RUNTIME_PATHS_INVALID');
    if (['python', 'bootstrap', 'worker'].includes(key)) {
      if (!Object.hasOwn(contents.files, relative)) fail('OFFICIAL_RUNTIME_PATHS_INVALID');
    } else if (!contents.directories.includes(relative)) fail('OFFICIAL_RUNTIME_PATHS_INVALID');
  }
  for (const name of [`${runtime.desktop}/index.html`, `${runtime.desktop}/oxlyc-build.json`]) {
    if (!Object.hasOwn(contents.files, name)) fail('OFFICIAL_RUNTIME_PATHS_INVALID');
  }
  if (Number(version.split('.')[0]) >= 1 && !hasOfficialWebapp(path.join(root, String(runtime.desktop)))) fail('MISSING_OFFICIAL_WEBAPP');
}
function admit(receipt: Receipt): OfficialInstalledRuntime {
  const release: OfficialVerifiedRelease = Object.freeze({
    releaseId: `official-${receipt.identity.version}-${receipt.identity.sha}`, distribution: 'official',
    hermes: Object.freeze({ version: receipt.identity.version, sha: receipt.identity.sha }), tagName: receipt.identity.tagName,
    runtime: Object.freeze({ ...receipt.runtime }), root: receipt.root, slot: receipt.slot,
  });
  admissions.add(release);
  return Object.freeze({ root: receipt.root, slot: receipt.slot, release });
}

/** Main-process local build receipt. This is deliberately separate from the
 * publisher signature of a portable release, and is never accepted as one. */
export class OfficialRuntimeTrust {
  private readonly directory: string;
  private readonly storage: () => Promise<Storage>;
  constructor(directory: string, options: Options = {}) {
    this.directory = path.resolve(directory);
    this.storage = options.storage ?? (async () => (await import('electron')).safeStorage);
  }
  private async location(versionDirectory: string, requirePayload = true): Promise<{ root: string; slot: string }> {
    const resolved = path.resolve(versionDirectory), slot = path.basename(resolved);
    if (!UUID.test(slot) || path.dirname(resolved) !== path.join(this.directory, 'versions')) fail('OFFICIAL_SLOT_INVALID');
    await assertSafeAncestors(resolved);
    const root = path.join(resolved, 'payload');
    if ((await fs.realpath(resolved)).toLowerCase() !== resolved.toLowerCase()) fail('OFFICIAL_UNSAFE_PATH');
    if (requirePayload) {
      await assertSafeAncestors(root);
      if ((await fs.realpath(root)).toLowerCase() !== root.toLowerCase()) fail('OFFICIAL_UNSAFE_PATH');
    }
    return { root, slot };
  }
  private async key(create: boolean): Promise<Buffer> {
    const storage = await this.storage();
    const available = await storage?.isAsyncEncryptionAvailable().catch(() => false);
    if (!available || storage.getSelectedStorageBackend?.() === 'basic_text') fail('OFFICIAL_SECURE_STORAGE_UNAVAILABLE');
    const file = path.join(this.directory, 'local-build-key.bin');
    await assertSafeAncestors(this.directory);
    let bytes: Buffer;
    try { bytes = await readFile(file, 64 * 1024); }
    catch (error) {
      if (!create || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const secret = randomBytes(32);
      let encrypted: Buffer;
      try { encrypted = await storage.encryptStringAsync(KEY_PREFIX + secret.toString('base64')); }
      catch { fail('OFFICIAL_SECURE_STORAGE_UNAVAILABLE'); }
      finally { secret.fill(0); }
      if (!Buffer.isBuffer(encrypted) || !encrypted.length || encrypted.length > 64 * 1024) fail('OFFICIAL_KEY_INVALID');
      await assertSafeAncestors(this.directory);
      let handle;
      try { handle = await fs.open(file, 'wx', 0o600); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      if (handle) { try { await handle.writeFile(encrypted); await handle.sync(); } finally { await handle.close(); } }
      bytes = await readFile(file, 64 * 1024);
    }
    let decoded: string;
    // Existing receipts share this key. Verification must not rewrite it on a key-rotation hint.
    try { decoded = (await storage.decryptStringAsync(bytes)).result; }
    catch (error) {
      // Electron 45.7 reports the transient condition in the rejection message.
      if ((error as { isTemporarilyUnavailable?: boolean })?.isTemporarilyUnavailable === true
        || (error instanceof Error && error.message.startsWith('safeStorage.decryptStringAsync is temporarily unavailable'))) {
        fail('OFFICIAL_SECURE_STORAGE_UNAVAILABLE');
      }
      fail('OFFICIAL_KEY_INVALID');
    }
    if (typeof decoded !== 'string' || !decoded.startsWith(KEY_PREFIX)) fail('OFFICIAL_KEY_INVALID');
    const encoded = decoded.slice(KEY_PREFIX.length), key = Buffer.from(encoded, 'base64');
    if (key.length !== 32 || key.toString('base64') !== encoded) fail('OFFICIAL_KEY_INVALID');
    return key;
  }
  async create(versionDirectory: string, releaseIdentity: OfficialReleaseIdentity, runtime: ReleaseData['runtime'], signal?: AbortSignal): Promise<OfficialInstalledRuntime> {
    signal?.throwIfAborted();
    identity(releaseIdentity);
    // Snapshot caller inputs before asynchronous I/O.
    const identityCopy = { ...releaseIdentity }, runtimeCopy = { ...runtime };
    const location = await this.location(versionDirectory), contents = await inventory(location.root, signal);
    validateRuntime(runtimeCopy, contents, location.root, identityCopy.version);
    const receipt: Receipt = { schema: 'dopi-hermes-official-local/v1', ...location, createdAt: new Date().toISOString(),
      identity: identityCopy, runtime: runtimeCopy, ...contents };
    const payload = JSON.stringify(receipt), key = await this.key(true);
    let mac: string;
    try { mac = createHmac('sha256', key).update(payload).digest('hex'); } finally { key.fill(0); }
    const encoded = JSON.stringify({ payload, mac });
    if (Buffer.byteLength(encoded) > MAX_RECEIPT) fail('OFFICIAL_RECEIPT_LIMIT');
    signal?.throwIfAborted();
    await this.location(versionDirectory);
    // Candidates have unique UUID slots. Never replace an existing receipt.
    const handle = await fs.open(path.join(versionDirectory, 'receipt.json'), 'wx', 0o600);
    try { await handle.writeFile(encoded, 'utf8'); await handle.sync(); } finally { await handle.close(); }
    signal?.throwIfAborted();
    return admit(receipt);
  }
  private async authenticatedReceipt(versionDirectory: string, signal?: AbortSignal): Promise<Receipt> {
    const location = await this.location(versionDirectory, false);
    const bytes = await readFile(path.join(versionDirectory, 'receipt.json'), MAX_RECEIPT, signal);
    let envelope: unknown;
    try { envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { fail('OFFICIAL_RECEIPT_INVALID'); }
    fields(envelope, ['payload', 'mac']);
    if (typeof envelope.payload !== 'string' || typeof envelope.mac !== 'string' || !/^[a-f0-9]{64}$/.test(envelope.mac)) fail('OFFICIAL_RECEIPT_INVALID');
    const key = await this.key(false);
    let expected: Buffer;
    try { expected = createHmac('sha256', key).update(envelope.payload).digest(); } finally { key.fill(0); }
    if (!timingSafeEqual(expected, Buffer.from(envelope.mac, 'hex'))) fail('OFFICIAL_RECEIPT_AUTH_FAILED');
    let receipt: unknown;
    try { receipt = JSON.parse(envelope.payload); } catch { fail('OFFICIAL_RECEIPT_INVALID'); }
    fields(receipt, ['schema', 'root', 'slot', 'createdAt', 'identity', 'runtime', 'files', 'directories']);
    if (receipt.schema !== 'dopi-hermes-official-local/v1' || receipt.root !== location.root || receipt.slot !== location.slot
      || typeof receipt.createdAt !== 'string' || !Number.isFinite(Date.parse(receipt.createdAt))) fail('OFFICIAL_RECEIPT_INVALID');
    identity(receipt.identity);
    return receipt as Receipt;
  }
  /** Explicit recovery may identify a damaged version without admitting any of
   * its code. Only load() can issue a branded executable release. */
  async readIdentity(versionDirectory: string, signal?: AbortSignal): Promise<Readonly<OfficialReleaseIdentity>> {
    const receipt = await this.authenticatedReceipt(versionDirectory, signal);
    signal?.throwIfAborted();
    return Object.freeze({ ...receipt.identity });
  }
  async load(versionDirectory: string, signal?: AbortSignal): Promise<OfficialInstalledRuntime> {
    const location = await this.location(versionDirectory);
    const receipt = await this.authenticatedReceipt(versionDirectory, signal);
    const contents = await inventory(location.root, signal);
    // Both sides use the same sorted walk, so comparison includes extra files
    // and empty directories as well as every size and SHA256.
    if (JSON.stringify(receipt.files) !== JSON.stringify(contents.files)
      || JSON.stringify(receipt.directories) !== JSON.stringify(contents.directories)) fail('OFFICIAL_INVENTORY_MISMATCH');
    validateRuntime(receipt.runtime, contents, location.root, receipt.identity.version);
    await this.location(versionDirectory);
    signal?.throwIfAborted();
    return admit(receipt);
  }
}
