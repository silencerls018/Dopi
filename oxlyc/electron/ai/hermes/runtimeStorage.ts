import { constants, createReadStream, promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { assertSafeAncestors, verifyRuntimeInventory } from './portable/archive';
import { PortableRuntimeError, releaseDirectories, verifyReleaseEnvelope, type ReleasePolicy, type VerifiedRelease } from './portable/manifest';
import type { InstalledRuntime, RuntimeProgress } from './portable/store';

export type HermesRuntimeStoragePaths = { appId: 'com.oxlyc.app' | 'com.oxlyc.v8'; installDir: string; root: string; stable: string; official: string; build: string; legacyStable: string; legacyOfficial: string };
export type HermesRuntimeStorageResult = { paths: HermesRuntimeStoragePaths; migratedStable: boolean; legacyOfficialSelected: boolean;
  legacyCleanupPending: boolean; legacyStableUpgradeRequired?: boolean; migratedReleaseId?: string; migratedSequence?: number };
type PrepareOptions = { signal?: AbortSignal; onProgress?: (progress: RuntimeProgress) => void;
  preflight?: (runtime: InstalledRuntime, signal: AbortSignal) => Promise<void> };
type Pointer = { schema: 1; slot: string; releaseId: string };
type Migration = { schema: 'dopi-hermes-storage-migration/v1'; source: string; sourceSlot: string; sourcePointerHash: string;
  envelopeHash: string; targetSlot: string; releaseId: string; sequence: number; phase: 'copying' | 'committed' | 'complete' };
const ownerName = '.dopi-hermes-runtime-owner.ini';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const fold = (value: string) => path.resolve(value).toLowerCase();
const operations = new Map<string, Promise<HermesRuntimeStorageResult>>();
function fail(code: string, detail = ''): never { throw new PortableRuntimeError(code, detail); }
const optionalStat = (file: string) => fs.lstat(file).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });

/** A companion folder survives the installer's replacement/removal of INSTDIR. */
export function resolveHermesRuntimeStorage(executablePath: string, userData: string, appId: HermesRuntimeStoragePaths['appId'] = 'com.oxlyc.app'): HermesRuntimeStoragePaths {
  if (!path.isAbsolute(executablePath) || !path.isAbsolute(userData)) fail('HERMES_RUNTIME_STORAGE_INVALID');
  const installDir = path.dirname(path.resolve(executablePath));
  if (installDir === path.parse(installDir).root || /[\r\n\0]/.test(installDir)) fail('HERMES_RUNTIME_STORAGE_INVALID');
  const root = installDir + '.hermes-runtime';
  return { appId, installDir, root, stable: path.join(root, 'stable'), official: path.join(root, 'official'), build: path.join(root, 'build'),
    legacyStable: path.join(path.resolve(userData), 'hermes-runtime'), legacyOfficial: path.join(path.resolve(userData), 'hermes-runtime-official') };
}

function validatePaths(paths: HermesRuntimeStoragePaths): void {
  if (!['com.oxlyc.app', 'com.oxlyc.v8'].includes(paths.appId) || !path.isAbsolute(paths.installDir) || paths.root !== paths.installDir + '.hermes-runtime'
    || paths.stable !== path.join(paths.root, 'stable') || paths.official !== path.join(paths.root, 'official')
    || paths.build !== path.join(paths.root, 'build') || !path.isAbsolute(paths.legacyStable) || !path.isAbsolute(paths.legacyOfficial)
    || path.basename(paths.legacyStable) !== 'hermes-runtime' || path.basename(paths.legacyOfficial) !== 'hermes-runtime-official'
    || path.dirname(paths.legacyStable) !== path.dirname(paths.legacyOfficial)) fail('HERMES_RUNTIME_STORAGE_INVALID');
  for (const legacy of [paths.legacyStable, paths.legacyOfficial]) {
    const rel = path.relative(paths.root, legacy);
    if (!rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel))) fail('HERMES_RUNTIME_STORAGE_INVALID');
    const reverse = path.relative(legacy, paths.root);
    if (!reverse || (!reverse.startsWith('..' + path.sep) && reverse !== '..' && !path.isAbsolute(reverse))) fail('HERMES_RUNTIME_STORAGE_INVALID');
  }
}

