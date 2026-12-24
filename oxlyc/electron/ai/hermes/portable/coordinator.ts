import { PortableRuntimeStore, type DownloadConfiguration, type InstalledRuntime, type RuntimeProgress, type StoreOptions } from './store';

export type PortableRuntimeHost = {
  assertAccount(): void;
  assertUpdateAccess(): void;
  hasRunning(): boolean;
  select(runtime: InstalledRuntime | undefined): void;
  /** Snapshot the actual active distribution, which may differ from the signed store's pointer. */
  captureRollbackSelection?(previous?: InstalledRuntime): { hasRuntime: boolean; restore(): void };
  preflight(runtime: InstalledRuntime, signal: AbortSignal): Promise<void>;
  prepareUpdate(): Promise<void>;
  pauseUpdate(): Promise<void>;
  suspend(): Promise<void>;
  cancelPreparation(): void;
  resumeStartup(): void;
  restartForValidation(signal: AbortSignal): Promise<void>;
  progress(progress: RuntimeProgress): void;
};
type Configuration = Omit<StoreOptions, 'preflight' | 'beforeActivate' | 'activate' | 'commit' | 'rollback' | 'onProgress'>;

/** Account lifetime and process handoff surround the signed immutable store.
 * The host retains Hermes' own queue/drain/startup protocol and user data. */
export class PortableRuntimeCoordinator {
  private controller?: AbortController;
  private store?: PortableRuntimeStore;
  private pending = new Set<Promise<unknown>>();
  private retired: Promise<unknown> = Promise.resolve();
  private closed = false;
  private resumeOnNextEnsure = false;
  private handoffStore?: PortableRuntimeStore;
  private status: RuntimeProgress = { phase: 'missing' };

  constructor(private readonly configuration: Configuration, private readonly host: PortableRuntimeHost) {}

  snapshot(): RuntimeProgress { return { ...this.status }; }
  current(): InstalledRuntime | undefined { return this.store?.current(); }
  assertDownloadsIdle(): void {
    this.host.assertAccount();
    if (this.closed) throw Error('RUNTIME_HOST_CLOSED');
    if (this.pending.size) throw Error('RUNTIME_OPERATION_IN_PROGRESS');
  }
  /** Change only future transport. Keep the admitted slot and running process. */
  configureDownloads(configuration: DownloadConfiguration): void {
    this.assertDownloadsIdle();
    this.store?.configureDownloads(configuration);
    this.configuration.bootstrapUrl = configuration.bootstrapUrl;
    this.configuration.bootstrapReleaseId = configuration.bootstrapReleaseId;
    this.configuration.updateUrl = configuration.updateUrl;
    this.configuration.network = { ...this.configuration.network, ...configuration.network };
  }

  private async getStore(): Promise<PortableRuntimeStore> {
    this.host.assertAccount();
    if (this.closed) throw Error('RUNTIME_HOST_CLOSED');
    await this.retired;
    this.host.assertAccount();
    if (this.closed) throw Error('RUNTIME_HOST_CLOSED');
    if (this.store && !this.controller?.signal.aborted) return this.store;
    const controller = new AbortController(); this.controller = controller;
    const active = () => { controller.signal.throwIfAborted(); this.host.assertAccount(); };
    let processHandoff = false;
    let rollbackSelection: { hasRuntime: boolean; restore(): void } | undefined;
    const store = new PortableRuntimeStore({ ...this.configuration,
      network: { ...this.configuration.network, signal: controller.signal },
      onProgress: progress => {
        if (this.controller !== controller || controller.signal.aborted) return;
        this.status = progress; this.host.progress(progress);
      },
      preflight: async runtime => { active(); await this.host.preflight(runtime, controller.signal); active(); },
      beforeActivate: async (runtime, previous) => {
        processHandoff = false;
        rollbackSelection = this.host.captureRollbackSelection?.(previous)
          ?? { hasRuntime: Boolean(previous), restore: () => this.host.select(previous) };
        active();
        // Initial consumers can already have a dashboard promise waiting on
        // this transaction. Draining that promise would await ourselves.
        // With no verified old payload, never invoke its Python to pause it.
        if (!rollbackSelection.hasRuntime) {
          if (this.host.hasRunning()) throw Error('RUNTIME_REPAIR_REQUIRES_RESTART');
          return;
        }
        if (rollbackSelection.hasRuntime && (!previous || runtime.release.releaseId !== previous.release.releaseId)) this.host.assertUpdateAccess();
        this.handoffStore = store;
        await this.host.prepareUpdate(); active();
        await this.host.pauseUpdate();
        // A failed/partly acknowledged pause may still be draining old tasks.
        // Never turn that failure into a forced restart of their processes.
        processHandoff = true;
        active();
        await this.host.suspend(); active();
      },
      activate: async (runtime, previous) => {
        active(); this.host.select(runtime);
        // The manager's internal validation context can start/probe this
        // selected candidate while all external task admission stays closed.
        if (rollbackSelection?.hasRuntime || previous) { await this.host.restartForValidation(controller.signal); active(); }
      },
      commit: () => {
        active(); this.host.resumeStartup(); this.resumeOnNextEnsure = false;
        if (this.handoffStore === store) this.handoffStore = undefined;
      },
      rollback: async previous => {
        if (rollbackSelection) rollbackSelection.restore(); else this.host.select(previous);
        if (!processHandoff) {
          // A refused/partially drained pause never earns permission to stop
          // another running task. Leave those old processes alone.
          this.host.cancelPreparation();
          if (this.handoffStore === store) this.handoffStore = undefined;
          return;
        }
        // Selection can be restored after logout, but no new process may start.
        if (controller.signal.aborted || this.closed) return;
        active(); await this.host.restartForValidation(controller.signal); active();
        this.host.resumeStartup(); this.resumeOnNextEnsure = false;
        if (this.handoffStore === store) this.handoffStore = undefined;
      },
    });
    this.store = store;
    return store;
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    this.pending.add(promise);
    void promise.finally(() => this.pending.delete(promise)).catch(() => undefined);
    return promise;
  }

