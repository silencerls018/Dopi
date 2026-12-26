import { beforeEach, expect, it, vi } from 'vitest';
import type { RuntimeProgress } from './portable/store';
import type { PortableRuntimeCoordinator } from './portable/coordinator';
import type { OfficialRuntimeController } from './officialRuntimeController';
import type { prepareHermesRuntimeStorage } from './runtimeStorage';

type CoordinatorConfiguration = ConstructorParameters<typeof PortableRuntimeCoordinator>[0];
type OfficialOptions = ConstructorParameters<typeof OfficialRuntimeController>[0];
type StorageArgs = Parameters<typeof prepareHermesRuntimeStorage>;
type CoordinatorHost = {
  progress(value: RuntimeProgress): void;
  captureRollbackSelection(previous: typeof runtime): { hasRuntime: boolean; restore(): void };
};

const state = vi.hoisted(() => ({
  authenticated: true, current: undefined as typeof runtime | undefined, progress: undefined as CoordinatorHost['progress'] | undefined,
  status: { phase: 'missing' } as RuntimeProgress, send: vi.fn(), start: vi.fn(), ensure: vi.fn(), installed: vi.fn(), repair: vi.fn(), binding: vi.fn(), suspend: vi.fn(),
  source: 'github' as 'github' | 'cnb', writeSource: vi.fn(), configure: vi.fn(), idle: vi.fn(),
  paid: true, update: vi.fn(), check: vi.fn(), toolchain: vi.fn(), official: undefined as typeof officialRuntime | undefined,
  officialInstall: vi.fn(), officialCheck: vi.fn(), officialSwitch: vi.fn(), officialBusy: false,
  coordinatorHost: undefined as CoordinatorHost | undefined,
  officialLoad: vi.fn(), officialIdentity: vi.fn(), officialStored: vi.fn(), hasRunning: vi.fn(),
  officialProgress: undefined as RuntimeProgress | undefined,
  prepareStorage: vi.fn(), acknowledgeStorage: vi.fn(), storageOptions: undefined as StorageArgs[2],
  coordinatorConfiguration: undefined as CoordinatorConfiguration | undefined, officialOptions: undefined as OfficialOptions | undefined, appName: 'oxlyc',
}));
vi.mock('electron', () => ({
  app: { isPackaged: true, getName: () => state.appName,
    getPath: (name: string) => name === 'exe' ? 'E:/Apps/DOPI/DOPI.exe' : 'C:/isolated-test-user', getVersion: () => '0.19.15' },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: state.send } }] },
}));
vi.mock('./runtimeStorage', () => ({
  resolveHermesRuntimeStorage: () => ({ installDir: 'E:/Apps/DOPI', root: 'E:/Apps/DOPI.hermes-runtime',
    stable: 'E:/Apps/DOPI.hermes-runtime/stable', official: 'E:/Apps/DOPI.hermes-runtime/official',
    build: 'E:/Apps/DOPI.hermes-runtime/build', legacyStable: 'C:/isolated-test-user/hermes-runtime',
    legacyOfficial: 'C:/isolated-test-user/hermes-runtime-official' }),
  prepareHermesRuntimeStorage: (...args: StorageArgs) => { state.storageOptions = args[2]; return state.prepareStorage(...args); },
  acknowledgeLegacyOfficialSelection: state.acknowledgeStorage,
}));
vi.mock('./portable/config', async importOriginal => ({ ...await importOriginal<typeof import('./portable/config')>(),
  PORTABLE_BUNDLE_POLICY: { fixedReleaseId: 'test', minimumSequence: 5 }, portableReleasePolicy: () => ({}),
  parsePortableRuntimeSource: (source: unknown) => { if (source !== 'github' && source !== 'cnb') throw Error('INVALID_RUNTIME_DOWNLOAD_SOURCE'); return source; },
  portableDownloadConfiguration: (source: string) => ({ bootstrapReleaseId: 'test', bootstrapUrl: `https://${source}.invalid/bootstrap`, updateUrl: `https://${source}.invalid/update`, network: {} }),
  explainPortableRuntimeError: () => 'Agent 准备失败，请重试。' }));