async function readSmall(file: string, maximum = 64 * 1024): Promise<Buffer | undefined> {
  await assertSafeAncestors(file, false);
  const before = await optionalStat(file);
  if (!before) return undefined;
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > maximum) fail('HERMES_RUNTIME_STORAGE_INVALID', file);
  const bytes = await fs.readFile(file), after = await fs.lstat(file);
  if (!sameFile(before, after) || bytes.length !== before.size) fail('HERMES_RUNTIME_MIGRATION_CHANGED');
  return bytes;
}
function sameFile(a: Stats, b: Stats): boolean {
  return b.isFile() && !b.isSymbolicLink() && b.nlink === 1 && a.dev === b.dev && a.ino === b.ino
    && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}
async function atomicJson(file: string, value: unknown, scratch: string, createOnly = false): Promise<void> {
  await assertSafeAncestors(file, false); await readSmall(file, 64 * 1024);
  const temporary = path.join(scratch, `selection-${randomUUID()}.tmp`);
  await fs.writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
  try {
    // First selection must never replace a selector created after the caller's
    // check. A same-volume hard link publishes complete bytes only if absent.
    if (createOnly) {
      try { await fs.link(temporary, file); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') fail('HERMES_RUNTIME_MIGRATION_CHANGED');
        throw error;
      }
    } else await fs.rename(temporary, file);
  }
  finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
async function ensureOwnedDirectory(paths: HermesRuntimeStoragePaths): Promise<void> {
  validatePaths(paths);
  await assertSafeAncestors(paths.root, false);
  const info = await optionalStat(paths.root);
  if (info && (!info.isDirectory() || info.isSymbolicLink())) fail('HERMES_RUNTIME_STORAGE_INVALID');
  const marker = path.join(paths.root, ownerName);
  try {
    if (!info) await fs.mkdir(paths.root);
    const existing = await readSmall(marker);
    if (existing) {
      if (existing.length < 2 || existing[0] !== 0xff || existing[1] !== 0xfe) fail('HERMES_RUNTIME_STORAGE_UNOWNED');
      const text = existing.subarray(2).toString('utf16le');
      const entries = text.trim().split(/\r?\n/);
      if (entries.length !== 4 || entries[0] !== '[runtime]' || entries[1] !== 'schema=dopi-hermes-runtime/v1'
        || entries[2] !== `appId=${paths.appId}` || !entries[3].startsWith('installDir=')
        || fold(entries[3].slice(11)) !== fold(paths.installDir)) fail('HERMES_RUNTIME_STORAGE_UNOWNED');
    } else {
      if ((await fs.readdir(paths.root)).length) fail('HERMES_RUNTIME_STORAGE_UNOWNED');
      const text = `[runtime]\r\nschema=dopi-hermes-runtime/v1\r\nappId=${paths.appId}\r\ninstallDir=${paths.installDir}\r\n`;
      await fs.writeFile(marker, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]), { flag: 'wx', mode: 0o600 });
    }
    for (const folder of [paths.stable, paths.official, paths.build]) { await assertSafeAncestors(folder); await fs.mkdir(folder, { recursive: true }); }
    const probe = path.join(paths.build, `write-check-${randomUUID()}.tmp`);
    const file = await fs.open(probe, 'wx', 0o600);
    try { await file.writeFile(''); } finally { await file.close(); await fs.unlink(probe); }
  } catch (error) {
    if (['EACCES', 'EPERM', 'EROFS'].includes((error as NodeJS.ErrnoException).code || ''))
      fail('HERMES_RUNTIME_LOCATION_NOT_WRITABLE', paths.root);
    throw error;
  }
}
async function officialPointer(folder: string): Promise<Buffer | undefined> {
  const bytes = await readSmall(path.join(folder, 'active.json'), 1024);
  if (!bytes) return undefined;
  let value: unknown; try { value = JSON.parse(bytes.toString('utf8')); } catch { fail('HERMES_RUNTIME_STORAGE_INVALID'); }
  const pointer = value as { schema?: number; slot?: string };
  if (!pointer || pointer.schema !== 1 || typeof pointer.slot !== 'string' || !uuid.test(pointer.slot)
    || Object.keys(pointer).sort().join(',') !== 'schema,slot') fail('HERMES_RUNTIME_STORAGE_INVALID');
  return bytes;
}
async function legacyOfficialSelection(paths: HermesRuntimeStoragePaths): Promise<boolean> {
  if (await officialPointer(paths.official)) return false;
  const selection = await officialPointer(paths.legacyOfficial);
  if (!selection) return false;
  const bytes = await readSmall(path.join(paths.build, 'legacy-official-acknowledged.json'));
  if (bytes) {
    try {
      const receipt = JSON.parse(bytes.toString('utf8'));
      if (receipt.schema === 'dopi-hermes-official-location-ack/v1' && receipt.source === paths.legacyOfficial
        && receipt.selectionHash === hash(selection)) return false;
    } catch { /* A malformed acknowledgement never suppresses the rebuild warning. */ }
  }
  return true;
}
/** Called only after an explicit channel selection successfully prepares a runtime. */
export async function acknowledgeLegacyOfficialSelection(paths: HermesRuntimeStoragePaths): Promise<void> {
  await ensureOwnedDirectory(paths);
  const selection = await officialPointer(paths.legacyOfficial);
  if (!selection) return;
  await atomicJson(path.join(paths.build, 'legacy-official-acknowledged.json'), {
    schema: 'dopi-hermes-official-location-ack/v1', source: paths.legacyOfficial, selectionHash: hash(selection),
  }, paths.build);
}
function parsePointer(bytes: Buffer): Pointer {
  let pointer: Pointer;
  try { pointer = JSON.parse(bytes.toString('utf8')); } catch { return fail('HERMES_RUNTIME_MIGRATION_INVALID'); }
  if (!pointer || pointer.schema !== 1 || typeof pointer.slot !== 'string' || !uuid.test(pointer.slot)
    || typeof pointer.releaseId !== 'string' || Object.keys(pointer).sort().join(',') !== 'releaseId,schema,slot') fail('HERMES_RUNTIME_MIGRATION_INVALID');
  return pointer;
}
async function digestFile(file: string, signal: AbortSignal): Promise<string> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) digest.update(chunk);
  return digest.digest('hex');
}
async function inspectPartial(root: string, release: VerifiedRelease, signal: AbortSignal): Promise<void> {
  const directories = releaseDirectories(release.files);
  async function walk(folder: string, prefix = ''): Promise<void> {
    signal.throwIfAborted(); await assertSafeAncestors(folder);
    for (const name of await fs.readdir(folder)) {
      const relative = prefix + name, file = path.join(folder, name), stat = await fs.lstat(file);
      if (stat.isSymbolicLink()) fail('HERMES_RUNTIME_MIGRATION_UNSAFE');
      if (stat.isDirectory()) {
        if (!directories.has(relative)) fail('HERMES_RUNTIME_MIGRATION_UNSAFE');
        await walk(file, relative + '/');
      } else if (!stat.isFile() || stat.nlink !== 1 || !Object.hasOwn(release.files, relative) || stat.size > release.files[relative].size)
        fail('HERMES_RUNTIME_MIGRATION_UNSAFE');
    }
  }
  if (await optionalStat(root)) await walk(root);
}
async function copyPayload(source: string, target: string, release: VerifiedRelease, signal: AbortSignal): Promise<void> {
  await inspectPartial(target, release, signal);
  let copiedBytes = 0;
  for (const relative of Object.keys(release.files)) {
    signal.throwIfAborted(); copiedBytes += (await optionalStat(path.join(target, relative)))?.size || 0;
  }
  const volume = await fs.statfs(path.dirname(path.dirname(target)));
  const required = Math.max(0, release.archive.unpackedSize - copiedBytes) + 64 * 1024 * 1024;
  if (Number(volume.bavail) * Number(volume.bsize) < required) fail('INSUFFICIENT_RUNTIME_DISK_SPACE');
  await fs.mkdir(target, { recursive: true });
  for (const directory of [...releaseDirectories(release.files)].sort()) await fs.mkdir(path.join(target, directory), { recursive: true });
  const files = Object.entries(release.files); let next = 0;
  const results = await Promise.allSettled(Array.from({ length: 4 }, async () => {
    while (next < files.length) {
      signal.throwIfAborted(); const [relative, expected] = files[next++];
      const destination = path.join(target, relative); await assertSafeAncestors(destination, false);
      const existing = await optionalStat(destination);
      if (existing) {
        if (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1 || existing.size > expected.size) fail('HERMES_RUNTIME_MIGRATION_UNSAFE');
        const actual = await digestFile(destination, signal);
        if (!sameFile(existing, await fs.lstat(destination))) fail('HERMES_RUNTIME_MIGRATION_CHANGED');
        if (actual === expected.sha256 && existing.size === expected.size) continue;
        await fs.unlink(destination); // Only an owned, known partial from this journal.
      }
      await fs.copyFile(path.join(source, relative), destination, constants.COPYFILE_EXCL);
    }
  }));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}
