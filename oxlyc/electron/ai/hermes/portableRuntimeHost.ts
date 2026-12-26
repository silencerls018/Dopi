import { app, BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { uiText } from '../../i18n/uiText';
import path from 'node:path';
import { PortableRuntimeCoordinator } from './portable/coordinator';
import { OfficialRuntimeController } from './officialRuntimeController';
import { PORTABLE_BUNDLE_POLICY, explainPortableRuntimeError, parsePortableRuntimeSource,
  portableDownloadConfiguration, portableReleasePolicy, portableSourceFailure } from './portable/config';
import { readPortableRuntimeSource, writePortableRuntimeSource } from './portable/sourcePreference';
import type { RuntimeProgress } from './portable/store';
import { formatPortableRuntimeError, sanitizePortableRuntimeDiagnosticText } from './portable/diagnostics';
import { configurePortableRuntimeBinding, selectPortableRuntime } from './portableRuntimeBinding';
import { hermesRuntimeManager } from './runtimeManager';
import { hermesTargetIsOlder, type HermesRuntimeUpdateCheck, type HermesRuntimeUpdateEvent } from './runtimeUpdate';
import { normalizeHermesUpdateChannel, type HermesUpdateChannel } from './runtimeUpdateChannels';
import { DEFAULT_PORTABLE_RUNTIME_SOURCE, type PortableRuntimeSource, type PortableRuntimeStatus } from '../../shared/portableRuntime';
import { resolveHermesRuntimeStorage, prepareHermesRuntimeStorage, acknowledgeLegacyOfficialSelection,
  type HermesRuntimeStoragePaths } from './runtimeStorage';

let coordinator: PortableRuntimeCoordinator | undefined;
let bundledDirectory: string | undefined;
let official: OfficialRuntimeController | undefined;
let lastProgressAt = 0;
let afterPrepared: (() => void | Promise<void>) | undefined;
let accountGeneration = 0;
let hostClosed = false;
let initializationIssue: RuntimeProgress | undefined;
let startupFailure: RuntimeProgress | undefined;
let retiredPreparation: Promise<void> = Promise.resolve();
let cleanupInProgress = false;
let downloadSource: PortableRuntimeSource = DEFAULT_PORTABLE_RUNTIME_SOURCE;
let storagePaths: HermesRuntimeStoragePaths | undefined;
let storagePreparation: Promise<void> | undefined;
let storageController: AbortController | undefined;
let storageProgress: RuntimeProgress | undefined;
let legacyOfficialNeedsRebuild = false;
type PreparationResult = { ok: boolean; error?: string; details?: string };
let pendingPreparation: { generation: number; startRequested: boolean; promise: Promise<PreparationResult> } | undefined;
let pendingUpdate: { generation: number; channel: HermesUpdateChannel; startRequested: boolean; promise: Promise<PreparationResult & { version?: string }> } | undefined;
let pendingCheck: { generation: number; startRequested: false; promise: Promise<HermesRuntimeUpdateCheck> } | undefined;

export function portableHermesEnabled(): boolean { return Boolean(coordinator || initializationIssue); }

export function portableHermesStatus(): PortableRuntimeStatus {
  const stored = storageProgress || (pendingUpdate?.channel === 'stable' ? coordinator?.snapshot() : official?.snapshot() || coordinator?.snapshot()) || { phase: 'missing' as const };
  // A verified package is not a running backend. Keep startup failures visible
  // when the user leaves this page and later requests status again.
  const status = initializationIssue || startupFailure || ((pendingPreparation || pendingUpdate) && ['ready', 'missing'].includes(stored.phase)
    ? { phase: 'starting' as const, releaseId: stored.releaseId }
    : pendingCheck && stored.phase === 'ready' ? { phase: 'checking' as const, releaseId: stored.releaseId } : stored);
  const current = official?.current() || coordinator?.current();
  return { ...status, enabled: portableHermesEnabled(), source: downloadSource, distribution: official?.hasSelectedDistribution() ? 'official' : 'portable',
    ...(bundledDirectory && !current && !official?.hasSelectedDistribution() ? { bundled: true } : {}),
    version: official?.selectedIdentityStatus()?.version || current?.release.hermes.version,
    ...(status.error ? { message: status.sourceFailure && status.sourceFailure.source !== downloadSource
      ? uiText('portableSourceChanged', { source: downloadSource === 'github' ? 'GitHub' : 'CNB' })
      : explainPortableRuntimeError(Error(status.error), status.sourceFailure) } : {}) };
}

function emitProgress(progress: RuntimeProgress): void {
  const now = Date.now();
  if (progress.phase === 'downloading' && progress.bytes !== progress.total && now - lastProgressAt < 200) return;
  lastProgressAt = now;
  const status = portableHermesStatus();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('oxlyc:hermes:portable:event', status);
  }
}