vi.mock('./portable/sourcePreference', () => ({ readPortableRuntimeSource: () => state.source, writePortableRuntimeSource: state.writeSource }));
vi.mock('./portableRuntimeBinding', () => ({ configurePortableRuntimeBinding: state.binding, selectPortableRuntime: vi.fn() }));
vi.mock('./runtimeManager', () => ({ hermesRuntimeManager: { start: state.start, suspendForUpdate: state.suspend, hasRunningProcesses: state.hasRunning } }));
vi.mock('./officialRuntimeController', () => ({ OfficialRuntimeController: class {
  constructor(options: OfficialOptions) { state.officialOptions = options; }
  current() { return state.official; }
  hasSelectedDistribution() { return Boolean(state.official); }
  selectedIdentityStatus() { return state.official?.release.hermes; }
  snapshot() { return state.officialProgress; }
  busy() { return state.officialBusy; }
  load() { return state.officialLoad(); }
  selectedIdentity() { return state.officialIdentity(); }
  hasStoredSelection() { return state.officialStored(); }
  install(identity?: unknown) { return state.officialInstall(identity); }
  checkLatest() { return state.officialCheck(); }
  switchToStable(runtime: unknown) { return state.officialSwitch(runtime); }
  cancel() { state.official = undefined; }
  close() { this.cancel(); }
} }));
vi.mock('./portable/coordinator', () => ({ PortableRuntimeCoordinator: class {
  constructor(configuration: CoordinatorConfiguration, host: CoordinatorHost) { state.coordinatorConfiguration = configuration; state.progress = host.progress; state.coordinatorHost = host; }
  snapshot() { return { ...state.status }; }
  current() { return state.current; }
  assertDownloadsIdle() { state.idle(); }
  configureDownloads(configuration: unknown) { state.configure(configuration); }
  ensure() { return state.ensure(); }
  ensureInstalled() { return state.installed(); }
  repair() { return state.repair(); }
  toolchain(allowDownload?: boolean) { return state.toolchain(allowDownload); }
  checkUpdate(initial?: boolean) { return state.check(initial); }
  update() { return state.update(); }
  cancel() { state.current = undefined; state.status = { phase: 'missing' }; }
  close() { this.cancel(); }
} }));