async function cleanupLegacy(paths: HermesRuntimeStoragePaths, migration: Migration, envelope: Buffer, release: VerifiedRelease, signal: AbortSignal): Promise<boolean> {
  const version = path.join(paths.legacyStable, 'versions', migration.sourceSlot), root = path.join(version, 'payload');
  try {
    const current = await readSmall(path.join(paths.legacyStable, 'active.json'));
    const metadata = path.join(version, 'release.json'), oldEnvelope = await readSmall(metadata, 18 * 1024 ** 2);
    const payloadExists = Boolean(await optionalStat(root));
    if ((current && hash(current) !== migration.sourcePointerHash) || (oldEnvelope && !oldEnvelope.equals(envelope))) return false;
    // Missing selector/manifest is permitted only after all owned payload files
    // were already removed by a committed cleanup. Never erase an unselected tree.
    if (payloadExists && (!current || !oldEnvelope)) return false;
    if (payloadExists) {
      await inspectPartial(root, release, signal);
      const remaining: Array<{ file: string; stat: Stats }> = [];
      // A resumed cleanup permits already removed known members. Validate every
      // remaining byte before deleting any more; unknown/changed members survive.
      for (const [relative, expected] of Object.entries(release.files)) {
        signal.throwIfAborted(); const file = path.join(root, relative); await assertSafeAncestors(file, false);
        const before = await optionalStat(file); if (!before) continue;
        if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size !== expected.size
          || await digestFile(file, signal) !== expected.sha256 || !sameFile(before, await fs.lstat(file))) return false;
        remaining.push({ file, stat: before });
      }
      for (const entry of remaining) {
        signal.throwIfAborted(); await assertSafeAncestors(entry.file, false);
        if (!sameFile(entry.stat, await fs.lstat(entry.file))) return false;
        await fs.unlink(entry.file);
      }
      for (const dir of [...releaseDirectories(release.files)].sort((a, b) => b.length - a.length))
        await fs.rmdir(path.join(root, dir)).catch(error => { if (error.code !== 'ENOENT') throw error; });
      await fs.rmdir(root);
    }
    const latestEnvelope = await readSmall(metadata, 18 * 1024 ** 2);
    if (latestEnvelope) { if (!latestEnvelope.equals(envelope)) return false; await fs.unlink(metadata); }
    const latestPointer = await readSmall(path.join(paths.legacyStable, 'active.json'));
    if (latestPointer) {
      if (hash(latestPointer) !== migration.sourcePointerHash) return false;
      await fs.unlink(path.join(paths.legacyStable, 'active.json'));
    }
    await fs.rmdir(version).catch(error => { if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') throw error; });
    // Remove empty containers only; downloaded/unknown leftovers are not owned.
    for (const name of ['versions', 'downloads', 'transactions']) {
      const directory = path.join(paths.legacyStable, name); await assertSafeAncestors(directory);
      await fs.rmdir(directory).catch(() => undefined);
    }
    await fs.rmdir(paths.legacyStable).catch(() => undefined);
    // The verified active payload, metadata and selector have been reclaimed.
    // Unrelated files or historical slots are intentionally retained, not an
    // unfinished migration that should rehash the new runtime at every launch.
    return true;
  } catch { return false; }
}

function validMigration(value: unknown, paths: HermesRuntimeStoragePaths): value is Migration {
  const m = value as Migration;
  return Boolean(m && m.schema === 'dopi-hermes-storage-migration/v1' && m.source === paths.legacyStable
    && typeof m.sourceSlot === 'string' && uuid.test(m.sourceSlot) && typeof m.targetSlot === 'string' && uuid.test(m.targetSlot)
    && /^[a-f0-9]{64}$/.test(m.sourcePointerHash) && /^[a-f0-9]{64}$/.test(m.envelopeHash)
    && typeof m.releaseId === 'string' && Number.isSafeInteger(m.sequence) && m.sequence > 0
    && ['copying', 'committed', 'complete'].includes(m.phase));
}

async function prepare(paths: HermesRuntimeStoragePaths, policy: ReleasePolicy, options: PrepareOptions): Promise<HermesRuntimeStorageResult> {
  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted(); await ensureOwnedDirectory(paths); signal.throwIfAborted();
  const result: HermesRuntimeStorageResult = { paths, migratedStable: false, legacyOfficialSelected: await legacyOfficialSelection(paths), legacyCleanupPending: false };
  const targetPointer = path.join(paths.stable, 'active.json'), journalFile = path.join(paths.build, 'storage-migration.json');
  const existing = await readSmall(targetPointer);
  if (existing) {
    const selected = parsePointer(existing); // Never replace an existing new-store selection.
    const journal = await readSmall(journalFile);
    if (journal) { try {
      const saved = JSON.parse(journal.toString('utf8'));
      if (validMigration(saved, paths) && saved.targetSlot === selected.slot && saved.releaseId === selected.releaseId && saved.phase !== 'complete') {
        result.legacyCleanupPending = true;
        const version = path.join(paths.stable, 'versions', selected.slot);
        const envelope = await readSmall(path.join(version, 'release.json'), 18 * 1024 ** 2);
        if (!envelope || hash(envelope) !== saved.envelopeHash) return result;
        const release = verifyReleaseEnvelope(envelope, policy);
        if (release.releaseId !== selected.releaseId || release.sequence !== saved.sequence) return result;
        await verifyRuntimeInventory(path.join(version, 'payload'), release, signal);
        // Only a journal bound to the current verified new slot may resume old
        // cleanup. An unrelated new selection never causes a legacy tree scan.
        saved.phase = 'committed'; await atomicJson(journalFile, saved, paths.build);
        result.legacyCleanupPending = !await cleanupLegacy(paths, saved, envelope, release, signal);
        if (!result.legacyCleanupPending) { saved.phase = 'complete'; await atomicJson(journalFile, saved, paths.build); }
      }
    } catch { signal.throwIfAborted(); /* Keep the selected new runtime and retain unresolved old files. */ } }
    return result;
  }
  const pointerBytes = await readSmall(path.join(paths.legacyStable, 'active.json'));
  if (!pointerBytes) return result;
  const preflight = options.preflight;
  if (!preflight) fail('HERMES_RUNTIME_MIGRATION_PREFLIGHT_REQUIRED');
  const pointer = parsePointer(pointerBytes), sourceVersion = path.join(paths.legacyStable, 'versions', pointer.slot);
  const envelope = await readSmall(path.join(sourceVersion, 'release.json'), 18 * 1024 ** 2);
  if (!envelope) fail('HERMES_RUNTIME_MIGRATION_INVALID');
  // A fixed authorized release can change at the same time as its location.
  // Verify old metadata without admitting it for execution; preserve that old
  // installation and let the coordinator download the current release nearby.
  if (policy.fixedReleaseId && pointer.releaseId !== policy.fixedReleaseId) {
    const previous = verifyReleaseEnvelope(envelope, { ...policy, fixedReleaseId: undefined, minimumSequence: 1 });
    if (previous.releaseId !== pointer.releaseId) fail('HERMES_RUNTIME_MIGRATION_INVALID');
    return { ...result, legacyStableUpgradeRequired: true };
  }
  const release = verifyReleaseEnvelope(envelope, policy);
  if (release.releaseId !== pointer.releaseId) fail('HERMES_RUNTIME_MIGRATION_INVALID');
  options.onProgress?.({ phase: 'verifying', releaseId: release.releaseId, message: '正在验证并迁移已有 Hermes 运行环境…' });
  await verifyRuntimeInventory(path.join(sourceVersion, 'payload'), release, signal);
  let migration: Migration;
  const prior = await readSmall(journalFile);
  if (prior) {
    try { migration = JSON.parse(prior.toString('utf8')); } catch { return fail('HERMES_RUNTIME_MIGRATION_INVALID'); }
    if (!validMigration(migration, paths) || migration.sourceSlot !== pointer.slot
      || migration.sourcePointerHash !== hash(pointerBytes) || migration.envelopeHash !== hash(envelope) || !uuid.test(migration.targetSlot)
      || migration.releaseId !== release.releaseId || migration.sequence !== release.sequence || migration.phase !== 'copying') fail('HERMES_RUNTIME_MIGRATION_CHANGED');
  } else {
    migration = { schema: 'dopi-hermes-storage-migration/v1', source: paths.legacyStable, sourceSlot: pointer.slot,
      sourcePointerHash: hash(pointerBytes), envelopeHash: hash(envelope), targetSlot: randomUUID(), releaseId: release.releaseId,
      sequence: release.sequence, phase: 'copying' };
    await atomicJson(journalFile, migration, paths.build);
  }
  const version = path.join(paths.stable, 'versions', migration.targetSlot), root = path.join(version, 'payload');
  await assertSafeAncestors(version, false); await fs.mkdir(version, { recursive: true });
  if ((await fs.readdir(version)).some(name => name !== 'payload' && name !== 'release.json')) fail('HERMES_RUNTIME_MIGRATION_UNSAFE');
  await copyPayload(path.join(sourceVersion, 'payload'), root, release, signal);
  await verifyRuntimeInventory(root, release, signal);
  const metadata = path.join(version, 'release.json'), existingEnvelope = await readSmall(metadata, 18 * 1024 ** 2);
  if (existingEnvelope && !existingEnvelope.equals(envelope)) fail('HERMES_RUNTIME_MIGRATION_CHANGED');
  if (!existingEnvelope) await fs.writeFile(metadata, envelope, { flag: 'wx', mode: 0o600 });
  const runtime: InstalledRuntime = { root, slot: migration.targetSlot, release };
  options.onProgress?.({ phase: 'starting', releaseId: release.releaseId, message: '正在检查新位置的 Hermes 运行环境…' });
  await preflight(runtime, signal); signal.throwIfAborted();
  await verifyRuntimeInventory(root, release, signal);
  if (!(await readSmall(path.join(paths.legacyStable, 'active.json')))?.equals(pointerBytes) || await readSmall(targetPointer)) fail('HERMES_RUNTIME_MIGRATION_CHANGED');
  await atomicJson(targetPointer, { schema: 1, slot: runtime.slot, releaseId: release.releaseId }, paths.build, true);
  migration.phase = 'committed'; await atomicJson(journalFile, migration, paths.build);
  result.migratedStable = true; result.migratedReleaseId = release.releaseId; result.migratedSequence = release.sequence;
  result.legacyCleanupPending = !await cleanupLegacy(paths, migration, envelope, release, signal);
  if (!result.legacyCleanupPending) { migration.phase = 'complete'; await atomicJson(journalFile, migration, paths.build); }
  return result;
}

export function prepareHermesRuntimeStorage(paths: HermesRuntimeStoragePaths, policy: ReleasePolicy, options: PrepareOptions = {}): Promise<HermesRuntimeStorageResult> {
  validatePaths(paths);
  const key = fold(paths.root), pending = operations.get(key);
  if (pending) return pending;
  const operation = prepare(paths, policy, options);
  operations.set(key, operation);
  void operation.finally(() => { if (operations.get(key) === operation) operations.delete(key); }).catch(() => undefined);
  return operation;
}