/** Install once after app readiness, before any runtime consumer is released. */
export function initializePortableHermesRuntime(prepared?: () => void | Promise<void>): void {
  if (coordinator || !app.isPackaged) return;
  if (process.platform !== 'win32' || process.arch !== 'x64') return;
  afterPrepared = prepared;
  // A rejected installation path must not allow fallback to another Python
  // installation or stop the desktop from opening.
  configurePortableRuntimeBinding({ required: true,
    assertInvocationAllowed: () => hermesRuntimeManager.assertPortableInvocationAllowed(),
    ensureReady: async () => {
      // A cancelled start may reach this hook after awaiting desktop readiness.
      // It must not wait for a cleanup promise which includes that same start.
      if (cleanupInProgress) throw Error('RUNTIME_OPERATION_CANCELLED');
      await ensurePortableHermesPrepared();
    } });
  initializeControllers();
}

function initializeControllers(): void {
  try {
    configureControllers();
    initializationIssue = undefined;
  } catch (error) {
    initializationIssue = { phase: 'error',
      error: sanitizePortableRuntimeDiagnosticText(error instanceof Error ? error.message : String(error)),
      details: formatPortableRuntimeError(error), occurredAt: new Date().toISOString() };
  }
}

function configureControllers(): void {
  // Only the public Windows installer can provide this fixed, signed first-use bundle.
  const bundle = process.resourcesPath && app.getName() === 'oxlyc'
    ? path.join(process.resourcesPath, 'hermes-bundle') : undefined;
  bundledDirectory = bundle && existsSync(path.join(bundle, 'release.json')) ? bundle : undefined;
  downloadSource = readPortableRuntimeSource(app.getPath('userData'));
  // Runtime placement is shared by V7, V8 and custom. User profiles and
  // licensing identities remain separate from this installation-owned store.
  if (['oxlyc', 'oxlyc-v8'].includes(app.getName())) storagePaths = resolveHermesRuntimeStorage(
    app.getPath('exe'), app.getPath('userData'), app.getName() === 'oxlyc-v8' ? 'com.oxlyc.v8' : 'com.oxlyc.app');
  const downloads = portableDownloadConfiguration(downloadSource);
  const stable = new PortableRuntimeCoordinator({
    directory: storagePaths?.stable || path.join(app.getPath('userData'), 'hermes-runtime'),
    policy: portableReleasePolicy(app.getVersion()),
    bootstrapUrl: downloads.bootstrapUrl, bootstrapReleaseId: downloads.bootstrapReleaseId, updateUrl: downloads.updateUrl,
    bundlePolicy: PORTABLE_BUNDLE_POLICY,
    // Existing global fetch uses DOPI's configured proxy and system trust roots.
    // The downloader independently admits each redirect and omits credentials.
    network: { ...downloads.network, fetch: (url, init) => globalThis.fetch(url, init),
      timeoutMs: 45 * 60_000, idleTimeoutMs: 60_000, retries: 2 },
  }, {
    assertAccount: () => {}, assertUpdateAccess: () => {},
    hasRunning: () => hermesRuntimeManager.hasRunningProcesses(),
    select: selectPortableRuntime,
    captureRollbackSelection: previous => {
      const selected = official?.current() || previous;
      return { hasRuntime: Boolean(selected), restore: () => selectPortableRuntime(selected) };
    },
    preflight: (runtime, signal) => hermesRuntimeManager.verifyPortableCandidate(runtime, signal),
    prepareUpdate: () => hermesRuntimeManager.prepareForUpdate(),
    pauseUpdate: () => hermesRuntimeManager.pauseForUpdate(),
    suspend: () => hermesRuntimeManager.suspendForUpdate(),
    cancelPreparation: () => hermesRuntimeManager.cancelUpdatePreparation(),
    resumeStartup: () => hermesRuntimeManager.resumeStartup(),
    restartForValidation: (signal) => hermesRuntimeManager.restartForUpdateValidation(signal), progress: emitProgress,
  });
  official = new OfficialRuntimeController({ directory: storagePaths?.official || path.join(app.getPath('userData'), 'hermes-runtime-official'),
    buildTemporaryDirectory: storagePaths?.build,
    manager: hermesRuntimeManager, assertAccount: () => {}, assertUpdateAccess: () => {},
    toolchain: allowDownload => stable.toolchain(allowDownload), progress: emitProgress });
  coordinator = stable;
}