const runtime = { release: { releaseId: 'verified-local-package', sequence: 1, archive: { sha256: 'f'.repeat(64) }, hermes: { version: '0.22.5', sha: 'a'.repeat(40) } } };
const officialRuntime = { release: { distribution: 'official', releaseId: 'official-0.22.6', tagName: 'v0.22.6', hermes: { version: '0.22.6', sha: 'b'.repeat(40) } } };
async function selectReady() { state.current = runtime; state.status = { phase: 'ready', releaseId: runtime.release.releaseId }; state.progress?.(state.status); return runtime; }
function deferred() { let resolve!: () => void, reject!: (error: Error) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
async function load(prepared?: () => void | Promise<void>) { const host = await import('./portableRuntimeHost'); host.initializePortableHermesRuntime(prepared); return host; }
beforeEach(() => {
  vi.resetModules(); state.authenticated = true; state.current = undefined; state.status = { phase: 'missing' }; state.progress = undefined; state.source = 'github';
  state.paid = true; state.official = undefined; state.officialBusy = false; state.officialProgress = undefined;
  state.appName = 'oxlyc'; state.storageOptions = undefined; state.coordinatorConfiguration = undefined; state.officialOptions = undefined;
  for (const mock of [state.send, state.start, state.ensure, state.installed, state.repair, state.binding, state.suspend, state.writeSource, state.configure, state.idle,
    state.update, state.check, state.toolchain, state.officialInstall, state.officialCheck, state.officialSwitch,
    state.officialLoad, state.officialIdentity, state.officialStored, state.hasRunning, state.prepareStorage, state.acknowledgeStorage]) mock.mockReset();
  state.prepareStorage.mockResolvedValue({ migratedStable: false, legacyOfficialSelected: false, legacyCleanupPending: false });
  state.acknowledgeStorage.mockResolvedValue(undefined);
  state.start.mockResolvedValue(undefined); state.suspend.mockResolvedValue(undefined); state.ensure.mockImplementation(selectReady); state.installed.mockImplementation(selectReady); state.repair.mockImplementation(selectReady);
  state.update.mockImplementation(selectReady);
  state.check.mockResolvedValue({ release: runtime.release });
  state.toolchain.mockImplementation(async () => { if (state.current) return state.current; throw Object.assign(Error('RUNTIME_DOWNLOAD_REQUIRED'), { code: 'RUNTIME_DOWNLOAD_REQUIRED' }); });
  state.officialCheck.mockResolvedValue({ ...officialRuntime.release.hermes, tagName: officialRuntime.release.tagName });
  state.officialInstall.mockImplementation(async () => { state.official = officialRuntime; return officialRuntime; });
  state.officialSwitch.mockImplementation(async () => { state.official = undefined; });
  state.officialLoad.mockImplementation(async () => state.official);
  state.officialIdentity.mockImplementation(async () => state.official && ({ ...state.official.release.hermes, tagName: state.official.release.tagName }));
  state.officialStored.mockImplementation(async () => Boolean(state.official)); state.hasRunning.mockReturnValue(false);
});

it('keeps the desktop available and the verified runtime mandatory after an unsafe install path, then retries on request', async () => {
  const storage = await import('./runtimeStorage');
  const fail = () => { throw Error('HERMES_RUNTIME_STORAGE_INVALID'); };
  const resolve = vi.spyOn(storage, 'resolveHermesRuntimeStorage').mockImplementationOnce(fail).mockImplementationOnce(fail);
  try {
    const prepared = vi.fn();
    const host = await load(prepared);
    expect(host.portableHermesStatus()).toMatchObject({ enabled: true, phase: 'error', error: 'HERMES_RUNTIME_STORAGE_INVALID' });
    expect(host.portableHermesPrepared()).toBe(false);
    const binding = state.binding.mock.lastCall![0];
    expect(binding.required).toBe(true);
    await expect(binding.ensureReady()).rejects.toThrow('HERMES_RUNTIME_STORAGE_INVALID');
    await expect(host.preparePortableHermesRuntime()).resolves.toMatchObject({ ok: false, details: expect.stringContaining('HERMES_RUNTIME_STORAGE_INVALID') });
    expect(state.coordinatorConfiguration).toBeUndefined();
    expect(state.officialOptions).toBeUndefined();
    expect(state.prepareStorage).not.toHaveBeenCalled();
    expect(state.start).not.toHaveBeenCalled();
    await expect(host.preparePortableHermesRuntime()).resolves.toEqual({ ok: true });
    expect(prepared).toHaveBeenCalledOnce();
    expect(host.portableHermesPrepared()).toBe(true);
    expect(host.portableHermesStatus()).toMatchObject({ enabled: true, phase: 'ready' });
  } finally { resolve.mockRestore(); }
});

it('uses installation-local stores and build workspace while keeping account/source preferences in userData', async () => {
  const host = await load();
  expect(state.coordinatorConfiguration?.directory).toBe('E:/Apps/DOPI.hermes-runtime/stable');
  expect(state.officialOptions?.directory).toBe('E:/Apps/DOPI.hermes-runtime/official');
  expect(state.officialOptions?.buildTemporaryDirectory).toBe('E:/Apps/DOPI.hermes-runtime/build');
  await host.preparePortableHermesRuntime();
  await host.setPortableHermesSource('cnb');
  expect(state.prepareStorage).toHaveBeenCalledOnce();
  expect(state.writeSource).toHaveBeenCalledWith('C:/isolated-test-user', 'cnb');
});

it('waits for migration before loading or starting a runtime, and deduplicates preparation', async () => {
  const migration = deferred();
  state.prepareStorage.mockImplementation(() => migration.promise.then(() => ({ legacyOfficialSelected: false })));
  const host = await load();
  const first = host.preparePortableHermesRuntime(), second = host.preparePortableHermesRuntime();
  await vi.waitFor(() => expect(state.prepareStorage).toHaveBeenCalledOnce());
  expect(state.officialLoad).not.toHaveBeenCalled(); expect(state.ensure).not.toHaveBeenCalled(); expect(state.start).not.toHaveBeenCalled();
  migration.resolve();
  expect(await first).toEqual({ ok: true }); expect(await second).toEqual({ ok: true });
  expect(state.start).toHaveBeenCalledOnce();
});

it('reports an unwritable installation without falling back to AppData, and permits a retry', async () => {
  state.prepareStorage.mockRejectedValueOnce(Error('HERMES_RUNTIME_LOCATION_NOT_WRITABLE'));
  const host = await load();
  expect((await host.preparePortableHermesRuntime()).ok).toBe(false);
  expect(state.ensure).not.toHaveBeenCalled(); expect(state.officialLoad).not.toHaveBeenCalled(); expect(state.start).not.toHaveBeenCalled();
  expect(host.portableHermesStatus().error).toContain('HERMES_RUNTIME_LOCATION_NOT_WRITABLE');
  expect(await host.preparePortableHermesRuntime()).toEqual({ ok: true });
  expect(state.prepareStorage).toHaveBeenCalledTimes(2);
  expect(state.coordinatorConfiguration?.directory).toBe('E:/Apps/DOPI.hermes-runtime/stable');
});

it('cancels an in-flight migration before runtime admission', async () => {
  state.prepareStorage.mockImplementation((_paths, _policy, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
  }));
  const host = await load(), result = host.preparePortableHermesRuntime();
  await vi.waitFor(() => expect(state.prepareStorage).toHaveBeenCalledOnce());
  host.cancelPortableHermesPreparation();
  expect((await result).ok).toBe(false);
  expect(state.storageOptions?.signal?.aborted).toBe(true);
  expect(state.ensure).not.toHaveBeenCalled(); expect(state.start).not.toHaveBeenCalled();
});

