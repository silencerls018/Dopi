import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { OfficialRuntimeTrust, type OfficialInstalledRuntime, type OfficialReleaseIdentity } from './officialRuntimeTrust';
import { buildOfficialRuntime } from './officialRuntimeBuilder';
import { fetchOfficialHermesRelease, fetchOfficialHermesReleaseAt } from './officialRelease';
import { assertSafeAncestors } from './portable/archive';
import type { InstalledRuntime, RuntimeProgress } from './portable/store';
import { getSelectedPortableRuntime, selectPortableRuntime, type ManagedInstalledRuntime } from './portableRuntimeBinding';
import type { HermesRuntimeManager } from './runtimeManager';
import { hermesTargetIsOlder } from './runtimeUpdate';
import { formatPortableRuntimeError, sanitizePortableRuntimeDiagnosticText } from './portable/diagnostics';

type Options = {
  directory: string;
  buildTemporaryDirectory?: string;
  manager: HermesRuntimeManager;
  assertAccount(): void;
  assertUpdateAccess(): void;
  toolchain(allowDownload: boolean): Promise<InstalledRuntime>;
  assertRelease?(release: OfficialReleaseIdentity, base: InstalledRuntime): void;
  prepareCandidate?(base: InstalledRuntime, root: string, release: OfficialReleaseIdentity, signal: AbortSignal): Promise<void>;
  progress(progress: RuntimeProgress): void;
};

/** Official releases have their own locally authenticated build inventory.
 * Publisher-signed stable slots and user/profile data are never modified. */
export class OfficialRuntimeController {
  private trust: OfficialRuntimeTrust;
  private active?: OfficialInstalledRuntime;
  private loaded = false;
  private loading?: Promise<OfficialInstalledRuntime | undefined>;
  private controller?: AbortController;
  private pending?: Promise<unknown>;
  private retired: Promise<unknown> = Promise.resolve();
  private closed = false;
  private generation = 0;
  private status?: RuntimeProgress;
  private recoveryIdentity?: OfficialReleaseIdentity;
  private selectedOnDisk = false;

  constructor(private readonly options: Options) { this.trust = new OfficialRuntimeTrust(options.directory); }
  current(): OfficialInstalledRuntime | undefined { return this.active; }
  selectedIdentityStatus(): OfficialReleaseIdentity | undefined { return this.recoveryIdentity; }
  hasSelectedDistribution(): boolean { return Boolean(this.active || this.selectedOnDisk); }
  snapshot(): RuntimeProgress | undefined { return this.status && { ...this.status }; }
  busy(): boolean { return Boolean(this.pending || this.loading); }
  private assertActive(signal?: AbortSignal): void {
    signal?.throwIfAborted();
    if (this.closed) throw Error('RUNTIME_HOST_CLOSED');
    this.options.assertAccount();
  }
  private emit(status: RuntimeProgress): void { this.status = status; this.options.progress(status); }
  private selection(): string { return path.join(this.options.directory, 'active.json'); }