  ensure(bundledDirectory?: string): Promise<InstalledRuntime> {
    return this.ensureSelected(true, bundledDirectory);
  }

  /** Passive consumers may use a verified local runtime, never auto-download it. */
  ensureInstalled(): Promise<InstalledRuntime> {
    return this.ensureSelected(false);
  }

  /** Official builds may borrow verified tools without changing the active distribution. */
  toolchain(allowDownload = false): Promise<InstalledRuntime> {
    return this.track((async () => {
      const store = await this.getStore();
      const runtime = await (allowDownload ? store.ensure() : store.ensureInstalled());
      this.controller?.signal.throwIfAborted(); this.host.assertAccount();
      return runtime;
    })());
  }

  private ensureSelected(allowDownload: boolean, bundledDirectory?: string): Promise<InstalledRuntime> {
    return this.track((async () => {
      const store = await this.getStore();
      const runtime = await (allowDownload ? store.ensure(bundledDirectory) : store.ensureInstalled());
      if (store !== this.store) throw Error('RUNTIME_OPERATION_CANCELLED');
      this.controller?.signal.throwIfAborted(); this.host.assertAccount();
      // Loading an already installed version also verifies every admitted byte.
      this.host.select(runtime);
      if (this.resumeOnNextEnsure && this.handoffStore !== store) { this.host.resumeStartup(); this.resumeOnNextEnsure = false; }
      return runtime;
    })());
  }

  checkUpdate(allowInitialStable = false): ReturnType<PortableRuntimeStore['checkUpdate']> {
    return this.track((async () => {
      const store = await this.getStore();
      // The main process alone can request this exception, and a new local
      // selection between UI check and download restores normal update gating.
      if (!allowInitialStable || store.current() || await store.load()) this.host.assertUpdateAccess();
      return store.checkUpdate();
    })());
  }

  update(): Promise<InstalledRuntime> {
    return this.track((async () => {
      this.host.assertUpdateAccess();
      const store = await this.getStore();
      this.host.assertUpdateAccess();
      return store.update();
    })());
  }

  repair(): Promise<InstalledRuntime> {
    return this.track((async () => {
      const store = await this.getStore();
      const runtime = await store.repair();
      if (store !== this.store) throw Error('RUNTIME_OPERATION_CANCELLED');
      this.controller?.signal.throwIfAborted(); this.host.assertAccount();
      this.host.select(runtime);
      if (this.resumeOnNextEnsure && this.handoffStore !== store) { this.host.resumeStartup(); this.resumeOnNextEnsure = false; }
      return runtime;
    })());
  }

  /** A new authenticated session waits for the old transaction's cleanup. */
  cancel(): void {
    this.controller?.abort(Error('RUNTIME_OPERATION_CANCELLED'));
    this.retired = Promise.allSettled([...this.pending]);
    this.store = undefined;
    this.resumeOnNextEnsure = true;
    this.status = { phase: 'missing' };
  }

  close(): void { this.closed = true; this.cancel(); }
}