it('requires explicit resolution of an old source-built selection and acknowledges a stable switch', async () => {
  state.prepareStorage.mockResolvedValue({ legacyOfficialSelected: true });
  const host = await load();
  await expect(host.ensurePortableHermesPrepared()).rejects.toThrow('HERMES_RUNTIME_OFFICIAL_REBUILD_REQUIRED');
  expect(state.officialLoad).not.toHaveBeenCalled(); expect(state.installed).not.toHaveBeenCalled();
  expect(await host.checkPortableHermesUpdate('stable')).toMatchObject({ available: true, action: 'switch' });
  const started = deferred(); state.start.mockImplementationOnce(() => started.promise);
  const switching = host.installPortableHermesUpdate(vi.fn(), 'stable');
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce());
  expect(host.portableHermesStatus().phase).toBe('starting');
  expect(host.portableHermesStatus().error).toBeUndefined();
  started.resolve();
  expect(await switching).toMatchObject({ ok: true });
  expect(state.acknowledgeStorage).toHaveBeenCalledOnce();
  await host.ensurePortableHermesPrepared();
});

it.each(['oxlyc', 'oxlyc-v8'])('uses the installation drive for %s while retaining its separate user profile', async appName => {
  state.appName = appName; const host = await load(); await host.preparePortableHermesRuntime();
  expect(state.prepareStorage).toHaveBeenCalledOnce();
  expect(state.coordinatorConfiguration?.directory.replaceAll('\\', '/')).toBe('E:/Apps/DOPI.hermes-runtime/stable');
  expect(state.officialOptions?.buildTemporaryDirectory).toBe('E:/Apps/DOPI.hermes-runtime/build');
});

it('rebuilds an explicitly selected official distribution at the new location even when its SHA matches stable', async () => {
  state.prepareStorage.mockResolvedValue({ legacyOfficialSelected: true }); state.current = runtime;
  state.officialCheck.mockResolvedValue({ ...runtime.release.hermes, tagName: 'v0.23.1' });
  const host = await load();
  expect(await host.checkPortableHermesUpdate('latest')).toMatchObject({ available: true, action: 'switch' });
  expect(await host.installPortableHermesUpdate(vi.fn(), 'latest')).toMatchObject({ ok: true });
  expect(state.officialInstall).toHaveBeenCalledOnce(); expect(state.acknowledgeStorage).toHaveBeenCalledOnce();
});

it.each(['callback', 'manager'] as const)('persists %s startup failure, retains local selection and broadcasts full details', async origin => {
  const problem = Object.assign(Error('backend import failed'), { diagnostics: { stderr: 'Traceback\nModuleNotFoundError: missing_native' } });
  const prepared = vi.fn(async () => { if (origin === 'callback') throw problem; });
  if (origin === 'manager') state.start.mockRejectedValueOnce(problem);
  const host = await load(prepared);
  expect((await host.preparePortableHermesRuntime()).ok).toBe(false);
  const first = host.portableHermesStatus();
  expect(first).toMatchObject({ phase: 'error', failedPhase: 'starting', releaseId: 'verified-local-package', version: '0.22.5' });
  expect(first.details).toContain('missing_native');
  expect(host.portableHermesStatus()).toEqual(first);
  expect(state.send.mock.lastCall?.[1]).toEqual(first); expect(state.current).toBe(runtime);
});

it('retries startup from installed bytes and hides ready until backend success', async () => {
  state.start.mockRejectedValueOnce(Error('first launch failed')); const host = await load(); await host.preparePortableHermesRuntime();
  const started = deferred(); state.start.mockImplementationOnce(() => started.promise); state.send.mockClear();
  const retry = host.preparePortableHermesRuntime(); await vi.waitFor(() => expect(state.start).toHaveBeenCalledTimes(2));
  expect(state.installed).toHaveBeenCalledOnce(); expect(state.ensure).toHaveBeenCalledOnce(); expect(state.repair).not.toHaveBeenCalled();
  expect(host.portableHermesStatus()).toMatchObject({ phase: 'starting' }); expect(host.portableHermesStatus().error).toBeUndefined();
  expect(state.send.mock.calls.map(call => call[1].phase)).not.toContain('ready');
  started.resolve(); await expect(retry).resolves.toEqual({ ok: true }); expect(state.send.mock.lastCall?.[1].phase).toBe('ready');
});