  private async selectedSlot(): Promise<string | undefined> {
    this.assertActive();
    const file = this.selection(); await assertSafeAncestors(file, false);
    let pointer: { schema?: unknown; slot?: unknown };
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1024) throw Error('INVALID_OFFICIAL_RUNTIME_SELECTION');
      pointer = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    if (!pointer || Object.keys(pointer).sort().join(',') !== 'schema,slot' || pointer.schema !== 1 || typeof pointer.slot !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(pointer.slot))
      throw Error('INVALID_OFFICIAL_RUNTIME_SELECTION');
    return pointer.slot;
  }

  /** Recovery metadata is never admitted as executable code. */
  async hasStoredSelection(): Promise<boolean> { return Boolean(await this.selectedSlot()); }
  async selectedIdentity(signal?: AbortSignal): Promise<OfficialReleaseIdentity | undefined> {
    const generation = this.generation;
    const slot = await this.selectedSlot(); this.assertActive(signal);
    const identity = slot ? await this.trust.readIdentity(path.join(this.options.directory, 'versions', slot), signal) : undefined;
    this.assertActive(signal); if (generation !== this.generation) throw Error('RUNTIME_OPERATION_CANCELLED');
    this.recoveryIdentity = identity; this.selectedOnDisk = Boolean(slot);
    return identity;
  }

  async load(): Promise<OfficialInstalledRuntime | undefined> {
    await this.retired; this.assertActive();
    if (this.loaded) return this.active;
    if (this.loading) return this.loading;
    const generation = this.generation;
    this.loading = (async () => {
      await this.retired; this.assertActive();
      const slot = await this.selectedSlot();
      if (!slot) {
        this.assertActive();
        if (generation !== this.generation) throw Error('RUNTIME_OPERATION_CANCELLED');
        this.loaded = true; return undefined;
      }
      let runtime: OfficialInstalledRuntime;
      try { runtime = await this.trust.load(path.join(this.options.directory, 'versions', slot)); }
      catch (error) {
        // Keep only authenticated metadata for the repair UI. It never grants
        // executable admission to a damaged payload.
        const identity = await this.trust.readIdentity(path.join(this.options.directory, 'versions', slot)).catch(() => undefined);
        this.assertActive(); if (generation !== this.generation) throw Error('RUNTIME_OPERATION_CANCELLED', { cause: error });
        this.recoveryIdentity = identity; this.selectedOnDisk = true;
        this.emit({ phase: 'error', failedPhase: 'verifying', error: sanitizePortableRuntimeDiagnosticText(error instanceof Error ? error.message : String(error)),
          details: formatPortableRuntimeError(error), occurredAt: new Date().toISOString() });
        throw error;
      }
      this.assertActive();
      if (generation !== this.generation) throw Error('RUNTIME_OPERATION_CANCELLED');
      this.active = runtime; this.loaded = true;
      this.selectedOnDisk = true; this.recoveryIdentity = { ...runtime.release.hermes, tagName: runtime.release.tagName };
      selectPortableRuntime(runtime);
      this.options.manager.resumeStartup();
      this.emit({ phase: 'ready', releaseId: runtime.release.releaseId });
      return runtime;
    })().finally(() => { this.loading = undefined; });
    return this.loading;
  }

  private async writeSelection(runtime?: OfficialInstalledRuntime): Promise<void> {
    const target = this.selection(); await assertSafeAncestors(target, false);
    await fs.mkdir(this.options.directory, { recursive: true });
    const existing = await fs.lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1)) throw Error('INVALID_OFFICIAL_RUNTIME_SELECTION');
    if (!runtime) { await fs.unlink(target).catch(error => { if (error.code !== 'ENOENT') throw error; }); return; }
    const temporary = path.join(this.options.directory, `selection-${randomUUID()}.tmp`);
    await fs.writeFile(temporary, JSON.stringify({ schema: 1, slot: runtime.slot }), { flag: 'wx', mode: 0o600 });
    try { await fs.rename(temporary, target); }
    finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }

  private run<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.assertActive();
    if (this.pending) return Promise.reject(Error('RUNTIME_OPERATION_IN_PROGRESS'));
    const controller = new AbortController(); this.controller = controller;
    const pending = (async () => { await this.retired; this.assertActive(controller.signal); return action(controller.signal); })();
    this.pending = pending;
    void pending.finally(() => { if (this.pending === pending) this.pending = undefined; }).catch(() => undefined);
    return pending;
  }

  checkLatest(): Promise<OfficialReleaseIdentity> {
    return this.run(signal => fetchOfficialHermesRelease(signal));
  }

  install(identity?: OfficialReleaseIdentity): Promise<OfficialInstalledRuntime> {
    const generation = this.generation;
    return this.run(async signal => {
      // A repair exception is earned only by the locally authenticated current
      // identity. Caller-provided metadata alone never grants update access.
      if (identity) {
        const selected = await this.selectedIdentity(signal);
        if (!selected || selected.version !== identity.version || selected.sha !== identity.sha || selected.tagName !== identity.tagName)
          throw Error('OFFICIAL_RELEASE_IDENTITY_CHANGED');
      } else this.options.assertUpdateAccess();
      let previousOfficial: OfficialInstalledRuntime | undefined;
      try {
        previousOfficial = await this.load(); this.assertActive(signal);
        if (previousOfficial) previousOfficial = await this.trust.load(path.dirname(previousOfficial.root), signal);
      } catch (error) {
        this.assertActive(signal);
        if (!identity) throw error;
        // Damaged code cannot be used for the native pause verb. Only a cold
        // explicit repair may rebuild it without executing that old payload.
        if (this.options.manager.hasRunningProcesses()) throw Error('RUNTIME_REPAIR_REQUIRES_RESTART', { cause: error });
        this.active = undefined; this.loaded = false; previousOfficial = undefined;
      }
      this.assertActive(signal);
      const release = identity ? await fetchOfficialHermesReleaseAt(identity, signal) : await fetchOfficialHermesRelease(signal);
      this.assertActive(signal);
      let base: InstalledRuntime;
      const hasOfficialSelection = Boolean(previousOfficial || identity);
      try { base = await this.options.toolchain(!hasOfficialSelection); }
      catch (error) {
        if (hasOfficialSelection && (error as { code?: string }).code === 'RUNTIME_DOWNLOAD_REQUIRED') throw Error('OFFICIAL_RUNTIME_TOOLCHAIN_MISSING', { cause: error });
        throw error;
      }
      this.assertActive(signal);
      const previous: ManagedInstalledRuntime = previousOfficial ?? base;
      this.options.assertRelease?.(release, base);
      if (!identity && hermesTargetIsOlder(previous.release.hermes.version, release.version)) throw Error('RUNTIME_DOWNGRADE_REJECTED');
      const slot = randomUUID(), versionDirectory = path.join(this.options.directory, 'versions', slot);
      await assertSafeAncestors(versionDirectory, false);
      await fs.mkdir(versionDirectory, { recursive: true });
      let candidate: OfficialInstalledRuntime | undefined;
      let handedOff = false;
      let preserveCandidate = false;
      try {
        this.emit({ phase: 'downloading', percent: 0, message: '正在准备官方运行环境…', releaseId: `official-${release.version}` });
        const built = await buildOfficialRuntime({ base, candidateRoot: path.join(versionDirectory, 'payload'), release, signal,
          temporaryDirectory: this.options.buildTemporaryDirectory,
          onProgress: progress => this.emit({ phase: progress.phase === 'downloading' ? 'downloading' : 'verifying',
            percent: Math.max(0, Math.min(89, progress.percent)), message: progress.message,
            releaseId: `official-${release.version}` }) });
        this.assertActive(signal);
        await this.options.prepareCandidate?.(base, path.join(versionDirectory, 'payload'), release, signal);
        this.assertActive(signal);
        this.emit({ phase: 'verifying', percent: 90, message: '正在验证官方环境和应用接口…', releaseId: `official-${release.version}` });
        candidate = await this.trust.create(versionDirectory, release, built.runtime, signal);
        await this.options.manager.verifyPortableCandidate(candidate, signal); this.assertActive(signal);
        // A candidate process is not allowed to modify its admitted program files.
        candidate = await this.trust.load(versionDirectory, signal); this.assertActive(signal);
        if (!identity) this.options.assertUpdateAccess();
        await this.options.manager.prepareForUpdate(); this.assertActive(signal);
        await this.options.manager.pauseForUpdate(); handedOff = true; this.assertActive(signal);
        await this.options.manager.suspendForUpdate(); this.assertActive(signal);
        selectPortableRuntime(candidate);
        this.emit({ phase: 'starting', percent: 95, message: '正在切换并验证服务启动…', releaseId: candidate.release.releaseId });
        await this.options.manager.restartForUpdateValidation(signal); this.assertActive(signal);
        candidate = await this.trust.load(versionDirectory, signal); this.assertActive(signal);
        await this.writeSelection(candidate); this.assertActive(signal);
        this.active = candidate; this.loaded = true; preserveCandidate = true;
        this.selectedOnDisk = true; this.recoveryIdentity = { ...candidate.release.hermes, tagName: candidate.release.tagName };
        this.options.manager.resumeStartup();
        this.emit({ phase: 'ready', percent: 100, releaseId: candidate.release.releaseId });
        return candidate;
      } catch (error) {
        // A failed process-tree cleanup means a build child may still own this
        // directory. Retain it until termination can be confirmed.
        if ((error as { preserveCandidate?: boolean })?.preserveCandidate) preserveCandidate = true;
        if (handedOff) {
          try {
            await this.options.manager.suspendForUpdate();
            selectPortableRuntime(previous);
            await this.writeSelection(previousOfficial);
            this.active = previousOfficial; this.loaded = true;
            this.selectedOnDisk = Boolean(previousOfficial);
            this.recoveryIdentity = previousOfficial && { ...previousOfficial.release.hermes, tagName: previousOfficial.release.tagName };
            if (!signal.aborted && !this.closed) {
              this.options.assertAccount();
              await this.options.manager.restartForUpdateValidation(signal);
              this.options.manager.resumeStartup();
            }
          } catch (rollback) {
            preserveCandidate = true;
            throw new AggregateError([error, rollback], 'OFFICIAL_RUNTIME_ROLLBACK_FAILED', { cause: rollback });
          }
        }
        throw error;
      } finally {
        this.options.manager.cancelUpdatePreparation();
        if (!preserveCandidate) {
          const root = path.resolve(versionDirectory), allowed = path.resolve(this.options.directory, 'versions') + path.sep;
          if (root.startsWith(allowed)) await fs.rm(root, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    }).catch(error => {
      if (!this.closed && generation === this.generation) this.emit({ phase: 'error',
        failedPhase: this.status?.phase, error: sanitizePortableRuntimeDiagnosticText(error instanceof Error ? error.message : String(error)),
        details: formatPortableRuntimeError(error), occurredAt: new Date().toISOString() });
      throw error;
    });
  }

  /** Explicit stable selection is a distribution switch, never a waiver of the
   * signed store's sequence check. The caller already re-fetched signed stable. */
  switchToStable(runtime: InstalledRuntime): Promise<void> {
    return this.run(async signal => {
      const previous = this.active;
      if (!previous) {
        // Also clears an unusable official selector after an explicitly
        // requested signed-stable recovery; no damaged payload is executed.
        await this.writeSelection(); this.assertActive(signal);
        this.active = undefined; this.loaded = true; this.status = undefined;
        this.selectedOnDisk = false; this.recoveryIdentity = undefined;
        selectPortableRuntime(runtime); this.options.manager.resumeStartup(); return;
      }
      const selected = getSelectedPortableRuntime();
      const alreadySelected = selected?.root === runtime.root;
      let handedOff = false;
      try {
        if (!alreadySelected) {
          await this.options.manager.prepareForUpdate(); this.assertActive(signal);
          await this.options.manager.pauseForUpdate(); handedOff = true; this.assertActive(signal);
          await this.options.manager.suspendForUpdate(); this.assertActive(signal);
          selectPortableRuntime(runtime);
          await this.options.manager.restartForUpdateValidation(signal); this.assertActive(signal);
        }
        await this.writeSelection(); this.assertActive(signal);
        this.active = undefined; this.loaded = true; this.status = undefined;
        this.selectedOnDisk = false; this.recoveryIdentity = undefined;
        this.options.manager.resumeStartup();
      } catch (error) {
        if (handedOff || alreadySelected) {
          await this.options.manager.suspendForUpdate(); selectPortableRuntime(previous);
          await this.writeSelection(previous);
          if (!signal.aborted && !this.closed) {
            this.options.assertAccount();
            await this.options.manager.restartForUpdateValidation(signal); this.options.manager.resumeStartup();
          }
        }
        throw error;
      } finally { this.options.manager.cancelUpdatePreparation(); }
    });
  }

  cancel(): void {
    this.generation++;
    this.controller?.abort(Error('RUNTIME_OPERATION_CANCELLED'));
    const pending = this.pending, loading = this.loading;
    this.retired = Promise.allSettled([this.retired, pending, loading]);
    this.active = undefined; this.loaded = false; this.status = undefined;
    this.selectedOnDisk = false; this.recoveryIdentity = undefined;
  }
  close(): void { this.closed = true; this.cancel(); }
}
