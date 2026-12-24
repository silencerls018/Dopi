import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { verifyReleaseEnvelope, releaseDirectories, type ReleasePolicy, type VerifiedRelease, PortableRuntimeError } from './manifest';
import { fetchReleaseEnvelope, downloadAndExtractRelease, type DownloadPolicy } from './download';
import { assertSafeAncestors, extractReleaseArchive, verifyRuntimeInventory } from './archive';
import { formatPortableRuntimeError } from './diagnostics';
import { portableSourceFailure } from './config';

export type InstalledRuntime = { root: string; slot: string; release: VerifiedRelease };
export type RuntimeProgress = { phase: 'missing' | 'checking' | 'downloading' | 'verifying' | 'starting' | 'ready' | 'error';
  releaseId?: string; bytes?: number; total?: number; percent?: number; message?: string; error?: string; details?: string; failedPhase?: string; occurredAt?: string;
  sourceFailure?: ReturnType<typeof portableSourceFailure> };
type Candidate = { envelope: string; release: VerifiedRelease; bundledArchive?: string };
const transactionSlot = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const releaseName = /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,100}$/;
type InstallReceipt = { schema: 'dopi-hermes-install/v1'; slot: string; releaseId: string; archiveSize: number; archiveSha256: string };
type RecoveryEntry = { file: string; stat: Stats };
type RecoveryPlan = { files: RecoveryEntry[]; directories: RecoveryEntry[] };
// Includes installs and recovery in progress across store/account generations.
const liveTransactions = new Set<string>();
export type StoreOptions = {
  directory: string; policy: ReleasePolicy; bootstrapUrl: string; bootstrapReleaseId: string; updateUrl: string;
  bundlePolicy?: Pick<ReleasePolicy, 'fixedReleaseId' | 'minimumSequence'>;
  network: DownloadPolicy; onProgress?: (progress: RuntimeProgress) => void;
  preflight: (runtime: InstalledRuntime) => Promise<void>;
  beforeActivate?: (runtime: InstalledRuntime, previous?: InstalledRuntime) => Promise<void>;
  activate: (runtime: InstalledRuntime, previous?: InstalledRuntime) => Promise<void>;
  /** Synchronous admission unlock only after activation and cancellation checks. */
  commit?: (runtime: InstalledRuntime, previous?: InstalledRuntime) => void;
  rollback: (previous?: InstalledRuntime) => Promise<void>;
};
export type DownloadConfiguration = Pick<StoreOptions, 'bootstrapUrl' | 'bootstrapReleaseId' | 'updateUrl'> & {
  network: Pick<DownloadPolicy, 'allowedOrigins' | 'resolveArchiveUrl' | 'validateRemoteRelease'>;
};