it('preserves explicit repair and keeps passive checks network-free without clearing startup error', async () => {
  state.start.mockRejectedValueOnce(Error('backend failed')); const host = await load(); await host.preparePortableHermesRuntime();
  const previous = host.portableHermesStatus(); await host.ensurePortableHermesPrepared(); await state.binding.mock.lastCall?.[0].ensureReady();
  expect(state.installed).toHaveBeenCalledTimes(2); expect(state.ensure).toHaveBeenCalledOnce(); expect(state.repair).not.toHaveBeenCalled();
  expect(host.portableHermesStatus()).toEqual(previous);
  await expect(host.preparePortableHermesRuntime(true)).resolves.toEqual({ ok: true }); expect(state.repair).toHaveBeenCalledOnce();
});

it('deduplicates concurrent prepare calls through backend startup', async () => {
  const wait = deferred(); state.start.mockImplementation(() => wait.promise); const prepared = vi.fn(); const host = await load(prepared);
  const first = host.preparePortableHermesRuntime(), second = host.preparePortableHermesRuntime();
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce()); expect(state.ensure).toHaveBeenCalledOnce(); expect(prepared).toHaveBeenCalledOnce();
  wait.resolve(); await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
});

it('does not launch after logout during asynchronous project preparation', async () => {
  const wait = deferred(); const prepared = vi.fn(() => wait.promise); const host = await load(prepared); const pending = host.preparePortableHermesRuntime();
  await vi.waitFor(() => expect(prepared).toHaveBeenCalledOnce()); state.authenticated = false; host.cancelPortableHermesPreparation(); wait.resolve();
  expect((await pending).ok).toBe(false); expect(state.start).not.toHaveBeenCalled(); expect(host.portableHermesStatus().phase).toBe('missing');
});

it('does not publish old-generation failure over a newly authenticated ready state', async () => {
  const oldStart = deferred(); state.start.mockImplementationOnce(() => oldStart.promise); const host = await load(); const old = host.preparePortableHermesRuntime();
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce()); state.authenticated = false; host.cancelPortableHermesPreparation(); state.authenticated = true;
  expect(state.suspend).toHaveBeenCalledOnce();
  const next = host.preparePortableHermesRuntime();
  await new Promise(resolve => setTimeout(resolve, 10)); expect(state.start).toHaveBeenCalledOnce();
  await expect(state.binding.mock.lastCall?.[0].ensureReady()).rejects.toThrow('RUNTIME_OPERATION_CANCELLED');
  oldStart.reject(Error('old account startup failed')); expect((await old).ok).toBe(false);
  await expect(next).resolves.toEqual({ ok: true });
  expect(host.portableHermesStatus().phase).toBe('ready'); expect(host.portableHermesStatus().error).toBeUndefined();
  expect(state.start).toHaveBeenCalledTimes(2);
});

it('close clears state and rejects late completion without broadcasting it', async () => {
  const wait = deferred(); state.start.mockImplementation(() => wait.promise); const host = await load(); const pending = host.preparePortableHermesRuntime();
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce()); host.closePortableHermesRuntime(); const sent = state.send.mock.calls.length; wait.resolve();
  expect((await pending).ok).toBe(false); expect(state.send.mock.calls).toHaveLength(sent); expect(host.portableHermesStatus().phase).toBe('missing');
  await expect(host.preparePortableHermesRuntime()).resolves.toMatchObject({ ok: false }); expect(state.start).toHaveBeenCalledOnce();
});

it('does not change the stable-background logout policy after preparation completed', async () => {
  const host = await load(); await host.preparePortableHermesRuntime();
  host.cancelPortableHermesPreparation(); expect(state.suspend).not.toHaveBeenCalled();
});

it('retains cleanup failure and refuses to resume a new account over an unclean old backend', async () => {
  const wait = deferred(); state.start.mockImplementationOnce(() => wait.promise);
  state.suspend.mockRejectedValueOnce(Error('owned process could not stop'));
  const host = await load(); const old = host.preparePortableHermesRuntime();
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce()); host.cancelPortableHermesPreparation();
  const next = host.preparePortableHermesRuntime(); wait.reject(Error('old startup cancelled'));
  await old; const result = await next;
  expect(result.ok).toBe(false); expect(result.details).toContain('owned process could not stop');
  expect(host.portableHermesStatus()).toMatchObject({ phase: 'error', failedPhase: 'starting' });
  expect(state.start).toHaveBeenCalledOnce(); expect(state.ensure).toHaveBeenCalledOnce();
});

