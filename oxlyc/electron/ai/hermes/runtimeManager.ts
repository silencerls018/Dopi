import { botWebappTicket, launchOfficialWebapp, officialWebappBundle } from './officialWebapp';
import { existingHermesGateway } from './existingGateway';
import { AsyncLocalStorage } from 'node:async_hooks';
import { waitForDesktopStartup } from '../../desktopStartupReadiness';
import { DesktopRpc, type DesktopGatewayEvent } from './desktopRpc';
import { CanonicalGateway, HERMES_GATEWAY_STILL_STARTING } from './canonicalGateway';
import { assertHermesMcpDependencies } from './runtimeDependencies';
import { preparePluginRuntime } from './pluginRuntime';
import { verifyHermesDesktopCompatibility } from "./desktopCompatibility";
import {
  portableRuntimeForPython, portableRuntimeRequired, registerPortableRuntimeCandidate,
  runPortableRuntimeCandidate, waitForPortableRuntimeReady, type PortableRuntimeContext,
} from './portableRuntimeBinding';
import { hasHermesUpdateWork, pauseOwnedHermesForUpdate } from './runtimeUpdatePause';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from "node:path";
import { HermesClient, type HermesDesktopApiRequest } from "./client";
import { readHermesConnectionConfig, type HermesConnectionConfig } from "./connectionConfig";
import { HermesClientError, type HermesProbeResult } from "./types";
import { hermesRoot } from './hermesHome';
import { configuredHermesProfiles } from '../../capabilityCore/hermesMcpRegistration';
import { profileNameForRole } from "./roleProfileSync";
import type { HermesToolset } from "./types";
import { verifyRuntimeCandidate } from './runtimeCandidateVerification';
import { DashboardBackends } from './runtimeDashboard';
import { gatewayStartupTimeoutMs, launchManagedGateway } from './runtimeGatewayStartup';
import {
  appendPythonPath, resolveManagedHermesLaunch, safeProfile, stopChildAndWait,
  type Environment, type HermesChildProcess, type ManagedHermesLaunch, type RuntimeManagerOptions,
} from './runtimeLaunch';
import { declaredRoleToolsets, resolveRoleApiKey, safeRoleId } from './runtimeProfiles';

// Keep the existing entry point for runtime users and external integrations.
export {
  allocateLoopbackPort, defaultLaunchChild, resolveManagedHermesLaunch, resolveManagedHermesWorkerExecutable,
  safeHermesStartupDiagnostic, shouldShowHermesConsole, type ManagedHermesLaunch,
} from './runtimeLaunch';

async function confirmUpdateIdle(profile: string, read: Promise<unknown>, checkWork?: () => Promise<boolean>): Promise<void> {
  let busy: boolean;
  try {
    const snapshot = await read as { sessions?: Array<{ running?: boolean; queued?: unknown; status?: string }> } | null;
    if (!Array.isArray(snapshot?.sessions)) throw new Error('无法确认 BOT 是否空闲，已暂缓更新。');
    busy = snapshot.sessions.some(row => Boolean(row.running || row.queued || (row.status && !['idle', 'completed', 'error'].includes(row.status))));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const starting = 'code' in error && error.code === HERMES_GATEWAY_STILL_STARTING;
    if (!starting && !/timed out/i.test(error.message)) throw error;
    const message = `无法确认角色 ${profile} 的本地会话状态，已暂缓切换。请稍后重试。`;
    if (!checkWork) throw new Error(message, { cause: error });
    try { busy = await checkWork(); }
    catch (cause) { throw new Error(message, { cause }); }
  }
  if (busy) {
    throw new Error('BOT 仍有运行中或排队的消息，已暂缓更新；当前任务继续运行。');
  }
}

export type ProjectGatewayPreflight = { consume: (generation: symbol, launch: ManagedHermesLaunch) => boolean };

export class HermesRuntimeManager {
  /** Only project BOT gateways and their settings sidecars share the canvas catalog. */
  projectEnvironment?: (home: string) => Environment;
  private runtimeGeneration = Symbol();
  private hostReload?: symbol;
  private readonly options: RuntimeManagerOptions;
  private readonly env: Environment;
  private child: HermesChildProcess | undefined;
  private readonly spawnedChildren = new Set<HermesChildProcess>();
  private readonly stoppingChildren = new Map<HermesChildProcess, Promise<void>>();
  private readonly retiredHomeManagers = new Set<HermesRuntimeManager>();
  private readonly closingCanonicalSockets = new Set<CanonicalGateway>();
  private managedConfig: HermesConnectionConfig | undefined;
  private attachedGatewayPid: number | undefined;
  private startPromise: Promise<void> | undefined;
  private readonly dashboard: DashboardBackends;
  private readonly desktopSockets = new Map<string, Promise<DesktopRpc>>();
  private readonly desktopListeners = new Set<(profile: string, event: DesktopGatewayEvent, home?: string) => void>();
  private readonly homeManagers = new Map<string, HermesRuntimeManager>();
  private stopped = false;
  private updating = false;
  private readonly updateValidation = new AsyncLocalStorage<{ active: boolean }>();