async function ensureRuntimeStorage(): Promise<void> {
  if (!storagePaths) return;
  if (storagePreparation) return storagePreparation;
  const controller = new AbortController(); storageController = controller;
  const pending = prepareHermesRuntimeStorage(storagePaths, portableReleasePolicy(app.getVersion()), {
    signal: controller.signal,
    preflight: (runtime, signal) => hermesRuntimeManager.verifyPortableCandidate(runtime, signal),
    onProgress: progress => { storageProgress = progress; emitProgress(progress); },
  }).then(result => {
    controller.signal.throwIfAborted();
    legacyOfficialNeedsRebuild = result.legacyOfficialSelected;
    storageProgress = undefined;
  }).catch(error => {
    if (storagePreparation === pending) storagePreparation = undefined;
    storageProgress = controller.signal.aborted ? undefined : { phase: 'error',
      error: sanitizePortableRuntimeDiagnosticText(error instanceof Error ? error.message : String(error)),
      details: formatPortableRuntimeError(error), occurredAt: new Date().toISOString() };
    if (storageProgress) emitProgress(storageProgress);
    throw error;
  }).finally(() => { if (storageController === controller) storageController = undefined; });
  storagePreparation = pending;
  return pending;
}

function assertMigratedRuntimeSelection(): void {
  if (legacyOfficialNeedsRebuild) {
    storageProgress = { phase: 'error', error: 'HERMES_RUNTIME_OFFICIAL_REBUILD_REQUIRED' };
    emitProgress(storageProgress);
    throw Error('HERMES_RUNTIME_OFFICIAL_REBUILD_REQUIRED');
  }
}

async function acknowledgeRuntimeSelection(): Promise<void> {
  if (storagePaths && legacyOfficialNeedsRebuild) await acknowledgeLegacyOfficialSelection(storagePaths);
  legacyOfficialNeedsRebuild = false;
  storageProgress = undefined;
}

/** Only idle transport configuration changes. Existing signed bytes, selected
 * interpreter, running processes, accounts and user state are retained. */
export async function setPortableHermesSource(value: unknown): Promise<PortableRuntimeStatus> {
  const source = parsePortableRuntimeSource(value);
  if (!coordinator) throw Error('PORTABLE_RUNTIME_UNAVAILABLE');
  if (hostClosed) throw Error('RUNTIME_HOST_CLOSED');
  if (pendingPreparation || pendingUpdate || pendingCheck || cleanupInProgress || official?.busy()) throw Error('RUNTIME_OPERATION_IN_PROGRESS');
  coordinator.assertDownloadsIdle();
  if (downloadSource !== source) {
    const downloads = portableDownloadConfiguration(source);
    writePortableRuntimeSource(app.getPath('userData'), source);
    coordinator.configureDownloads(downloads);
    downloadSource = source;
    emitProgress(coordinator.snapshot());
  }
  return portableHermesStatus();
}

function clearAccountPreparation(): void {
  accountGeneration += 1;
  pendingPreparation = undefined;
  pendingUpdate = undefined;
  pendingCheck = undefined;
  startupFailure = undefined;
}
function retireAccountPreparation(close: boolean): void {
  const previous = pendingPreparation || pendingUpdate || pendingCheck;
  const preparingStorage = storageController ? storagePreparation : undefined;
  storageController?.abort(Error('RUNTIME_OPERATION_CANCELLED'));
  const readOnly = previous === pendingCheck;
  clearAccountPreparation();
  if (close) coordinator?.close(); else coordinator?.cancel();
  if (close) official?.close(); else official?.cancel();
  if (previous || preparingStorage) {
    cleanupInProgress = true;
    // suspendForUpdate closes admission synchronously before its first await.
    // Only a start owned by the in-flight prepare operation is stopped here;
    // the existing stable-background logout policy is otherwise unchanged.
    const stop = previous?.startRequested ? hermesRuntimeManager.suspendForUpdate() : Promise.resolve();
    const cleanup = Promise.allSettled([retiredPreparation,
      previous ? readOnly ? previous.promise.catch(() => undefined) : previous.promise : Promise.resolve(),
      preparingStorage?.catch(() => undefined), stop]).then(results => {
      const failure = results.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    });
    retiredPreparation = cleanup;
    void cleanup.finally(() => { if (retiredPreparation === cleanup) cleanupInProgress = false; }).catch(() => undefined);
  }
  emitProgress({ phase: 'missing' });
}
export function cancelPortableHermesPreparation(): void { retireAccountPreparation(false); }
export function closePortableHermesRuntime(): void { hostClosed = true; retireAccountPreparation(true); }