it('preserves the failed repair step and source across a manual change without starting another download', async () => {
  state.source = 'cnb';
  const host = await load();
  state.status = { phase: 'error', failedPhase: 'checking' };
  state.repair.mockRejectedValueOnce(Object.assign(Error('DOWNLOAD_HTTP_ERROR: 404'), {
    code: 'DOWNLOAD_HTTP_ERROR', sourceOrigin: 'https://cnb.cool', httpStatus: 404, resource: 'manifest',
  }));
  const result = await host.preparePortableHermesRuntime(true);
  expect(result.ok).toBe(false);
  expect(JSON.parse(result.details!)).toMatchObject({ operation: 'repair', phase: 'checking', error: { httpStatus: 404 } });
  expect(host.portableHermesStatus()).toMatchObject({ source: 'cnb', failedPhase: 'checking',
    sourceFailure: { source: 'cnb', httpStatus: 404, resource: 'manifest' } });
  await expect(host.setPortableHermesSource('github')).resolves.toMatchObject({ source: 'github',
    message: expect.stringContaining('已切换到 GitHub'), sourceFailure: { source: 'cnb' } });
  expect(state.ensure).not.toHaveBeenCalled();
  expect(state.repair).toHaveBeenCalledOnce();
});

it('restores source preference and changes idle transport without restarting or rechecking installed bytes', async () => {
  state.source = 'cnb'; const host = await load();
  expect(host.portableHermesStatus().source).toBe('cnb');
  await host.preparePortableHermesRuntime(); state.start.mockClear(); state.ensure.mockClear(); state.installed.mockClear(); state.send.mockClear();
  await expect(host.setPortableHermesSource('github')).resolves.toMatchObject({ phase: 'ready', source: 'github' });
  expect(state.current).toBe(runtime); expect(state.start).not.toHaveBeenCalled(); expect(state.installed).not.toHaveBeenCalled(); expect(state.ensure).not.toHaveBeenCalled();
  expect(state.writeSource).toHaveBeenCalledWith('C:/isolated-test-user', 'github');
  expect(state.configure).toHaveBeenCalledWith(expect.objectContaining({ updateUrl: 'https://github.invalid/update' }));
  expect(state.send.mock.lastCall?.[1].source).toBe('github');
});

it('rejects source changes during preparation/startup and coordinator checks, preserving the operation source', async () => {
  const wait = deferred(); state.start.mockImplementationOnce(() => wait.promise); const host = await load();
  const preparing = host.preparePortableHermesRuntime(); await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce());
  await expect(host.setPortableHermesSource('cnb')).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
  expect(host.portableHermesStatus().source).toBe('github'); expect(state.writeSource).not.toHaveBeenCalled();
  wait.resolve(); await preparing;
  state.idle.mockImplementationOnce(() => { throw Error('RUNTIME_OPERATION_IN_PROGRESS'); });
  await expect(host.setPortableHermesSource('cnb')).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
  expect(state.configure).not.toHaveBeenCalled();
});

it('source changes validate the enum and do not apply a failed preference write', async () => {
  const host = await load();
  await expect(host.setPortableHermesSource('https://attacker.invalid')).rejects.toThrow('INVALID_RUNTIME_DOWNLOAD_SOURCE');
  state.writeSource.mockImplementationOnce(() => { throw Error('EACCES'); });
  await expect(host.setPortableHermesSource('cnb')).rejects.toThrow('EACCES');
  expect(host.portableHermesStatus().source).toBe('github'); expect(state.configure).not.toHaveBeenCalled();
});

it('first stable check/install remains available to a free account using real missing state', async () => {
  state.paid = false; const host = await load();
  await expect(host.checkPortableHermesUpdate('stable')).resolves.toMatchObject({ available: true, distribution: 'portable', action: 'install' });
  expect(state.check).toHaveBeenCalledWith(true);
  await expect(host.installPortableHermesUpdate(vi.fn(), 'stable')).resolves.toMatchObject({ ok: true, version: '0.22.5' });
  expect(state.ensure).toHaveBeenCalledOnce(); expect(state.update).not.toHaveBeenCalled();
});

it('V7 can install official latest and return to stable without a product account or invitation', async () => {
  const host = await load(); state.paid = false; state.authenticated = false;
  await expect(host.checkPortableHermesUpdate('latest')).resolves.toMatchObject({ available: true, distribution: 'official' });
  expect((await host.installPortableHermesUpdate(vi.fn(), 'latest')).ok).toBe(true);
  await expect(host.checkPortableHermesUpdate('stable')).resolves.toMatchObject({ available: true, action: 'switch' });
  expect((await host.installPortableHermesUpdate(vi.fn(), 'stable')).ok).toBe(true);
  expect(state.officialInstall).toHaveBeenCalledOnce();
  expect(state.officialSwitch).toHaveBeenCalledWith(runtime);
});