/** Only runtime versions and their signed metadata live here; never Hermes user state. */
export class PortableRuntimeStore {
  private operation?: Promise<InstalledRuntime>;
  private inspection?: Promise<InstalledRuntime>;
  private lastFailure?: unknown;
  private active?: InstalledRuntime;
  private status: RuntimeProgress = { phase: 'missing' };
  constructor(private readonly options: StoreOptions) {}
  snapshot(): RuntimeProgress { return { ...this.status }; }
  current(): InstalledRuntime | undefined { return this.active; }
  /** The coordinator serializes this with all network operations, including checks. */
  configureDownloads(configuration: DownloadConfiguration): void {
    if (this.operation || this.inspection) throw Error('RUNTIME_OPERATION_IN_PROGRESS');
    this.options.bootstrapUrl = configuration.bootstrapUrl;
    this.options.bootstrapReleaseId = configuration.bootstrapReleaseId;
    this.options.updateUrl = configuration.updateUrl;
    this.options.network = { ...this.options.network, ...configuration.network };
  }
  private assertActive(): void { this.options.network.signal?.throwIfAborted(); }
  private emit(progress: RuntimeProgress): void { this.status = progress; this.options.onProgress?.({ ...progress }); }
  private child(...names: string[]): string {
    const base = path.resolve(this.options.directory), result = path.resolve(base, ...names);
    const relative = path.relative(base, result);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new PortableRuntimeError('INVALID_RUNTIME_STORE_PATH');
    return result;
  }
  private async assertDirectory(create = true): Promise<void> {
    const root = path.resolve(this.options.directory);
    let current = root;
    for (;;) {
      try {
        const stat = await fs.lstat(current);
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw new PortableRuntimeError('UNSAFE_RUNTIME_STORE');
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      const parent = path.dirname(current); if (parent === current) break; current = parent;
    }
    if (create) await fs.mkdir(root, { recursive: true });
  }
  private transactionKey(slot: string): string {
    const file = this.child('transactions', slot + '.json');
    return process.platform === 'win32' ? file.toLowerCase() : file;
  }
  private async cleanupSelection(): Promise<{ slot?: string } | undefined> {
    try {
      const file = this.child('active.json'); await assertSafeAncestors(file, false);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) return undefined;
      const pointer = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!pointer || Object.keys(pointer).sort().join(',') !== 'releaseId,schema,slot' || pointer.schema !== 1
        || typeof pointer.slot !== 'string' || !transactionSlot.test(pointer.slot)
        || typeof pointer.releaseId !== 'string' || !releaseName.test(pointer.releaseId)) return undefined;
      return { slot: pointer.slot };
    } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : undefined; }
  }
  private async readReceipt(slot: string, release: VerifiedRelease): Promise<InstallReceipt | undefined> {
    try {
      const file = this.child('transactions', slot + '.json'); await assertSafeAncestors(file, false);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1024) return undefined;
      const receipt = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!receipt || Object.keys(receipt).sort().join(',') !== 'archiveSha256,archiveSize,releaseId,schema,slot'
        || receipt.schema !== 'dopi-hermes-install/v1' || receipt.slot !== slot || !transactionSlot.test(slot)
        || receipt.releaseId !== release.releaseId || receipt.archiveSize !== release.archive.size
        || receipt.archiveSha256 !== release.archive.sha256) return undefined;
      return receipt;
    } catch { return undefined; }
  }
  private async hasMetadata(slot: string): Promise<boolean> {
    try { await fs.lstat(this.child('versions', slot, 'release.json')); return true; }
    catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
  }
  /** Validate everything before deleting anything. Partial files can be shorter
   * than their signed inventory entry; unknown members and all links are kept. */
  private async recoverableContents(slot: string, release: VerifiedRelease): Promise<RecoveryPlan | undefined> {
    const directory = this.child('versions', slot), archive = this.child('downloads', slot + '.tar.gz');
    const directories = releaseDirectories(release.files);
    const plan: RecoveryPlan = { files: [], directories: [] };
    const optionalStat = async (file: string) => fs.lstat(file).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error;
    });
    try {
      await assertSafeAncestors(directory, false); await assertSafeAncestors(archive, false);
      const archiveStat = await optionalStat(archive);
      if (archiveStat && (!archiveStat.isFile() || archiveStat.isSymbolicLink() || archiveStat.nlink !== 1 || archiveStat.size > release.archive.size)) return undefined;
      const stat = await optionalStat(directory);
      if (!stat) return { files: archiveStat ? [{ file: archive, stat: archiveStat }] : [], directories: [] };
      if (!stat.isDirectory() || stat.isSymbolicLink()) return undefined;
      const entries = await fs.readdir(directory);
      if (entries.some(name => name !== 'payload')) return undefined; // Includes any release.json, valid or otherwise.
      const payload = path.join(directory, 'payload'), payloadStat = await optionalStat(payload);
      if (payloadStat && (!payloadStat.isDirectory() || payloadStat.isSymbolicLink())) return undefined;
      const visit = async (folder: string, prefix = ''): Promise<boolean> => {
        for (const name of await fs.readdir(folder)) {
          this.assertActive();
          const relative = prefix + name, file = path.join(folder, name), info = await fs.lstat(file);
          if (info.isSymbolicLink()) return false;
          if (info.isDirectory()) {
            if (!directories.has(relative) || !await visit(file, relative + '/')) return false;
            plan.directories.push({ file, stat: info });
          } else {
            const expected = Object.hasOwn(release.files, relative) && release.files[relative];
            if (!info.isFile() || info.nlink !== 1 || !expected || info.size > expected.size) return false;
            plan.files.push({ file, stat: info });
          }
        }
        return true;
      };
      if (payloadStat) {
        if (!await visit(payload)) return undefined;
        plan.directories.push({ file: payload, stat: payloadStat });
      }
      plan.directories.push({ file: directory, stat });
      if (archiveStat) plan.files.push({ file: archive, stat: archiveStat });
      return plan;
    } catch { this.assertActive(); return undefined; }
  }
  /** Only explicit install paths call this. Background/login/quit never scan. */
  private async recoverInterrupted(release: VerifiedRelease, protectedSlots: ReadonlySet<string>): Promise<void> {
    const selection = await this.cleanupSelection(); if (!selection) return;
    const receipts = this.child('transactions'); let names: string[];
    try {
      await assertSafeAncestors(receipts); names = await fs.readdir(receipts);
    } catch { this.assertActive(); return; }
    for (const name of names) {
      this.assertActive();
      if (!name.endsWith('.json')) continue;
      const slot = name.slice(0, -5); if (!transactionSlot.test(slot)) continue;
      const key = this.transactionKey(slot);
      if (protectedSlots.has(slot) || selection.slot === slot || liveTransactions.has(key)) continue;
      liveTransactions.add(key);
      try {
        if (!await this.readReceipt(slot, release)) continue;
        const plan = await this.recoverableContents(slot, release); if (!plan) continue;
        // Recheck selection and roots after the read-only tree scan. Never reclaim
        // an installed version, even if its metadata is damaged or unexpected.
        const latest = await this.cleanupSelection(); if (!latest) return;
        if (latest.slot === slot || protectedSlots.has(slot) || await this.hasMetadata(slot)) continue;
        if (!await this.readReceipt(slot, release)) continue;
        await assertSafeAncestors(receipts);
        // Do not recursively delete a stale tree: newly added unknown files must
        // survive and make rmdir fail, leaving the receipt available for recovery.
        for (const entry of [...plan.files, ...plan.directories]) {
          this.assertActive(); await assertSafeAncestors(entry.file, false);
          const stat = await fs.lstat(entry.file).catch(error => { if (error.code !== 'ENOENT') throw error; });
          if (!stat) continue;
          if (stat.isSymbolicLink() || stat.dev !== entry.stat.dev || stat.ino !== entry.stat.ino
            || stat.isDirectory() !== entry.stat.isDirectory() || stat.isFile() !== entry.stat.isFile()
            || (stat.isFile() && (stat.nlink !== 1 || stat.size !== entry.stat.size || stat.mtimeMs !== entry.stat.mtimeMs))) {
            throw new PortableRuntimeError('RUNTIME_RECOVERY_CONTENT_CHANGED', entry.file);
          }
          this.assertActive();
          if (entry.stat.isDirectory()) await fs.rmdir(entry.file); else await fs.unlink(entry.file);
        }
        this.assertActive();
        // Receipt lives outside the recursive deletion and survives any failure.
        if (!await this.readReceipt(slot, release)) throw new PortableRuntimeError('RUNTIME_RECOVERY_RECEIPT_CHANGED', name);
        await fs.unlink(this.child('transactions', name));
      } catch (error) {
        throw new AggregateError([error], 'RUNTIME_TRANSACTION_RECOVERY_FAILED', { cause: error });
      } finally { liveTransactions.delete(key); }
    }
  }
  private async writeSelection(runtime?: InstalledRuntime): Promise<void> {
    const target = this.child('active.json');
    if (!runtime) { await fs.unlink(target).catch(error => { if (error.code !== 'ENOENT') throw error; }); return; }
    const temporary = this.child(`selection-${randomUUID()}.tmp`);
    await fs.writeFile(temporary, JSON.stringify({ schema: 1, slot: runtime.slot, releaseId: runtime.release.releaseId }), { flag: 'wx', mode: 0o600 });
    try { await fs.rename(temporary, target); }
    finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }
  async load(): Promise<InstalledRuntime | undefined> { return this.loadSelection(true); }
  private async loadSelection(verifyFiles: boolean): Promise<InstalledRuntime | undefined> {
    await this.assertDirectory(false);
    let pointer: { schema?: unknown; slot?: unknown; releaseId?: unknown };
    try {
      const file = this.child('active.json'), stat = await fs.lstat(file);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 4096) throw new PortableRuntimeError('INVALID_RUNTIME_SELECTION');
      pointer = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    if (pointer.schema !== 1 || typeof pointer.slot !== 'string' || !/^[a-f0-9-]{36}$/.test(pointer.slot)) throw new PortableRuntimeError('INVALID_RUNTIME_SELECTION');
    const directory = this.child('versions', pointer.slot);
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new PortableRuntimeError('INVALID_RUNTIME_SELECTION');
    const metadata = path.join(directory, 'release.json'), metadataStat = await fs.lstat(metadata);
    if (!metadataStat.isFile() || metadataStat.isSymbolicLink() || metadataStat.size > 18 * 1024 * 1024) throw new PortableRuntimeError('INVALID_RUNTIME_METADATA');
    const release = verifyReleaseEnvelope(await fs.readFile(metadata, 'utf8'), this.options.policy);
    if (pointer.releaseId !== release.releaseId) throw new PortableRuntimeError('RUNTIME_SELECTION_MISMATCH');
    const root = path.join(directory, 'payload');
    if (verifyFiles) {
      this.emit({ phase: 'verifying', releaseId: release.releaseId });
      await verifyRuntimeInventory(root, release, this.options.network.signal);
    }
    return { root, slot: pointer.slot, release };
  }
  async ensure(bundledDirectory?: string): Promise<InstalledRuntime> {
    this.assertActive();
    if (this.active) return this.active;
    if (this.operation) return this.operation;
    this.operation = (async () => {
      // A background local check may have started just before the user's click.
      // Its missing result must not swallow that explicit download request.
      if (this.inspection) {
        try { return await this.inspection; }
        catch (error) { this.assertActive(); if (!(error instanceof PortableRuntimeError) || error.code !== 'RUNTIME_DOWNLOAD_REQUIRED') throw error; }
      }
      return this.ensureInner(true, bundledDirectory);
    })().catch(error => { this.reportFailure(error); throw error; })
      .finally(() => { this.operation = undefined; });
    return this.operation;
  }

  /** Background/login consumers never initiate downloads or retry a failed one.
   * They can share a transaction that the user has already explicitly started. */
  async ensureInstalled(): Promise<InstalledRuntime> {
    this.assertActive();
    if (this.operation) return this.operation;
    if (this.active) return this.active;
    if (this.inspection) return this.inspection;
    this.inspection = this.ensureInner(false).catch(error => {
      this.reportFailure(error);
      throw error;
    }).finally(() => { this.inspection = undefined; });
    return this.inspection;
  }

  private async ensureInner(allowDownload: boolean, bundledDirectory?: string): Promise<InstalledRuntime> {
    this.emit({ phase: 'checking' });
    const installed = await this.load();
    this.assertActive();
    if (installed) {
      this.active = installed;
      this.emit({ phase: 'ready', releaseId: installed.release.releaseId });
      return installed;
    }
    if (!allowDownload) throw new PortableRuntimeError('RUNTIME_DOWNLOAD_REQUIRED');
    // Only explicit first use may consume the installer's bundle. Updates always
    // resolve their own signed target and cannot silently revert to this version.
    if (bundledDirectory) {
      const manifest = path.join(bundledDirectory, 'release.json');
      await assertSafeAncestors(manifest, false);
      const stat = await fs.lstat(manifest);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 18 * 1024 * 1024) throw new PortableRuntimeError('INVALID_RUNTIME_METADATA');
      const envelope = await fs.readFile(manifest, 'utf8');
      const release = verifyReleaseEnvelope(envelope, { ...this.options.policy,
        fixedReleaseId: this.options.bootstrapReleaseId, ...this.options.bundlePolicy });
      return this.install({ envelope, release, bundledArchive: path.join(bundledDirectory, 'runtime.tar.gz') });
    }
    // An explicit first download installs the publisher's current signed stable
    // release, not an obsolete bootstrap followed by a second full download.
    const candidate = await this.checkUpdate();
    return this.install(candidate);
  }
  async checkUpdate(): Promise<Candidate> {
    this.assertActive();
    try { return await fetchReleaseEnvelope(this.options.updateUrl, this.options.policy, this.options.network); }
    catch (error) {
      // An update transaction reports its own failure once, including rollback.
      if (!this.operation) this.reportFailure(error, 'checking', this.active?.release.releaseId);
      throw error;
    }
  }
  /** The caller admits update entitlement before this method; URLs are never supplied by the renderer. */
  async update(): Promise<InstalledRuntime> {
    this.assertActive();
    if (this.operation) return this.operation;
    this.operation = (async () => {
      await this.inspection?.catch(() => { this.assertActive(); });
      const previous = this.active ?? await this.load();
      this.emit({ phase: 'checking', releaseId: previous?.release.releaseId });
      const candidate = await this.checkUpdate();
      if (previous && candidate.release.sequence < previous.release.sequence) throw new PortableRuntimeError('RUNTIME_DOWNGRADE_REJECTED');
      if (previous && candidate.release.releaseId === previous.release.releaseId) {
        this.active = previous; this.emit({ phase: 'ready', releaseId: previous.release.releaseId }); return previous;
      }
      return this.install(candidate, previous);
    })().catch(error => { this.reportFailure(error); throw error; })
      .finally(() => { this.operation = undefined; });
    return this.operation;
  }
  async repair(): Promise<InstalledRuntime> {
    this.assertActive();
    if (this.operation) return this.operation;
    this.operation = (async () => {
      await this.inspection?.catch(() => { this.assertActive(); });
      this.emit({ phase: 'checking', releaseId: this.active?.release.releaseId });
      // Admit the existing version's signed metadata even when its payload needs repair.
      // Invalid selection metadata may only fall back to the baseline pinned by the app.
      const selected = await this.loadSelection(false).catch(() => undefined);
      const candidate = selected ? {
        envelope: await fs.readFile(this.child('versions', selected.slot, 'release.json'), 'utf8'), release: selected.release,
      } : await fetchReleaseEnvelope(this.options.bootstrapUrl,
        { ...this.options.policy, fixedReleaseId: this.options.bootstrapReleaseId }, this.options.network);
      // A new account lifetime can repair before ensure() has populated active.
      // Verify that old payload before allowing host drain/pause/restart to use
      // its interpreter. Keep its selection separately even if it is damaged.
      const previousSelection = selected ?? this.active;
      let previous = this.active ?? selected;
      if (previous) {
        try { await verifyRuntimeInventory(previous.root, previous.release, this.options.network.signal); }
        catch (error) { this.assertActive(); previous = undefined; }
      }
      this.assertActive(); this.active = previous;
      return this.install(candidate, previous, previousSelection);
    })().catch(error => { this.reportFailure(error); throw error; })
      .finally(() => { this.operation = undefined; });
    return this.operation;
  }
  private async install(candidate: Candidate, previous?: InstalledRuntime, previousSelection = previous): Promise<InstalledRuntime> {
    this.assertActive();
    await this.assertDirectory();
    await this.recoverInterrupted(candidate.release, new Set([this.active?.slot, previous?.slot, previousSelection?.slot].filter((slot): slot is string => Boolean(slot))));
    this.assertActive();
    const slot = randomUUID(), directory = this.child('versions', slot), archivePath = this.child('downloads', slot + '.tar.gz');
    const root = path.join(directory, 'payload');
    const runtime = { root, slot, release: candidate.release };
    const receiptPath = this.child('transactions', slot + '.json'), key = this.transactionKey(slot);
    let selectionChanged = false, handoffStarted = false, receiptOwned = false, directoryOwned = false, archiveOwned = false;
    let completed = false, directoryRemoved = false;
    const failures: unknown[] = [];
    liveTransactions.add(key);
    try {
      await assertSafeAncestors(receiptPath, false);
      await fs.mkdir(path.dirname(receiptPath), { recursive: true }); await assertSafeAncestors(receiptPath, false);
      const receipt: InstallReceipt = { schema: 'dopi-hermes-install/v1', slot, releaseId: candidate.release.releaseId,
        archiveSize: candidate.release.archive.size, archiveSha256: candidate.release.archive.sha256 };
      await fs.writeFile(receiptPath, JSON.stringify(receipt), { flag: 'wx', mode: 0o600 }); receiptOwned = true;
      this.assertActive();
      await assertSafeAncestors(directory, false);
      await fs.mkdir(path.dirname(directory), { recursive: true }); await assertSafeAncestors(directory, false);
      await fs.mkdir(directory, { mode: 0o700 }); directoryOwned = true;
      const disk = await fs.statfs(directory);
      const required = (candidate.bundledArchive ? 0 : candidate.release.archive.size) + candidate.release.archive.unpackedSize + 64 * 1024 * 1024;
      if (Number(disk.bavail) * Number(disk.bsize) < required) throw new PortableRuntimeError('INSUFFICIENT_RUNTIME_DISK_SPACE');
      const verifying = () => {
        this.assertActive();
        this.emit({ phase: 'verifying', releaseId: candidate.release.releaseId });
      };
      if (candidate.bundledArchive) {
        verifying();
        // The extractor verifies the compressed stream and each signed member.
        // The installer's read-only source never belongs to transaction cleanup.
        await extractReleaseArchive(candidate.bundledArchive, candidate.release, {
          destination: root, signal: this.options.network.signal, limits: this.options.network.limits,
        });
      } else {
        this.emit({ phase: 'downloading', releaseId: candidate.release.releaseId, bytes: 0, total: candidate.release.archive.size });
        await downloadAndExtractRelease(candidate.release, { ...this.options.network, archivePath, destination: root,
          onProgress: (bytes, total) => { archiveOwned = true; this.emit({ phase: 'downloading', releaseId: candidate.release.releaseId, bytes, total }); },
          onArchiveVerified: () => { archiveOwned = true; verifying(); } });
      }
      this.assertActive();
      await verifyRuntimeInventory(root, candidate.release, this.options.network.signal);
      this.assertActive();
      await this.options.preflight(runtime);
      this.assertActive();
      // Candidate imports must not write code or runtime state into the sealed payload.
      await verifyRuntimeInventory(root, candidate.release, this.options.network.signal);
      this.assertActive();
      await fs.writeFile(path.join(directory, 'release.json'), candidate.envelope, { flag: 'wx', mode: 0o600 });
      this.emit({ phase: 'starting', releaseId: candidate.release.releaseId });
      // Leave the healthy process running throughout download and preflight.
      // The host now drains its official queues and pauses only its owned processes.
      handoffStarted = true;
      await this.options.beforeActivate?.(runtime, previous);
      this.assertActive();
      await this.writeSelection(runtime); selectionChanged = true;
      // Activation may resolve the selected interpreter while restarting its owned process.
      // Publish only after signature, complete inventory and candidate import checks passed.
      this.active = runtime;
      await this.options.activate(runtime, previous);
      this.assertActive();
      this.options.commit?.(runtime, previous);
      this.emit({ phase: 'ready', releaseId: candidate.release.releaseId });
      completed = true;
    } catch (error) {
      failures.push(error);
      if (selectionChanged || handoffStarted) {
        this.active = previous;
        if (selectionChanged) {
          try { await this.writeSelection(previousSelection); } catch (restoreError) { failures.push(restoreError); }
        }
        try { await this.options.rollback(previous); } catch (restoreError) { failures.push(restoreError); }
      }
      // The random slot is owned by this operation. Never remove prior runtimes or user data.
      try {
        const owned = this.child('versions', slot);
        if (owned !== directory) throw new PortableRuntimeError('INVALID_RUNTIME_STORE_PATH');
        if (directoryOwned) {
          const selection = await this.cleanupSelection();
          if (!selection || selection.slot === slot || this.active?.slot === slot) throw new PortableRuntimeError('RUNTIME_TRANSACTION_SELECTION_PROTECTED', slot);
          await assertSafeAncestors(owned, false);
          const stat = await fs.lstat(owned).catch(error => { if (error.code !== 'ENOENT') throw error; });
          if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new PortableRuntimeError('UNSAFE_RUNTIME_TRANSACTION', owned);
          if (stat) await fs.rm(owned, { recursive: true });
        }
        directoryRemoved = true;
      } catch (cleanupError) { failures.push(cleanupError); }
    }

    // Keep the original failure alongside rollback and cleanup diagnostics.
    try {
      if (archiveOwned) {
        await assertSafeAncestors(archivePath, false);
        const stat = await fs.lstat(archivePath).catch(error => { if (error.code !== 'ENOENT') throw error; });
        if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > candidate.release.archive.size)) throw new PortableRuntimeError('UNSAFE_RUNTIME_TRANSACTION', archivePath);
        if (stat) await fs.unlink(archivePath);
      }
      if (receiptOwned && (completed || directoryRemoved)) {
        await assertSafeAncestors(archivePath, false);
        const remainingArchive = await fs.lstat(archivePath).catch(error => { if (error.code !== 'ENOENT') throw error; });
        if (remainingArchive) throw new PortableRuntimeError('RUNTIME_TRANSACTION_ARCHIVE_REMAINS', archivePath);
        if (!completed) {
          const remainingDirectory = await fs.lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error; });
          if (remainingDirectory) throw new PortableRuntimeError('RUNTIME_TRANSACTION_DIRECTORY_REMAINS', directory);
        }
        if (!await this.readReceipt(slot, candidate.release)) throw new PortableRuntimeError('RUNTIME_RECOVERY_RECEIPT_CHANGED', receiptPath);
        await fs.unlink(receiptPath);
      }
    } catch (error) { failures.push(error); }
    finally { liveTransactions.delete(key); }
    if (!completed && failures.length === 1) throw failures[0];
    if (failures.length) throw new AggregateError(failures, 'RUNTIME_RECOVERY_INCOMPLETE', { cause: failures[0] });
    return runtime;
  }
  private reportFailure(error: unknown, failedPhase = this.status.phase, releaseId = this.status.releaseId): void {
    if (error instanceof PortableRuntimeError && error.code === 'RUNTIME_DOWNLOAD_REQUIRED') { this.emit({ phase: 'missing' }); return; }
    // A manual request waiting on the same local inspection must not replace
    // its true failed stage with the already-emitted "error" stage.
    if (this.status.phase === 'error' && error === this.lastFailure) return;
    this.lastFailure = error;
    const occurredAt = new Date().toISOString();
    this.emit({ phase: 'error', error: this.error(error), releaseId, failedPhase, occurredAt, sourceFailure: portableSourceFailure(error),
      details: formatPortableRuntimeError(error, { phase: failedPhase, releaseId, occurredAt }) });
  }
  private error(error: unknown): string { return error instanceof Error ? error.message : '运行环境准备失败'; }
}