export async function ensurePortableHermesPrepared(): Promise<void> {
  if (initializationIssue) throw Error(initializationIssue.error);
  if (!coordinator) return;
  const generation = accountGeneration;
  await retiredPreparation;
  if (hostClosed || generation !== accountGeneration) throw Error('RUNTIME_OPERATION_CANCELLED');
  await ensureRuntimeStorage();
  if (hostClosed || generation !== accountGeneration) throw Error('RUNTIME_OPERATION_CANCELLED');
  assertMigratedRuntimeSelection();
  if (!await official?.load()) await coordinator.ensureInstalled();
  if (hostClosed || generation !== accountGeneration) throw Error('RUNTIME_OPERATION_CANCELLED');
}

export function portableHermesPrepared(): boolean {
  return !initializationIssue && (!coordinator || Boolean(official?.current() || coordinator.current()));
}
export async function warmExistingPortableHermes(): Promise<void> {
  try { await ensurePortableHermesPrepared(); }
  catch (error) { if ((error as { code?: string }).code !== 'RUNTIME_DOWNLOAD_REQUIRED') throw error; }
}

export async function preparePortableHermesRuntime(repair = false): Promise<PreparationResult> {
  if (hostClosed) return { ok: false, error: explainPortableRuntimeError(Error('RUNTIME_HOST_CLOSED')) };
  if (initializationIssue) {
    initializeControllers();
    if (initializationIssue) return { ok: false, error: explainPortableRuntimeError(Error(initializationIssue.error)), details: initializationIssue.details };
  }
  const active = coordinator;
  if (!active) return { ok: false, error: '此版本使用现有 Agent。' };
  if (pendingUpdate || pendingCheck) return { ok: false, error: explainPortableRuntimeError(Error('RUNTIME_OPERATION_IN_PROGRESS')) };
  if (pendingPreparation?.generation === accountGeneration) return pendingPreparation.promise;
  // A failed backend startup did not damage the signed package. A normal retry
  // uses it again; the explicitly requested repair action keeps its semantics.
  const retryInstalledStartup = Boolean(startupFailure && (official?.current() || active.current()));
  startupFailure = undefined;
  const operation = { generation: accountGeneration, startRequested: false, promise: undefined as unknown as Promise<PreparationResult> };
  pendingPreparation = operation;
  const current = () => !hostClosed && coordinator === active && operation.generation === accountGeneration && pendingPreparation === operation;
  const assertCurrent = () => {
    if (!current()) throw Error('RUNTIME_OPERATION_CANCELLED');
  };
  operation.promise = (async (): Promise<PreparationResult> => {
    let starting = false;
    let waitingForCleanup = true;
    try {
      await retiredPreparation;
      assertCurrent();
      waitingForCleanup = false;
      await ensureRuntimeStorage(); assertCurrent();
      assertMigratedRuntimeSelection();
      const repairIdentity = repair ? await official?.selectedIdentity() : undefined;
      assertCurrent();
      const existingOfficial = repairIdentity ? undefined : await official?.load(); assertCurrent();
      if (repairIdentity) await official!.install(repairIdentity);
      else if (!existingOfficial) {
        if (repair) await active.repair();
        else if (retryInstalledStartup) await active.ensureInstalled();
        else await active.ensure(bundledDirectory);
      }
      assertCurrent();
      starting = true;
      emitProgress({ phase: 'starting' });
      await afterPrepared?.();
      assertCurrent();
      operation.startRequested = true;
      await hermesRuntimeManager.start();
      assertCurrent();
      return { ok: true };
    } catch (error) {
      const snapshot = active.snapshot();
      const phase = starting || waitingForCleanup ? 'starting' : snapshot.failedPhase || snapshot.phase;
      const occurredAt = new Date().toISOString();
      const details = formatPortableRuntimeError(error, { phase, operation: repair ? 'repair' : 'prepare',
        releaseId: active.current()?.release.releaseId, occurredAt });
      if (current()) {
        startupFailure = { phase: 'error', failedPhase: phase, releaseId: active.current()?.release.releaseId,
          error: sanitizePortableRuntimeDiagnosticText(error instanceof Error ? error.message : String(error)), sourceFailure: portableSourceFailure(error), details, occurredAt };
      }
      return { ok: false, error: explainPortableRuntimeError(error), details };
    } finally {
      if (current()) {
        pendingPreparation = undefined;
        emitProgress(startupFailure || active.snapshot());
      }
    }
  })();
  emitProgress(active.snapshot());
  return operation.promise;
}