it.each([
  { label: 'same-commit stable bundle', stableSha: 'c', officialSha: undefined, available: false, action: 'none' },
  { label: 'older stable bundle', stableSha: 'a', officialSha: undefined, available: true, action: 'switch' },
  { label: 'same-commit official selection', stableSha: 'a', officialSha: 'c', available: false, action: 'none' },
  { label: 'older official selection over a newer stable cache', stableSha: 'c', officialSha: 'b', available: true, action: 'update' },
  { label: 'no installed runtime', stableSha: undefined, officialSha: undefined, available: true, action: 'install' },
])('checks latest against the effective upstream commit for $label', async ({ stableSha, officialSha, available, action }) => {
  const identity = (sha: string) => ({ version: sha === 'c' ? '0.23.1' : '0.22.7', sha: sha.repeat(40) });
  const host = await load();
  if (stableSha) state.current = { release: { ...runtime.release, hermes: identity(stableSha) } };
  if (officialSha) state.official = { release: { ...officialRuntime.release, hermes: identity(officialSha) } };
  state.officialCheck.mockResolvedValue({ ...identity('c'), tagName: 'v0.23.1' });
  await expect(host.checkPortableHermesUpdate('latest')).resolves.toMatchObject({
    available, action, desktopUpdateRequired: available, latestVersion: '0.23.1', latestSha: 'c'.repeat(40),
    currentSha: (officialSha || stableSha)?.repeat(40) || '', distribution: 'official',
  });
  expect(state.officialInstall).not.toHaveBeenCalled(); expect(state.update).not.toHaveBeenCalled();
});

it('preserves an explicit return to stable even when official and stable contain the same commit', async () => {
  const host = await load(); state.current = runtime;
  state.official = { release: { ...officialRuntime.release, hermes: runtime.release.hermes } };
  await expect(host.checkPortableHermesUpdate('stable')).resolves.toMatchObject({
    available: true, action: 'switch', desktopUpdateRequired: true, latestSha: runtime.release.hermes.sha,
  });
  await expect(host.installPortableHermesUpdate(vi.fn(), 'stable')).resolves.toMatchObject({ ok: true });
  expect(state.officialSwitch).toHaveBeenCalledWith(runtime);
});

it('rechecks installed state between initial check and installation in V7', async () => {
  const host = await load(); state.paid = false;
  expect((await host.checkPortableHermesUpdate('stable')).available).toBe(true);
  state.current = runtime;
  expect((await host.installPortableHermesUpdate(vi.fn(), 'stable')).ok).toBe(true);
  expect(state.ensure).not.toHaveBeenCalled(); expect(state.update).toHaveBeenCalledOnce();
});

it.each(['stable', 'latest'] as const)('takes a synchronous host lease before a %s install can await state', async channel => {
  const host = await load(); state.current = runtime;
  const wait = deferred();
  if (channel === 'stable') state.update.mockImplementationOnce(async () => { await wait.promise; return runtime; });
  else state.officialInstall.mockImplementationOnce(async () => { await wait.promise; return officialRuntime; });
  const installing = host.installPortableHermesUpdate(vi.fn(), channel);
  await expect(host.installPortableHermesUpdate(vi.fn(), channel === 'stable' ? 'latest' : 'stable')).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
  await expect(host.checkPortableHermesUpdate('stable')).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
  await expect(host.setPortableHermesSource('cnb')).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
  expect((await host.preparePortableHermesRuntime(true)).ok).toBe(false);
  wait.resolve(); expect((await installing).ok).toBe(true);
  expect(channel === 'stable' ? state.officialInstall : state.update).not.toHaveBeenCalled();
});

it('freezes the check source and excludes all mutations before awaiting state', async () => {
  const host = await load(); state.current = runtime;
  const wait = deferred(); state.check.mockImplementationOnce(async () => { await wait.promise; return { release: runtime.release }; });
  const checking = host.checkPortableHermesUpdate('stable');
  await expect(host.installPortableHermesUpdate(vi.fn(), 'latest')).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
  await expect(host.checkPortableHermesUpdate('latest')).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
  await expect(host.setPortableHermesSource('cnb')).rejects.toThrow('RUNTIME_OPERATION_IN_PROGRESS');
  expect((await host.preparePortableHermesRuntime()).ok).toBe(false);
  wait.resolve(); await expect(checking).resolves.toMatchObject({ source: 'github' });
  await expect(host.setPortableHermesSource('cnb')).resolves.toMatchObject({ source: 'cnb' });
});

it('shows stable download progress instead of an old official ready snapshot during a switch', async () => {
  const host = await load(); state.current = runtime; state.official = officialRuntime;
  state.officialProgress = { phase: 'ready', releaseId: officialRuntime.release.releaseId };
  const wait = deferred();
  state.update.mockImplementationOnce(async () => {
    state.status = { phase: 'downloading', bytes: 40, total: 100 }; await wait.promise; return runtime;
  });
  const updating = host.installPortableHermesUpdate(vi.fn(), 'stable');
  await vi.waitFor(() => expect(state.update).toHaveBeenCalledOnce());
  expect(host.portableHermesStatus()).toMatchObject({ phase: 'downloading', bytes: 40, total: 100, distribution: 'official' });
  wait.resolve(); expect((await updating).ok).toBe(true);
});