  constructor(options: RuntimeManagerOptions = {}) {
    this.options = options;
    this.env = options.env || process.env;
    this.dashboard = new DashboardBackends(options, this.env, {
      isStopped: () => this.stopped,
      awaitPreparedRuntime: () => this.awaitPreparedRuntime(),
      assertStartupAllowed: () => this.assertStartupAllowed(),
      preparePluginRuntime: launch => this.preparePluginRuntime(launch),
      trackChild: child => this.trackChild(child),
      stopTrackedChild: child => this.stopTrackedChild(child),
    });
  }

  async start(): Promise<void> {
    await this.ensureClient();
  }

  /** Reload profile model/.env changes without restarting the Electron app. */
  async restart(options: { keepProjectBots?: boolean } = {}): Promise<void> {
    if (this.isUpdateBlocked()) throw new Error('Hermes 正在切换版本，请稍后重试。');
    const generation = Symbol();
    if (options.keepProjectBots) this.hostReload = generation;
    await this.suspend(generation);
    if (generation !== this.runtimeGeneration || this.isUpdateBlocked()) return;
    this.stopped = false;
    this.updating = false;
    await this.ensureClient();
  }

  /** Keep public task admission closed until the coordinator commits or restores the old runtime. */
  async restartForUpdateValidation(signal?: AbortSignal, expectedVersion?: string): Promise<void> {
    signal?.throwIfAborted();
    this.updating = true;
    await this.suspendForUpdate();
    signal?.throwIfAborted();
    this.stopped = false;
    const validation = { active: true };
    try { await this.updateValidation.run(validation, async () => {
      const cancel = () => this.stop();
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        signal?.throwIfAborted();
        await this.ensureClient();
        await this.verifyUpdateCompatibility(expectedVersion);
        signal?.throwIfAborted();
      } finally { signal?.removeEventListener('abort', cancel); }
    }); } finally { validation.active = false; }
  }

  /** Only fixed maintenance callsites (official drain and shutdown cleanup) use this scope. */
  withRuntimeMaintenance<T>(operation: () => T): T {
    const scope = { active: true };
    return this.updateValidation.run(scope, () => {
      try {
        const result = operation();
        if (result instanceof Promise) return result.finally(() => { scope.active = false; }) as T;
        scope.active = false;
        return result;
      } catch (error) { scope.active = false; throw error; }
    });
  }

  assertPortableInvocationAllowed(): void {
    if (this.isUpdateBlocked()) throw new Error('Hermes 正在切换版本，请稍后重试。');
  }

  private assertRpcAdmission(method: string): void {
    if (this.isUpdateBlocked() && method !== 'session.active_list') throw new Error('Hermes 正在切换版本，请稍后重试。');
    if (this.stopped) throw new Error('Hermes runtime is shutting down');
  }

  private isUpdateBlocked(): boolean { return this.updating && !this.updateValidation.getStore()?.active; }

  hasRunningProcesses(): boolean {
    for (const client of this.closingCanonicalSockets) {
      if (!client.hasRunningProcess()) this.closingCanonicalSockets.delete(client);
    }
    for (const manager of this.retiredHomeManagers) {
      if (!manager.hasRunningProcesses()) this.retiredHomeManagers.delete(manager);
    }
    return this.spawnedChildren.size > 0
      || [...this.canonicalSockets.values()].some(client => client.hasRunningProcess())
      || this.closingCanonicalSockets.size > 0 || this.retiredHomeManagers.size > 0
      || [...this.homeManagers.values()].some(manager => manager.hasRunningProcesses());
  }

  private trackChild(child: HermesChildProcess): void {
    if (child.pid) this.spawnedChildren.add(child);
    child.once('spawn', () => { if (child.pid) this.spawnedChildren.add(child); });
    child.once('exit', () => this.spawnedChildren.delete(child));
    child.once('error', () => { if (!child.pid) this.spawnedChildren.delete(child); });
  }

  private async stopTrackedChild(child: HermesChildProcess): Promise<void> {
    if (!this.spawnedChildren.has(child)) return;
    const existing = this.stoppingChildren.get(child);
    if (existing) return existing;
    const pending = stopChildAndWait(child).then(() => { this.spawnedChildren.delete(child); })
      .finally(() => this.stoppingChildren.delete(child));
    this.stoppingChildren.set(child, pending);
    await pending;
  }

  /** Re-arm a suspended manager without recursively starting inside its readiness hook. */
  resumeStartup(): void {
    this.stopped = false;
    this.updating = false;
    for (const manager of this.homeManagers.values()) manager.resumeStartup();
  }

  private async awaitPreparedRuntime(): Promise<void> {
    this.assertStartupAllowed();
    if (this.updateValidation.getStore()?.active) return;
    await this.options.beforeStart?.();
    if (!this.options.portableRuntime) await waitForPortableRuntimeReady();
    this.assertStartupAllowed();
  }

  private assertStartupAllowed(): void {
    this.options.signal?.throwIfAborted();
    if (this.isUpdateBlocked()) throw new Error('Hermes 正在切换版本，请稍后重试。');
    if (this.stopped) throw new Error('Hermes runtime is shutting down');
  }

  async verifyPortableCandidate(runtime: import('./portableRuntimeBinding').ManagedInstalledRuntime, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const admitted = registerPortableRuntimeCandidate(runtime);
    try { await runPortableRuntimeCandidate(admitted.context,
      () => this.verifyCandidate(admitted.context.repo, admitted.context.python, admitted.context, signal, runtime.release.hermes.version)); }
    finally { admitted.release(); }
  }

  async createClient(): Promise<HermesClient> {
    return this.ensureClient();
  }

  async openOfficialWebapp(): Promise<void> {
    const { launch, env, version } = await this.prepareOfficialWebapp();
    const { health } = await this.probe();
    if (health.version !== version) throw new Error('当前 Hermes 网关与官方 Webapp 版本不匹配，请在设置中更新 Hermes。');
    await launchOfficialWebapp(launch, env, safeProfile(this.env));
  }

  async preflightProjectWebapp(home: string, signal: AbortSignal): Promise<ProjectGatewayPreflight | undefined> {
    const manager = this.forHome(home);
    await manager.awaitPreparedRuntime();
    signal.throwIfAborted();
    if (manager.startPromise || manager.child || manager.existingGateway()) return;
    const launch = resolveManagedHermesLaunch(manager.options);
    if (launch?.args[0] !== '-m' || launch.args[1] !== 'hermes_cli.main') return;
    const generation = manager.runtimeGeneration;
    await manager.checkGatewayMcp(launch, signal);
    let used = false;
    return { consume: (current, selected) => {
      if (used || signal.aborted || current !== generation || selected.command !== launch.command || selected.pythonPathEntry !== launch.pythonPathEntry) return false;
      used = true;
      return true;
    } };
  }

  async projectWebappTicket(home: string, profile: string, signal: AbortSignal, preflight?: ProjectGatewayPreflight): Promise<URL> {
    signal.throwIfAborted();
    const manager = this.forHome(home);
    const { launch, env, version } = await manager.prepareOfficialWebapp(signal);
    signal.throwIfAborted();
    const controller = new AbortController();
    const abort = AbortSignal.any([signal, controller.signal]);
    const timeout = manager.options.startupTimeoutMs || gatewayStartupTimeoutMs(configuredHermesProfiles(home).length);
    // The official control socket verifies this home's ready state and version as soon as
    // the gateway can accept a login, without waiting for a second public API health probe.
    const starting = manager.ensureClient(preflight);
    // The session owner initializes after REST comes up. Only a matching, starting
    // gateway can use this additional window. Keep explicit deadlines authoritative.
    const readyTimeout = manager.options.startupTimeoutMs || Math.min(15 * 60_000, timeout + 180_000);
    const ticket = botWebappTicket(launch, env, profile, version, timeout, abort, readyTimeout);
    try { return await Promise.race([ticket, starting.then(() => ticket)]); }
    finally { controller.abort(); }
  }

  private async prepareOfficialWebapp(signal?: AbortSignal) {
    await this.awaitPreparedRuntime();
    signal?.throwIfAborted();
    const launch = resolveManagedHermesLaunch(this.options);
    const webapp = launch && officialWebappBundle(launch, this.env, this.options.cwd || process.cwd());
    if (!launch || !webapp) throw new Error('当前 Hermes 运行时缺少匹配的官方 Webapp，请在设置中更新 Hermes。');
    this.assertStartupAllowed();
    const root = hermesRoot(this.options.homeDir || homedir(), this.env);
    return { launch, version: webapp.version, env: { ...this.env, HERMES_HOME: root, HERMES_PROFILE: undefined,
      HERMES_GATEWAY_LOCK_DIR: path.join(root, 'cache', 'gateway-locks'), HERMES_WEBAPP_DIST: webapp.dist,
      PYTHONPATH: appendPythonPath(launch.pythonPathEntry, this.env.PYTHONPATH), PYTHONUTF8: '1',
    } };
  }

  async verifyUpdateCandidate(sourceRoot: string, candidatePython?: string, expectedVersion?: string): Promise<void> {
    const launch = resolveManagedHermesLaunch(this.options);
    if (!launch || launch.args[0] !== '-m') throw new Error('Hermes 更新需要受管理的 Python 运行时。');
    await this.verifyCandidate(sourceRoot, candidatePython || launch.command, undefined, this.options.signal, expectedVersion);
  }

  private verifyCandidate(
    sourceRoot: string, python: string, portableRuntime?: PortableRuntimeContext,
    signal?: AbortSignal, expectedVersion?: string,
  ): Promise<void> {
    return verifyRuntimeCandidate(
      { sourceRoot, python, portableRuntime, signal, expectedVersion, parentEnv: this.env },
      options => new HermesRuntimeManager(options),
    );
  }

  /** Updates and rollbacks must satisfy both the Runs and embedded-page APIs. */
  async verifyUpdateCompatibility(expectedVersion?: string): Promise<void> {
    const result = await this.probe();
    if (!result.compatibility.compatible) {
      throw new Error(`Hermes 官方接口不兼容（${result.compatibility.issues.join(', ')}）。`);
    }
    // The official Webapp authenticates against the gateway's own release
    // identity. A healthy API alone can still leave every BOT project locked out.
    if (expectedVersion && /^[1-9]\d*\./.test(expectedVersion) && result.health.version !== expectedVersion) {
      throw new Error(`Hermes 网关未能确认目标版本 ${expectedVersion}，已停止更新。请检查运行环境的安装版本标记。`);
    }
    await verifyHermesDesktopCompatibility((request) => this.requestProfileDesktopApi(safeProfile(this.env), request));
  }

  /**
   * 创建指向「角色独立 Profile」的 Hermes 客户端（multiplex 模式）。
   * 角色 Profile 已在启动时随 multiplex 注册（/p/<roleId>/），
   * 这里复用主 gateway 的端口与随机 Bearer，只改 URL 前缀。
   */
  async createClientForRole(roleId: string): Promise<HermesClient> {
    const client = await this.ensureClient();
    const roleProfile = profileNameForRole(safeRoleId(roleId));
    if (roleProfile === safeProfile(this.env)) return client;
    const base = this.managedConfig?.baseUrl || readHermesConnectionConfig(this.env).baseUrl;
    const baseUrl = base.replace(/\/p\/[^/]+$/, `/p/${roleProfile}`);
    const fallbackKey = this.managedConfig?.apiKey || readHermesConnectionConfig(this.env).apiKey;
    return this.makeClient(
      { baseUrl, apiKey: resolveRoleApiKey(this.options, this.env, roleId, fallbackKey) },
      declaredRoleToolsets(this.options, this.env, roleProfile),
    );
  }

  /** Connect to an already-provisioned standalone Profile without applying crew aliases. */
  async createClientForProfile(profileName: string): Promise<HermesClient> {
    const client = await this.ensureClient();
    const profile = safeRoleId(profileName);
    if (profile === safeProfile(this.env)) return client;
    const base = this.managedConfig?.baseUrl || readHermesConnectionConfig(this.env).baseUrl;
    const baseUrl = base.replace(/\/p\/[^/]+$/, `/p/${profile}`);
    const fallbackKey = this.managedConfig?.apiKey || readHermesConnectionConfig(this.env).apiKey;
    return this.makeClient({ baseUrl, apiKey: resolveRoleApiKey(this.options, this.env, profile, fallbackKey) });
  }

  /**
   * Call the real Hermes Desktop management API for one Profile.
   *
   * The Runs gateway only owns /v1/* and deliberately has no /api/skills,
   * /api/tools or /api/mcp routes. Hermes Desktop starts a profile-pinned
   * `serve` backend for those routes; OXLYC follows that same boundary here.
   */
  async requestProfileDesktopApi(profileName: string, request: HermesDesktopApiRequest): Promise<unknown> {
    if (this.isUpdateBlocked()) throw new Error('Hermes 正在切换版本，请稍后重试。');
    return this.dashboard.request(safeRoleId(profileName), request);
  }

  onDesktopEvent(listener: (profile: string, event: DesktopGatewayEvent, home?: string) => void): () => void {
    this.desktopListeners.add(listener);
    return () => { this.desktopListeners.delete(listener); };
  }

  /** Inspect existing transports without launching a backend for every BOT. */
  startedDesktopRoutes(): Array<{ home: string; profile: string }> {
    const routes = [...new Set([...this.dashboard.profiles(), ...this.canonicalSockets.keys()])].map(profile => ({ home: hermesRoot(this.options.homeDir || homedir(), this.env), profile }));
    for (const manager of this.homeManagers.values()) routes.push(...manager.startedDesktopRoutes());
    return routes;
  }

  /** Picker reads may reuse a negotiated settings socket, including one owned by a project.
   * A canonical chat gateway has no model catalog and a pending settings launch may take minutes. */
  async readConnectedModelOptions(timeoutMs: number): Promise<unknown> {
    if (this.stopped || this.isUpdateBlocked()) return;
    for (const pending of this.desktopSockets.values()) {
      // Only an already-settled entry wins this race. Leave starts owned by other callers alone.
      const client = await Promise.race([pending, Promise.resolve(undefined)]).catch(() => undefined);
      if (client?.isConnected()) return client.request('model.options', {}, timeoutMs);
    }
    for (const manager of this.homeManagers.values()) {
      const options = await manager.readConnectedModelOptions(timeoutMs);
      if (options !== undefined) return options;
    }
    return undefined;
  }

  /** Native Bot Chats are install-scoped. Give each project its own native home,
   * retaining Hermes' own messaging, notifications, sessions and backend lifecycle. */
  private forHome(home: string): HermesRuntimeManager {
    if (this.isUpdateBlocked()) throw new Error('Hermes 正在切换版本，请稍后重试。');
    if (this.stopped && this.hostReload !== this.runtimeGeneration) throw new Error('Hermes runtime is shutting down');
    if (!path.isAbsolute(home)) throw new Error('Hermes project home must be absolute');
    const resolved = path.resolve(home);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    let manager = this.homeManagers.get(key);
    if (!manager) {
      const temporary = path.join(resolved, 'cache', 'temp');
      mkdirSync(temporary, { recursive: true });
      manager = new HermesRuntimeManager({ ...this.options, env: { ...this.env,
        ...this.projectEnvironment?.(resolved),
        // A host API connection cannot own another project's Bot Chat sessions.
        API_SERVER_KEY: undefined, HERMES_PROFILE: undefined,
        HERMES_HOME: resolved, TMP: temporary, TEMP: temporary, TMPDIR: temporary,
      } });
      manager.onDesktopEvent((profile, event) => {
        this.updateValidation.exit(() => { for (const listener of this.desktopListeners) listener(profile, event, resolved); });
      });
      this.homeManagers.set(key, manager);
    }
    return manager;
  }

  async requestHomeDesktopRpc(home: string, profile: string, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    const manager = this.forHome(home);
    // Hermes' canonical bot_relay is owned by the default-profile gateway.
    // A standalone Desktop serve process cannot admit cross-profile messages.
    // Reuse the existing owned multiplexer, readiness and shutdown lifecycle.
    await manager.start();
    if (method === 'model.options') {
      // Cold models.dev discovery can hold the official owner's profile lock
      // across network I/O. Use its separate Desktop settings backend for this
      // read, as REST settings already do, so chat controls never wait on it.
      // A canonical session id must never be sent to that independent sidecar.
      const { session_id: _session, ...catalogParams } = params;
      return manager.requestProfileDesktopRpc(profile, method, catalogParams, timeoutMs);
    }
    if (['profiles.describe', 'profiles.configure', 'profiles.get_asset', 'profiles.set_asset'].includes(method)) {
      // These official handlers only edit/read profile files. The canonical
      // socket serializes them behind session controls before its legacy
      // fallback; a slow control can therefore time out even an avatar write.
      // Reuse the project-owned settings backend and the same RPC contracts.
      // Keep the 30s budget; never fall back/replay a timed-out mutation.
      return manager.requestProfileDesktopRpc(profile, method, params, timeoutMs ?? 30_000);
    }
    return manager.requestCanonicalDesktopRpc(profile, method, params, timeoutMs);
  }

  async requestHomeDesktopApi(home: string, profile: string, request: HermesDesktopApiRequest): Promise<unknown> {
    const manager = this.forHome(home);
    await manager.start();
    return manager.requestProfileDesktopApi(profile, request);
  }

  /** Account/configuration RPCs use the same project settings service as REST. */
  async requestHomeProfileDesktopRpc(home: string, profile: string, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    const manager = this.forHome(home);
    await manager.start();
    return manager.requestProfileDesktopRpc(profile, method, params, timeoutMs);
  }

  /** Close only this project's native backends before replacing its session files. */
  async stopHomeDesktop(home: string): Promise<void> {
    const resolved = path.resolve(home);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const manager = this.homeManagers.get(key);
    if (!manager) return;
    await manager.suspendForUpdate();
    this.homeManagers.delete(key);
  }

  async requestProfileDesktopRpc(profile: string, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    if (this.isUpdateBlocked() && method !== 'session.active_list') throw new Error('Hermes 正在切换版本，请稍后重试。');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) throw new Error('Invalid Hermes profile name');
    let pending = this.desktopSockets.get(profile);
    if (!pending) {
      pending = this.dashboard.ensure(profile).then(backend => new DesktopRpc(
        `${backend.baseUrl.replace(/^http/, 'ws')}/api/ws?token=${encodeURIComponent(backend.token)}`,
        event => this.updateValidation.exit(() => { for (const listener of this.desktopListeners) listener(profile, event); }),
        method => this.assertRpcAdmission(method),
      )).catch(cause => { this.desktopSockets.delete(profile); throw cause; });
      this.desktopSockets.set(profile, pending);
    }
    const socket = await pending;
    if (this.isUpdateBlocked() && method !== 'session.active_list') throw new Error('Hermes 正在切换版本，请稍后重试。');
    if (this.stopped) throw new Error('Hermes runtime is shutting down');
    return socket.request(method, params, timeoutMs);
  }

  private readonly canonicalSockets = new Map<string, CanonicalGateway>();

  async reloadCanvasTools(profile: string): Promise<boolean> {
    if (!/^canvas-[a-f0-9]{20}$/.test(profile)) return false;
    const result = await this.requestCanonicalDesktopRpc(profile, 'reload.mcp', { confirm: true }, 12_000);
    return !!result && typeof result === 'object' && 'status' in result && result.status === 'reloaded'
      && (!('unavailable' in result) || (Array.isArray(result.unavailable) && result.unavailable.length === 0));
  }

  private requestCanonicalDesktopRpc(profile: string, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    if (this.isUpdateBlocked() && method !== 'session.active_list') throw new Error('Hermes 正在切换版本，请稍后重试。');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) throw new Error('Invalid Hermes profile name');
    let client = this.canonicalSockets.get(profile);
    if (!client) {
      const launch = resolveManagedHermesLaunch(this.options);
      if (!launch || launch.args[0] !== '-m') throw new Error('Official Hermes Python runtime is required');
      const root = hermesRoot(this.options.homeDir || homedir(), this.env);
      const home = profile === 'default' ? root : path.join(root, 'profiles', profile);
      client = new CanonicalGateway(launch.command, home, { ...(this.options.portableRuntime ? {} : process.env), ...this.env,
        HERMES_HOME: root, HERMES_PROFILE: undefined,
        HERMES_GATEWAY_LOCK_DIR: path.join(root, 'cache', 'gateway-locks'),
        PYTHONPATH: appendPythonPath(launch.pythonPathEntry, this.env.PYTHONPATH),
      }, event => this.updateValidation.exit(() => { for (const listener of this.desktopListeners) listener(String(event.profile || profile), event); }),
      method => this.assertRpcAdmission(method), this.options.startupTimeoutMs || gatewayStartupTimeoutMs(configuredHermesProfiles(root).length));
      this.canonicalSockets.set(profile, client);
    }
    return client.request(method, params, timeoutMs);
  }

  async probe(): Promise<HermesProbeResult> {
    return (await this.ensureClient()).probe();
  }

  /** Prevent new turns while checking native live state, before any process stops. */
  async prepareForUpdate(): Promise<void> {
    // Setting updating while an admitted gateway is probing makes its startup
    // loop stop its own child. Let that bounded startup finish before checking
    // for work. Re-snapshot project homes after each wait, then gate atomically.
    let managers = [this, ...this.homeManagers.values()];
    while (managers.some(manager => manager.startPromise || manager.dashboard.startups.size)) {
      await Promise.all(managers.flatMap(manager => [manager.startPromise, ...manager.dashboard.startups]));
      managers = [this, ...this.homeManagers.values()];
    }
    for (const manager of managers) manager.updating = true;
    try {
      for (const manager of managers) {
        for (const [profile, client] of manager.canonicalSockets) {
          const snapshot = this.withRuntimeMaintenance(() => client.request('session.active_list', {}, 15_000));
          await confirmUpdateIdle(profile, snapshot, async () => {
            const launch = resolveManagedHermesLaunch(manager.options);
            const pid = manager.child?.pid || manager.attachedGatewayPid;
            if (!pid || launch?.args[0] !== '-m') throw new Error('Managed Hermes gateway identity unavailable');
            const root = hermesRoot(manager.options.homeDir || homedir(), manager.env);
            return this.withRuntimeMaintenance(() => hasHermesUpdateWork(launch.command, root, profile, pid, {
              ...manager.env, HERMES_HOME: root, HERMES_PROFILE: undefined,
              PYTHONPATH: appendPythonPath(launch.pythonPathEntry, manager.env.PYTHONPATH),
            }));
          });
        }
        for (const profile of manager.dashboard.profiles()) {
          // A caller still waiting for runtime preparation has no backend or work to drain.
          if (manager.dashboard.awaitingAdmission(profile)) continue;
          await confirmUpdateIdle(profile, manager.requestProfileDesktopRpc(profile, 'session.active_list', {}, 60_000));
        }
      }
    } catch (error) {
      for (const manager of managers) manager.updating = false;
      throw error;
    }
  }

  /** The official pause verb owns draining and exit; never force past a failed ACK. */
  async pauseForUpdate(): Promise<void> {
    await this.withRuntimeMaintenance(async () => {
    for (const manager of [this, ...this.homeManagers.values()]) {
      const child = manager.child;
      if (!child?.pid) continue;
      const launch = resolveManagedHermesLaunch(manager.options);
      if (!launch || launch.args[0] !== '-m') throw new Error('当前 Hermes 无法执行官方暂停更新流程。');
      const root = hermesRoot(manager.options.homeDir || homedir(), manager.env);
      const startupTimeoutMs = manager.options.startupTimeoutMs || gatewayStartupTimeoutMs(configuredHermesProfiles(root).length);
      await pauseOwnedHermesForUpdate(launch.command, root, child.pid, {
        ...(manager.options.portableRuntime ? {} : process.env), ...manager.env, HERMES_HOME: root,
        HERMES_GATEWAY_LOCK_DIR: path.join(root, 'cache', 'gateway-locks'),
        PYTHONPATH: appendPythonPath(launch.pythonPathEntry, manager.env.PYTHONPATH),
      }, startupTimeoutMs, manager.options.signal);
    }
    });
  }

  cancelUpdatePreparation(): void {
    this.updating = false;
    for (const manager of this.homeManagers.values()) manager.cancelUpdatePreparation();
  }

  suspendForUpdate(): Promise<void> {
    return this.suspend(Symbol());
  }

  private async suspend(generation: symbol): Promise<void> {
    this.runtimeGeneration = generation;
    const keepProjectBots = generation === this.hostReload;
    this.stopped = true;
    await this.startPromise?.catch(() => undefined);
    this.child = undefined;
    this.attachedGatewayPid = undefined;
    this.managedConfig = undefined;
    this.startPromise = undefined;
    this.stopped = true;
    const homes = new Set(keepProjectBots ? [] : [...this.homeManagers.values(), ...this.retiredHomeManagers]);
    for (const manager of homes) this.retiredHomeManagers.add(manager);
    if (!keepProjectBots) this.homeManagers.clear();
    await Promise.all([this.stopDashboardBackends(),
      ...[...homes].map(manager => manager.suspendForUpdate()),
      ...[...this.spawnedChildren].map(child => this.stopTrackedChild(child))]);
  }

  stop(): void {
    this.runtimeGeneration = Symbol();
    this.stopped = true;
    this.child = undefined;
    this.attachedGatewayPid = undefined;
    this.managedConfig = undefined;
    void this.stopDashboardBackends().catch(() => undefined);
    for (const manager of this.homeManagers.values()) this.retiredHomeManagers.add(manager);
    this.homeManagers.clear();
    for (const manager of this.retiredHomeManagers) manager.stop();
    for (const child of this.spawnedChildren) void this.stopTrackedChild(child).catch(() => undefined);
  }

  private async stopDashboardBackends(): Promise<void> {
    this.dashboard.cancelAdmissions();
    for (const client of this.canonicalSockets.values()) {
      client.close();
      if (client.hasRunningProcess()) this.closingCanonicalSockets.add(client);
    }
    this.canonicalSockets.clear();
    const sockets = [...this.desktopSockets.values()];
    this.desktopSockets.clear();
    for (const socket of await Promise.all(sockets.map(item => item.catch(() => undefined)))) socket?.close();
    await this.dashboard.stopAll();
  }

  private async ensureClient(preflight?: ProjectGatewayPreflight): Promise<HermesClient> {
    await this.awaitPreparedRuntime();
    if (this.isUpdateBlocked()) throw new Error('Hermes 正在切换版本，请稍后重试。');
    const externalKey = (this.env.API_SERVER_KEY || "").trim();
    if (externalKey && !portableRuntimeRequired() && !this.options.portableRuntime) return this.makeClient(readHermesConnectionConfig(this.env));
    if (this.stopped) {
      throw new HermesClientError("network", "Hermes runtime is shutting down");
    }
    if (this.startPromise) {
      await this.startPromise;
      if (this.stopped) throw new HermesClientError("network", "Hermes runtime is shutting down");
    }
    if (this.managedConfig && (this.child || (this.attachedGatewayPid && this.existingGateway()?.pid === this.attachedGatewayPid))) return this.makeClient(this.managedConfig);
    this.startPromise ??= this.startManaged(preflight).finally(() => {
      this.startPromise = undefined;
    });
    await this.startPromise;
    if (!this.managedConfig) throw new HermesClientError("network", "Hermes runtime did not start");
    return this.makeClient(this.managedConfig);
  }

  private makeClient(config: HermesConnectionConfig, declaredToolsets: HermesToolset[] = []): HermesClient {
    return this.options.clientFactory?.(config) || new HermesClient({ ...config, declaredToolsets,
      // A client handed out before the update must not submit a new turn during validation.
      fetchImpl: (input, init) => {
        if (!['GET', 'HEAD'].includes((init?.method || 'GET').toUpperCase())) this.assertStartupAllowed();
        return fetch(input, init);
      } });
  }

  private existingGateway() {
    // Candidate update validation must start its own tested runtime, and portable
    // deployments must stay inside their bound runtime rather than attach globally.
    if (this.updating || this.options.portableRuntime || portableRuntimeRequired()) return undefined;
    const home = this.options.homeDir || homedir();
    return existingHermesGateway(hermesRoot(home, this.env), safeProfile(this.env), home, this.env);
  }

  private preparePluginRuntime(launch: ManagedHermesLaunch) {
    if (portableRuntimeForPython(launch.command)) return;
    preparePluginRuntime(hermesRoot(this.options.homeDir || homedir(), this.env), launch.pythonPathEntry, this.env);
  }

  private checkGatewayMcp(launch: ManagedHermesLaunch, signal?: AbortSignal) {
    this.preparePluginRuntime(launch);
    return assertHermesMcpDependencies(launch.command, {
      ...this.env, PYTHONPATH: appendPythonPath(launch.pythonPathEntry, this.env.PYTHONPATH),
    }, signal);
  }

  private async startManaged(preflight?: ProjectGatewayPreflight): Promise<void> {
    const existing = this.existingGateway();
    if (existing) {
      const apiKey = resolveRoleApiKey(this.options, this.env, safeProfile(this.env), '');
      if (apiKey) {
        const config = { baseUrl: existing.baseUrl, apiKey };
        // The disk advertisement is only discovery. Authentication and capability
        // probing must succeed before this process can use the existing listener.
        await this.makeClient(config).probe(AbortSignal.timeout(10_000));
        this.assertStartupAllowed();
        this.attachedGatewayPid = existing.pid;
        this.managedConfig = config;
        return;
      }
    }
    this.attachedGatewayPid = undefined;
    const launch = resolveManagedHermesLaunch(this.options);
    if (!launch) {
      throw new HermesClientError(
        "invalid-config",
        portableRuntimeRequired() ? "Hermes 正在准备，请在设置中查看进度或重试。" : "Hermes is not installed. Install Hermes, or configure an absolute OXLYC_HERMES_EXECUTABLE/OXLYC_HERMES_PYTHON path.",
      );
    }

    if (launch.args[0] === "-m" && launch.args[1] === "hermes_cli.main" && !preflight?.consume(this.runtimeGeneration, launch)) {
      await this.checkGatewayMcp(launch, this.options.signal);
    }
    await launchManagedGateway(launch, this.options, this.env, {
      assertStartupAllowed: () => this.assertStartupAllowed(),
      onLaunch: (child, config) => {
        this.trackChild(child);
        this.child = child;
        this.managedConfig = config;
      },
      detach: child => {
        if (this.child !== child) return false;
        this.child = undefined;
        this.managedConfig = undefined;
        return true;
      },
      stopTrackedChild: child => this.stopTrackedChild(child),
      probe: (config, signal) => this.makeClient(config).probe(signal),
    });
  }
}

export const hermesRuntimeManager = new HermesRuntimeManager({ beforeStart: waitForDesktopStartup, webapp: true });