export async function checkPortableHermesUpdate(requestedChannel: HermesUpdateChannel = 'stable'): Promise<HermesRuntimeUpdateCheck> {
  if (!coordinator) throw Error('PORTABLE_RUNTIME_UNAVAILABLE');
  if (hostClosed) throw Error('RUNTIME_HOST_CLOSED');
  if (pendingPreparation || pendingUpdate || pendingCheck || cleanupInProgress || official?.busy()) throw Error('RUNTIME_OPERATION_IN_PROGRESS');
  coordinator.assertDownloadsIdle();
  const active = coordinator;
  const channel = normalizeHermesUpdateChannel(requestedChannel);
  const source = downloadSource;
  const operation = { generation: accountGeneration, startRequested: false as const,
    promise: undefined as unknown as Promise<HermesRuntimeUpdateCheck> };
  pendingCheck = operation;
  const currentOperation = () => !hostClosed && coordinator === active && accountGeneration === operation.generation && pendingCheck === operation;
  const assertCurrent = () => { if (!currentOperation()) throw Error('RUNTIME_OPERATION_CANCELLED'); };
  operation.promise = (async () => {
  try {
  await retiredPreparation; assertCurrent();
  await ensureRuntimeStorage(); assertCurrent();
  let recoveringOfficial = legacyOfficialNeedsRebuild;
  const existingOfficial = await official?.load().catch(async error => {
    if (channel !== 'stable' || !await official?.hasStoredSelection()) throw error;
    recoveringOfficial = true; return undefined;
  });
  assertCurrent();
  let stable = active.current();
  if (!stable) {
    try { stable = await active.toolchain(false); }
    catch (error) { if ((error as { code?: string }).code !== 'RUNTIME_DOWNLOAD_REQUIRED') throw error; }
  }
  assertCurrent();
  const current = existingOfficial?.release || stable?.release;
  const initialStable = channel === 'stable' && !current && !recoveringOfficial;
  if (channel === 'latest') {
    const release = await official!.checkLatest();
    assertCurrent();
    if (current && hermesTargetIsOlder(current.hermes.version, release.version)) throw Error('RUNTIME_DOWNGRADE_REJECTED');
    // Stable bundles and source builds can contain the same upstream commit.
    // Compare the effective selection so checking latest never rebuilds it.
    const available = legacyOfficialNeedsRebuild || !current || current.hermes.sha !== release.sha;
    return { channel, available, currentVersion: current?.hermes.version || '', currentSha: current?.hermes.sha || '',
      latestVersion: release.version, latestSha: release.sha, source: 'github', distribution: 'official',
      action: !available ? 'none' : recoveringOfficial ? 'switch' : !current ? 'install' : !existingOfficial ? 'switch' : 'update',
      desktopVersion: current?.hermes.version, desktopUpdateRequired: available };
  }
  const { release } = await active.checkUpdate(initialStable);
  assertCurrent();
  if (stable && release.sequence < stable.release.sequence) throw Error('RUNTIME_DOWNGRADE_REJECTED');
  const available = Boolean(existingOfficial || recoveringOfficial || !stable || stable.release.releaseId !== release.releaseId || stable.release.archive.sha256 !== release.archive.sha256);
  return { channel: 'stable', available,
    currentVersion: current?.hermes.version || '', currentSha: current?.hermes.sha || '',
    latestVersion: release.hermes.version, latestSha: release.hermes.sha, source, distribution: 'portable',
    action: !available ? 'none' : existingOfficial || recoveringOfficial ? 'switch' : !stable ? 'install' : 'update',
    desktopVersion: current?.hermes.version, desktopUpdateRequired: available };
  } finally { if (currentOperation()) pendingCheck = undefined; }
  })();
  return operation.promise;
}