it('cancels stale checks without poisoning a later account cleanup', async () => {
  const host = await load(); const wait = deferred();
  state.check.mockImplementationOnce(async () => { await wait.promise; return { release: runtime.release }; });
  const checking = host.checkPortableHermesUpdate('stable');
  const rejected = expect(checking).rejects.toThrow('RUNTIME_OPERATION_CANCELLED');
  await vi.waitFor(() => expect(state.check).toHaveBeenCalledOnce());
  host.cancelPortableHermesPreparation(); wait.resolve(); await rejected;
  await expect(host.preparePortableHermesRuntime()).resolves.toMatchObject({ ok: true });
});

it('captures the actual official rollback selection before logout clears its current pointer', async () => {
  const host = await load(); state.official = officialRuntime;
  const restore = state.coordinatorHost!.captureRollbackSelection(runtime);
  expect(restore.hasRuntime).toBe(true);
  host.cancelPortableHermesPreparation();
  restore.restore();
  const { selectPortableRuntime } = await import('./portableRuntimeBinding');
  expect(selectPortableRuntime).toHaveBeenLastCalledWith(officialRuntime);
});

it('cold damaged official can be explicitly repaired without executing its old payload', async () => {
  const host = await load();
  state.officialLoad.mockRejectedValue(Error('INVENTORY_INVALID'));
  const identity = { ...officialRuntime.release.hermes, tagName: officialRuntime.release.tagName };
  state.officialIdentity.mockResolvedValue(identity);
  expect((await host.preparePortableHermesRuntime(true)).ok).toBe(true);
  expect(state.officialInstall).toHaveBeenCalledWith(identity);
  expect(state.officialLoad).not.toHaveBeenCalled(); expect(state.repair).not.toHaveBeenCalled();
});

it('stable recovery of a damaged official selection requires no old processes', async () => {
  const host = await load(); state.officialLoad.mockRejectedValue(Error('INVENTORY_INVALID'));
  state.officialStored.mockResolvedValue(true);
  await expect(host.checkPortableHermesUpdate('stable')).resolves.toMatchObject({ available: true, action: 'switch' });
  state.hasRunning.mockReturnValue(true);
  expect((await host.installPortableHermesUpdate(vi.fn(), 'stable')).ok).toBe(false);
  expect(state.update).not.toHaveBeenCalled();
  state.hasRunning.mockReturnValue(false);
  expect((await host.installPortableHermesUpdate(vi.fn(), 'stable')).ok).toBe(true);
  expect(state.update).toHaveBeenCalledOnce(); expect(state.officialSwitch).toHaveBeenCalledWith(runtime);
});

it('official latest and return-to-stable have distinct targets and preserve stable anti-rollback', async () => {
  const host = await load(); state.current = runtime;
  await expect(host.checkPortableHermesUpdate('latest')).resolves.toMatchObject({ available: true, distribution: 'official', latestVersion: '0.22.6', action: 'switch', source: 'github' });
  await expect(host.installPortableHermesUpdate(vi.fn(), 'latest')).resolves.toMatchObject({ ok: true, version: '0.22.6' });
  expect(state.officialInstall).toHaveBeenCalledWith(undefined); expect(state.update).not.toHaveBeenCalled();
  expect(host.portableHermesStatus()).toMatchObject({ distribution: 'official', version: '0.22.6' });
  await expect(host.checkPortableHermesUpdate('stable')).resolves.toMatchObject({ available: true, distribution: 'portable', latestVersion: '0.22.5', action: 'switch' });
  await expect(host.preparePortableHermesRuntime(true)).resolves.toMatchObject({ ok: true });
  expect(state.officialInstall).toHaveBeenLastCalledWith({ ...officialRuntime.release.hermes, tagName: 'v0.22.6' });
  state.current = { release: { ...runtime.release, sequence: 2 } };
  await expect(host.checkPortableHermesUpdate('stable')).rejects.toThrow('RUNTIME_DOWNGRADE_REJECTED');
});

it('logout during post-install startup cancels the owned start and suppresses old completion', async () => {
  const host = await load(); const wait = deferred(); state.start.mockImplementationOnce(() => wait.promise);
  const pending = host.installPortableHermesUpdate(vi.fn(), 'stable');
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce());
  host.cancelPortableHermesPreparation(); wait.resolve();
  expect((await pending).ok).toBe(false); expect(state.suspend).toHaveBeenCalledOnce();
  expect(host.portableHermesStatus().error).toBeUndefined();
});