/** The renderer's proposed URL/SHA/version is never an authority. Fetch and
 * verify the publisher's current signed release again inside the main process. */
export async function installPortableHermesUpdate(emit: (event: HermesRuntimeUpdateEvent) => void, requestedChannel: HermesUpdateChannel = 'stable'): Promise<{ ok: boolean; version?: string; error?: string; details?: string }> {
  if (!coordinator) throw Error('PORTABLE_RUNTIME_UNAVAILABLE');
  if (hostClosed) throw Error('RUNTIME_HOST_CLOSED');
  if (pendingPreparation || pendingUpdate || pendingCheck || cleanupInProgress || official?.busy()) throw Error('RUNTIME_OPERATION_IN_PROGRESS');
  coordinator.assertDownloadsIdle();
  startupFailure = undefined;
  const channel = normalizeHermesUpdateChannel(requestedChannel);
  const active = coordinator;
  const operation = { generation: accountGeneration, channel, startRequested: false,
    promise: undefined as unknown as Promise<PreparationResult & { version?: string }> };
  const current = () => !hostClosed && coordinator === active && operation.generation === accountGeneration && pendingUpdate === operation;
  const assertCurrent = () => { if (!current()) throw Error('RUNTIME_OPERATION_CANCELLED'); };
  pendingUpdate = operation;
  emit({ phase: 'updating', percent: 0, message: '正在准备已验证的新版本…' });
  operation.promise = (async () => {
  try {
    await retiredPreparation; assertCurrent();
    await ensureRuntimeStorage(); assertCurrent();
    // An explicit selection now owns progress; keep the legacy rebuild flag
    // until success, without covering download/build progress with its prompt.
    storageProgress = undefined;
    let recoveringOfficial = legacyOfficialNeedsRebuild;
    const existingOfficial = await official?.load().catch(async error => {
      if (channel !== 'stable' || !await official?.hasStoredSelection()) throw error;
      recoveringOfficial = true; return undefined;
    });
    assertCurrent();
    let stable = active.current();
    if (!stable) {
      try { stable = await active.toolchain(false); }
      catch (error) { if ((error as { code?: string }).code !== 'RUNTIME_DOWNLOAD_REQUIRED') throw error; }
    }
    assertCurrent();
    const initialStable = channel === 'stable' && !existingOfficial && !stable && !recoveringOfficial;
    if (recoveringOfficial && hermesRuntimeManager.hasRunningProcesses()) throw Error('RUNTIME_REPAIR_REQUIRES_RESTART');
    if (channel === 'latest') {
      const runtime = await official!.install();
      assertCurrent();
      await afterPrepared?.(); assertCurrent();
      await acknowledgeRuntimeSelection(); assertCurrent();
      emit({ phase: 'completed', percent: 100, version: runtime.release.hermes.version });
      return { ok: true, version: runtime.release.hermes.version };
    }
    const runtime = await (initialStable ? active.ensure() : active.update());
    assertCurrent();
    await official?.switchToStable(runtime);
    assertCurrent();
    await afterPrepared?.();
    assertCurrent(); operation.startRequested = true;
    await hermesRuntimeManager.start();
    assertCurrent();
    await acknowledgeRuntimeSelection(); assertCurrent();
    emit({ phase: 'completed', percent: 100, version: runtime.release.hermes.version });
    return { ok: true, version: runtime.release.hermes.version };
  } catch (error) {
    const snapshot = channel === 'stable' ? active.snapshot() : official?.snapshot() || active.snapshot();
    const phase = snapshot.failedPhase || snapshot.phase;
    const occurredAt = new Date().toISOString();
    const details = formatPortableRuntimeError(error, { phase, operation: 'update', releaseId: active.current()?.release.releaseId, occurredAt });
    if (current()) startupFailure = { phase: 'error', error: sanitizePortableRuntimeDiagnosticText(error instanceof Error ? error.message : String(error)),
      failedPhase: phase, sourceFailure: portableSourceFailure(error), details, occurredAt };
    if (current() && startupFailure) emitProgress(startupFailure);
    const message = explainPortableRuntimeError(error);
    emit({ phase: 'error', percent: 0, message });
    return { ok: false, error: message, details };
  } finally {
    if (current()) { pendingUpdate = undefined; emitProgress(official?.snapshot() || active.snapshot()); }
  }
  })();
  return operation.promise;
}
