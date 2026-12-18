import { HermesStartupDiagnostics } from './startupDiagnostics';
import { botWebappTicket, enableDefaultWebapp, launchOfficialWebapp, officialWebappBundle } from './officialWebapp';
import { existingHermesGateway } from './existingGateway';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from "node:crypto";
import { waitForDesktopStartup } from '../../desktopStartupReadiness';
import { DesktopRpc, type DesktopGatewayEvent } from './desktopRpc';
import { CanonicalGateway, HERMES_GATEWAY_STILL_STARTING } from './canonicalGateway';
import { assertHermesDesktopImports, assertHermesGatewayConfiguration, assertHermesMcpDependencies } from "./runtimeDependencies";
import { prepareHermesNetworkEnvironment } from "./runtimeNetwork";
import { preparePluginRuntime } from './pluginRuntime';
import { verifyHermesDesktopCompatibility } from "./desktopCompatibility";
import { spawnHermesPython as spawn } from './portableRuntimeProcess';
import { assertPortableRuntimeContext, getSelectedPortableRuntime, portableRuntimeForPython,
  portableRuntimeRequired, registerPortableRuntimeCandidate, runPortableRuntimeCandidate, waitForPortableRuntimeReady,
  type PortableRuntimeContext } from './portableRuntimeBinding';
import { stopOwnedHermesProcess } from "./runtimeProcess";
import { hasHermesUpdateWork, pauseOwnedHermesForUpdate } from './runtimeUpdatePause';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { setTimeout as delay } from 'node:timers/promises';
import { HermesClient, type HermesDesktopApiRequest } from "./client";
import { readHermesConnectionConfig, type HermesConnectionConfig } from "./connectionConfig";
import { HermesClientError, type HermesProbeResult } from "./types";
import { ensureGatewayListenerKey, ensureMainProfile, hermesProfileHome, hermesRoot } from "./hermesHome";
import { configuredHermesProfiles, prepareHermesMcpProfiles } from "../../capabilityCore/hermesMcpRegistration";
import { profileNameForRole } from "./roleProfileSync";
import {
  hermesRuntimeUpdateMarkerPath,
  readHermesRuntimeUpdateMarker,
  usesUpdatedHermesPackage,
} from "./runtimeUpdateMarker";
import type { HermesToolset } from "./types";

type Environment = Record<string, string | undefined>;

export type ManagedHermesLaunch = {
  command: string;
  args: string[];
  cwd?: string;
  pythonPathEntry?: string;
};

type HermesChildProcess = {
  stopTree?: () => Promise<void>;
  pid?: number;
  stdout?: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  once: (event: "error" | "exit" | "spawn", listener: (...args: unknown[]) => void) => unknown;
  kill: () => boolean;
};

type HermesDashboardBackend = {
  baseUrl: string;
  child: HermesChildProcess;
  token: string;
};

type RuntimeManagerOptions = {
  webapp?: boolean;
  beforeStart?: () => Promise<void>;
  portableRuntime?: PortableRuntimeContext;
  signal?: AbortSignal;
  env?: Environment;
  platform?: NodeJS.Platform;
  homeDir?: string;
  cwd?: string;
  exists?: (candidate: string) => boolean;
  allocatePort?: () => Promise<number>;
  launchChild?: (launch: ManagedHermesLaunch, env: NodeJS.ProcessEnv) => HermesChildProcess;
  clientFactory?: (config: HermesConnectionConfig) => HermesClient;
  startupTimeoutMs?: number;
  /** 每个角色 Profile 的 API_SERVER_KEY 解析器（默认从 profile .env 读取）。 */
  roleApiKeyResolver?: (roleId: string) => string;
};

const LOOPBACK_HOST = "127.0.0.1";
// Multiplexed gateways can discover MCP tools serially before exposing /health.
// Windows cold-start logs show 7-10s per canvas profile, in addition to interpreter startup.
function gatewayStartupTimeoutMs(configuredProfiles: number): number {
  return Math.min(15 * 60_000, Math.max(120_000, 30_000 + configuredProfiles * 15_000));
}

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
// Desktop also warms the gateway module before serving its readiness endpoint.
const DEFAULT_DESKTOP_STARTUP_TIMEOUT_MS = 120_000;
const CHILD_EXIT_TIMEOUT_MS = 3_000;

function safeProfile(env: Environment): string {
  const profile = (env.OXLYC_HERMES_PROFILE || "oxlyc").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) {
    throw new HermesClientError("invalid-config", "OXLYC_HERMES_PROFILE must be a safe profile name");
  }
  return profile;
}

function safeRoleId(roleId: string): string {
  const slug = roleId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, 40) || "oxlyc";
}

function requiredAbsoluteFile(candidate: string, label: string, exists: (candidate: string) => boolean): string {
  if (!path.isAbsolute(candidate) || !exists(candidate)) {
    throw new HermesClientError("invalid-config", `${label} must be an existing absolute file path`);
  }
  return path.normalize(candidate);
}

function pythonCandidates(root: string, platform: NodeJS.Platform): string[] {
  return platform === "win32"
    ? [path.join(root, "venv", "Scripts", "python.exe"), path.join(root, ".venv", "Scripts", "python.exe")]
    : [path.join(root, "venv", "bin", "python"), path.join(root, ".venv", "bin", "python")];
}

function updatedHermesSourceRoot(pythonExecutable: string, exists: (candidate: string) => boolean): string | undefined {
  const marker = readHermesRuntimeUpdateMarker(pythonExecutable);
  if (!marker) return undefined;
  const runtimeRoot = path.dirname(path.dirname(hermesRuntimeUpdateMarkerPath(pythonExecutable)));
  const sourceRoot = path.join(runtimeRoot, "hermes-agent-sources", marker.sha);
  return exists(sourceRoot) ? sourceRoot : undefined;
}

/**
 * Resolve only explicit or Hermes-owned runtimes. Deliberately never launches a
 * bare `hermes`/`python` from PATH, which could be an unrelated or hijacked shim.
 */
export function resolveManagedHermesLaunch(options: RuntimeManagerOptions = {}): ManagedHermesLaunch | undefined {
  const env = options.env || process.env;
  const exists = options.exists || existsSync;
  const platform = options.platform || process.platform;
  safeProfile(env);
  // Official multiplex ownership belongs to default. OXLYC's active profile
  // remains a /p/<profile> client; never turn it into a second host owner.
  const gatewayArgs = ["--profile", "default", "gateway", "run", "--external-supervisor", "--quiet"];

  const portable = options.portableRuntime || getSelectedPortableRuntime();
  if (portable) {
    assertPortableRuntimeContext(portable);
    return { command: portable.python, args: ['-m', 'hermes_cli.main', ...gatewayArgs],
      cwd: portable.repo, pythonPathEntry: portable.repo };
  }
  if (portableRuntimeRequired()) return undefined;
  const executable = (env.OXLYC_HERMES_EXECUTABLE || "").trim();
  if (executable) {
    return {
      command: requiredAbsoluteFile(executable, "OXLYC_HERMES_EXECUTABLE", exists),
      args: gatewayArgs,
    };
  }

  const configuredSource = (env.OXLYC_HERMES_SOURCE_DIR || "").trim();
  if (configuredSource && (!path.isAbsolute(configuredSource) || !exists(configuredSource))) {
    throw new HermesClientError(
      "invalid-config",
      "OXLYC_HERMES_SOURCE_DIR must be an existing absolute directory path",
    );
  }
  const sourceDir = configuredSource ? path.normalize(configuredSource) : undefined;

  const configuredPython = (env.OXLYC_HERMES_PYTHON || "").trim();
  if (configuredPython) {
    const useInstalledPackage = usesUpdatedHermesPackage(configuredPython);
    // Hermes is installed editable from a versioned source cache. Its generated
    // editable finder maps packages, but can omit top-level runtime modules such
    // as hermes_state_registry.py. Keep PYTHONPATH on the exact source revision
    // named by the update marker; never fall back to a potentially different
    // checkout when an updated package is active.
    const runtimeSource = useInstalledPackage ? updatedHermesSourceRoot(configuredPython, exists) : sourceDir;
    return {
      command: requiredAbsoluteFile(configuredPython, "OXLYC_HERMES_PYTHON", exists),
      args: ["-m", "hermes_cli.main", ...gatewayArgs],
      ...(runtimeSource ? { cwd: runtimeSource, pythonPathEntry: runtimeSource } : {}),
    };
  }

  const roots = [
    ...(sourceDir ? [sourceDir] : []),
    ...(platform === "win32" && env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, "hermes", "hermes-agent")] : []),
    path.join(options.homeDir || homedir(), ".hermes", "hermes-agent"),
    path.resolve(options.cwd || process.cwd(), "..", "hermes-agent-main"),
  ];
  for (const root of [...new Set(roots.map((item) => path.normalize(item)))]) {
    if (!exists(root)) continue;
    const python = pythonCandidates(root, platform).find((candidate) => exists(candidate));
    if (!python) continue;
    return {
      command: python,
      args: ["-m", "hermes_cli.main", ...gatewayArgs],
      cwd: root,
      pythonPathEntry: root,
    };
  }

  return undefined;
}

export async function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, LOOPBACK_HOST, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not allocate a Hermes loopback port")));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

function appendPythonPath(entry: string | undefined, current: string | undefined): string | undefined {
  if (!entry) return current;
  return current ? `${entry}${path.delimiter}${current}` : entry;
}

/** Pin downstream dispatchers too: their default PATH lookup can select another installation. */
export function resolveManagedHermesWorkerExecutable(
  launch: ManagedHermesLaunch,
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = existsSync,
): string {
  const portable = portableRuntimeForPython(launch.command);
  if (portable) return portable.worker;
  const usesPythonModule = launch.args[0] === "-m" && launch.args[1] === "hermes_cli.main";
  // An explicit executable was already validated by resolveManagedHermesLaunch.
  if (!usesPythonModule) return launch.command;
  const executable = path.join(path.dirname(launch.command), platform === "win32" ? "hermes.exe" : "hermes");
  // Fail before starting a gateway if its own CLI is missing. Never fall through to PATH.
  return requiredAbsoluteFile(executable, "Managed Hermes worker executable", exists);
}

/**
 * 判断是否要让 Hermes 后端进程弹出可见的控制台窗口（黑色窗口）。
 *
 * 默认 Hermes 作为后台 sidecar 由 Electron 静默拉起（windowsHide: true，窗口隐藏），
 * 用户只看到 oxlyc 界面、看不到后端的黑色控制台。
 * 如需观察 Hermes 后端运行日志/调试，设置环境变量 OXLYC_HERMES_SHOW_CONSOLE=1，
 * 即可让 Hermes 的黑色控制台窗口显示出来，并实时透传其 stdout/stderr。
 * 仅对 Windows 有效（macOS/Linux 无此概念，忽略该开关）。
 */
export function shouldShowHermesConsole(env: NodeJS.ProcessEnv): boolean {
  return String(env.OXLYC_HERMES_SHOW_CONSOLE || "").trim() === "1";
}

export function defaultLaunchChild(launch: ManagedHermesLaunch, env: NodeJS.ProcessEnv): HermesChildProcess {
  // 显示控制台窗口时：windowsHide: false 让黑色窗口可见，并把 stdout/stderr 透传到控制台，
  // 便于用户实时看到 Hermes 后端日志；此时不再走 stderr pipe 的启动诊断采集（日志在窗口里）。
  if (shouldShowHermesConsole(env)) {
    const child = spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      env,
      shell: false,
      stdio: "inherit",
      windowsHide: false,
    });
    return Object.assign(child, { stopTree: () => stopOwnedHermesProcess(child, { preserveKanbanWorkers: true }) });
  }
  // 默认：后台静默运行，隐藏窗口；保留 stdout/stderr pipe 以采集启动诊断。
  const child = spawn(launch.command, launch.args, {
    cwd: launch.cwd,
    env,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  return Object.assign(child, { stopTree: () => stopOwnedHermesProcess(child, { preserveKanbanWorkers: true }) });
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

async function stopChildAndWait(child: HermesChildProcess): Promise<void> {
  if (child.stopTree) return child.stopTree();
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(finish, CHILD_EXIT_TIMEOUT_MS);
    timeout.unref?.();
    child.once("exit", finish);
    child.once("error", finish);
    try {
      if (!child.kill()) finish();
    } catch {
      finish();
    }
  });
}

export function safeHermesStartupDiagnostic(raw: string): string | undefined {
  if (/only the default profile can run the multiplexer|multiplex_requires_default_profile/i.test(raw)) {
    return 'Hermes 多角色网关必须由 default 启动；当前启动配置与官方网关规则不兼容';
  }
  const undefinedName = raw.match(/NameError: name '([A-Za-z_][A-Za-z0-9_]{0,100})' is not defined/);
  if (undefinedName) return `Hermes 后端加载失败：NameError（${undefinedName[1]} 未定义）`;
  const missingModule = raw.match(/ModuleNotFoundError: No module named '([A-Za-z_][A-Za-z0-9_.-]{0,100})'/);
  if (missingModule) return `Hermes 后端依赖无法加载：${missingModule[1]}`;
  if (/No messaging platforms enabled/i.test(raw)) {
    return 'Hermes 没有启用 Dopi 所需的 API 服务，请检查网关主配置的本地接口密钥';
  }
  if (/Another gateway instance is already running/i.test(raw)) {
    return "Hermes 网关仍被旧进程占用，无法启动新实例";
  }
  if (/aiohttp not installed/i.test(raw)) {
    return "Hermes API Server dependency aiohttp is not installed";
  }
  const missingProfile = raw.match(/Profile '[a-zA-Z0-9_-]+' does not exist/);
  if (missingProfile) return missingProfile[0];
  if (/(address|port).{0,80}(already in use|in use)|api_server_port_in_use/i.test(raw)) {
    return "Hermes API Server loopback port is already in use";
  }
  if (/API_SERVER_KEY.{0,80}(invalid|required)/i.test(raw)) {
    return "Hermes API Server rejected its local authentication key";
  }
  return undefined;
}

export type ProjectGatewayPreflight = { consume: (generation: symbol, launch: ManagedHermesLaunch) => boolean };

export class HermesRuntimeManager {
  private runtimeGeneration = Symbol();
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
  private readonly dashboardBackends = new Map<string, Promise<HermesDashboardBackend>>();
  private readonly dashboardAdmissionWaits = new Map<string, (reason: Error) => void>();
  private readonly dashboardStartups = new Set<Promise<HermesDashboardBackend>>();
  private readonly desktopSockets = new Map<string, Promise<DesktopRpc>>();
  private readonly desktopListeners = new Set<(profile: string, event: DesktopGatewayEvent, home?: string) => void>();
  private readonly homeManagers = new Map<string, HermesRuntimeManager>();
  private stopped = false;
  private updating = false;
  private readonly updateValidation = new AsyncLocalStorage<{ active: boolean }>();

  constructor(options: RuntimeManagerOptions = {}) {
    this.options = options;
    this.env = options.env || process.env;
  }

  async start(): Promise<void> {
    await this.ensureClient();
  }

  /** Reload profile model/.env changes without restarting the Electron app. */
  async restart(): Promise<void> {
    if (this.isUpdateBlocked()) throw new Error('Hermes 正在切换版本，请稍后重试。');
    await this.suspendForUpdate();
    this.stopped = false;
    this.updating = false;
    await this.ensureClient();
  }

  /** Keep public task admission closed until the coordinator commits or restores the old runtime. */
  async restartForUpdateValidation(signal?: AbortSignal): Promise<void> {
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
        await this.verifyUpdateCompatibility();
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
      () => this.verifyCandidate(admitted.context.repo, admitted.context.python, admitted.context, signal)); }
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

  async verifyUpdateCandidate(sourceRoot: string, candidatePython?: string): Promise<void> {
    const launch = resolveManagedHermesLaunch(this.options);
    if (!launch || launch.args[0] !== '-m') throw new Error('Hermes 更新需要受管理的 Python 运行时。');
    await this.verifyCandidate(sourceRoot, candidatePython || launch.command, undefined, this.options.signal);
  }

  private async verifyCandidate(sourceRoot: string, python: string, portableRuntime?: PortableRuntimeContext,
    signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const home = mkdtempSync(path.join(tmpdir(), 'oxlyc-hermes-candidate-'));
    const inherited: NodeJS.ProcessEnv = portableRuntime
      ? Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(SystemRoot|WINDIR|ComSpec|PATHEXT|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)))
      : { ...process.env, ...this.env };
    const isolated: NodeJS.ProcessEnv = {};
    if (portableRuntime) {
      for (const [key, name] of Object.entries({ HOME: 'user', USERPROFILE: 'user', APPDATA: 'roaming',
        LOCALAPPDATA: 'local', TEMP: 'tmp', TMP: 'tmp', TMPDIR: 'tmp' })) {
        isolated[key] = path.join(home, name);
        mkdirSync(isolated[key]!, { recursive: true });
      }
      isolated.PATH = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
      isolated.NO_PROXY = '127.0.0.1,localhost,::1';
    }
    const env: NodeJS.ProcessEnv = { ...inherited, ...isolated,
      OXLYC_HERMES_EXECUTABLE: undefined, OXLYC_HERMES_PYTHON: python,
      OXLYC_HERMES_SOURCE_DIR: sourceRoot, OXLYC_HERMES_PROFILE: 'oxlyc',
      HERMES_HOME: home, HERMES_PROFILE: undefined, API_SERVER_KEY: undefined,
      HERMES_GATEWAY_LOCK_DIR: path.join(home, 'cache', 'gateway-locks'),
      PYTHONPATH: sourceRoot, HERMES_DISABLE_LAZY_INSTALLS: '1',
      TMP: home, TEMP: home, TMPDIR: home,
    };
    // No user config, cron, keys, model calls or databases enter the candidate.
    const config = 'model:\n  default: runtime-verification\n  provider: custom\n  base_url: http://127.0.0.1:9/v1\n  api_key: runtime-verification-placeholder\nonboarding:\n  run: false\nsessions:\n  auto_prune: false\nmcp_servers: {}\n';
    for (const profile of ['default', 'oxlyc', 'candidate-role']) {
      const directory = hermesProfileHome(profile, home, env);
      mkdirSync(directory, { recursive: true });
      writeFileSync(path.join(directory, 'config.yaml'), config);
      ensureGatewayListenerKey(directory);
    }
    const candidate = new HermesRuntimeManager({ env, homeDir: home, portableRuntime, signal });
    const cancel = () => candidate.stop();
    let validationFailure: { error: unknown } | undefined;
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      signal?.throwIfAborted();
      await assertHermesDesktopImports(python, env, signal);
      await assertHermesGatewayConfiguration(python, { ...env,
        API_SERVER_ENABLED: 'true', API_SERVER_HOST: LOOPBACK_HOST, API_SERVER_PORT: '49152',
        GATEWAY_MULTIPLEX_PROFILES: '1',
      }, signal);
      await candidate.verifyUpdateCompatibility();
      const role = await candidate.createClientForRole('candidate-role');
      const probe = await role.probe();
      if (!probe.compatibility.compatible) throw new Error('Hermes 候选版本的角色路由验收失败');
      await candidate.requestProfileDesktopRpc('oxlyc', 'profiles.list', {});
      // Exercise the native roster refresh and composer config reads before
      // replacing the running version; an import/health probe misses these.
      await candidate.verifyCandidateGroupRead('groups.capabilities', { profile: 'oxlyc' });
      await candidate.verifyCandidateGroupRead('groups.list', { profile: 'oxlyc', limit: 1, offset: 0 });
      await candidate.requestProfileDesktopRpc('oxlyc', 'config.get', { profile: 'oxlyc', key: 'busy' });
      signal?.throwIfAborted();
    } catch (error) {
      validationFailure = { error };
    } finally {
      signal?.removeEventListener('abort', cancel);
    }

    try { await candidate.suspendForUpdate(); }
    catch (error) {
      // A live process may still hold the program files and isolated profile.
      const failures = validationFailure ? [validationFailure.error, error] : [error];
      throw Object.assign(new AggregateError(failures, 'HERMES_CANDIDATE_PROCESS_CLEANUP_FAILED', { cause: error }), { preserveCandidate: true });
    }
    // Windows can retain file handles after exit. A deferred removal is non-fatal.
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      .catch(error => console.warn('[Hermes update] 候选验证目录清理已延后:', home, error));
    if (validationFailure) throw validationFailure.error;
  }

  /** REST can already be healthy while the owner of Group Chat is still starting. */
  private async verifyCandidateGroupRead(method: 'groups.capabilities' | 'groups.list', params: Record<string, unknown>): Promise<void> {
    const signal = this.options.signal;
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      try {
        await this.requestProfileDesktopRpc('oxlyc', method, params);
        return;
      } catch (error) {
        signal?.throwIfAborted();
        // Hermes uses OWNER_LOST_CODE for a temporarily unavailable owner. Only replay candidate reads.
        if (attempt >= 3 || !(error instanceof Error && 'code' in error && error.code === 5124)) throw error;
        await delay(500, undefined, { signal });
      }
    }
  }

  /** Updates and rollbacks must satisfy both the Runs and embedded-page APIs. */
  async verifyUpdateCompatibility(): Promise<void> {
    const result = await this.probe();
    if (!result.compatibility.compatible) {
      throw new Error(`Hermes 官方接口不兼容（${result.compatibility.issues.join(', ')}）。`);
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
      { baseUrl, apiKey: this.resolveRoleApiKey(roleId, fallbackKey) },
      this.declaredRoleToolsets(roleProfile),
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
    return this.makeClient({ baseUrl, apiKey: this.resolveRoleApiKey(profile, fallbackKey) });
  }

  private resolveRoleApiKey(roleId: string, fallback: string): string {
    if (this.options.roleApiKeyResolver) {
      try {
        const key = this.options.roleApiKeyResolver(roleId).trim();
        if (key.length >= 16) return key;
      } catch {
        // fall through
      }
    }
    // 兜底：读角色 Profile 的 .env（multiplex 下每个 named profile 独立 API_SERVER_KEY）。
    try {
      const profile = profileNameForRole(safeRoleId(roleId));
      const envFile = path.join(hermesProfileHome(profile, this.options.homeDir || homedir(), this.env), ".env");
      if (this.options.exists ? this.options.exists(envFile) : existsSync(envFile)) {
        const text = readFileSafe(envFile);
        const match = text.split("\n").find((line) => line.startsWith("API_SERVER_KEY="));
        if (match) {
          const key = match.slice("API_SERVER_KEY=".length).trim();
          if (key.length >= 16) return key;
        }
      }
    } catch {
      // fall through to main key
    }
    return fallback;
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
    const profile = safeRoleId(profileName);
    const backend = await this.ensureDashboardBackend(profile);
    this.assertStartupAllowed();
    const method = request.method || "GET";
    const pathValue = String(request.path || "");
    if (!pathValue.startsWith("/api/") || pathValue.includes("\\") || /[\r\n]/.test(pathValue)) {
      throw new HermesClientError("invalid-config", "Hermes Desktop API path is invalid");
    }
    if (!["GET", "POST", "PUT", "DELETE", "PATCH"].includes(method)) {
      throw new HermesClientError("invalid-config", "Hermes Desktop API method is invalid");
    }
    const controller = new AbortController();
    const timeoutMs = Number.isFinite(request.timeoutMs)
      ? Math.min(120_000, Math.max(1_000, Number(request.timeoutMs)))
      : 15_000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${backend.baseUrl}${pathValue}`, {
        method,
        headers: {
          "X-Hermes-Session-Token": backend.token,
          ...(request.body === undefined || method === "GET" ? {} : { "Content-Type": "application/json" }),
        },
        ...(request.body === undefined || method === "GET" ? {} : { body: JSON.stringify(request.body) }),
        signal: controller.signal,
      });
      const body = await response.json().catch(() => undefined);
      if (!response.ok) {
        const detail =
          body && typeof body === "object"
            ? String((body as Record<string, unknown>).detail || (body as Record<string, unknown>).message || "")
            : "";
        throw new HermesClientError(
          response.status === 401 || response.status === 403 ? "unauthorized" : "http",
          detail || `Hermes Desktop API ${method} ${pathValue} failed with HTTP ${response.status}`,
          response.status,
        );
      }
      return body;
    } catch (error) {
      if (error instanceof HermesClientError) throw error;
      if (controller.signal.aborted)
        throw new HermesClientError("timeout", `Hermes Desktop API timed out after ${timeoutMs}ms`);
      throw new HermesClientError(
        "network",
        error instanceof Error ? error.message : "Hermes Desktop API request failed",
      );
    } finally {
      clearTimeout(timer);
    }
  }

  onDesktopEvent(listener: (profile: string, event: DesktopGatewayEvent, home?: string) => void): () => void {
    this.desktopListeners.add(listener);
    return () => { this.desktopListeners.delete(listener); };
  }

  /** Inspect existing transports without launching a backend for every BOT. */
  startedDesktopRoutes(): Array<{ home: string; profile: string }> {
    const routes = [...new Set([...this.dashboardBackends.keys(), ...this.canonicalSockets.keys()])].map(profile => ({ home: hermesRoot(this.options.homeDir || homedir(), this.env), profile }));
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
    if (this.stopped) throw new Error('Hermes runtime is shutting down');
    if (!path.isAbsolute(home)) throw new Error('Hermes project home must be absolute');
    const resolved = path.resolve(home);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    let manager = this.homeManagers.get(key);
    if (!manager) {
      const temporary = path.join(resolved, 'cache', 'temp');
      mkdirSync(temporary, { recursive: true });
      manager = new HermesRuntimeManager({ ...this.options, env: { ...this.env,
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
      pending = this.ensureDashboardBackend(profile).then(backend => new DesktopRpc(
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

  private declaredRoleToolsets(profile: string): HermesToolset[] {
    try {
      const configPath = path.join(hermesProfileHome(profile, this.options.homeDir || homedir(), this.env), "config.yaml");
      if (!(this.options.exists ? this.options.exists(configPath) : existsSync(configPath))) return [];
      const config = readFileSafe(configPath);
      const declared: HermesToolset[] = [];
      if (/^\s+-\s+kanban\s*$/mu.test(config)) {
        declared.push({
          name: "kanban",
          enabled: true,
          tools: ["kanban_create", "kanban_show", "kanban_list", "kanban_complete"],
        });
      }
      const mcpEntry = /^ {2}(oxlyc(?:_[a-f0-9]{16})?):\s*\n((?: {4}[^\n]*\n)*)/mu.exec(config);
      if (mcpEntry && !/^\s+enabled:\s*false\s*$/mu.test(mcpEntry[2])) {
        declared.push({ name: `mcp-${mcpEntry[1]}`, enabled: true, tools: [] });
      }
      return declared;
    } catch {
      return [];
    }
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
    while (managers.some(manager => manager.startPromise || manager.dashboardStartups.size)) {
      await Promise.all(managers.flatMap(manager => [manager.startPromise, ...manager.dashboardStartups]));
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
        for (const profile of manager.dashboardBackends.keys()) {
          // A caller still waiting for runtime preparation has no backend or work to drain.
          if (manager.dashboardAdmissionWaits.has(profile)) continue;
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

  async suspendForUpdate(): Promise<void> {
    this.runtimeGeneration = Symbol();
    this.stopped = true;
    await this.startPromise?.catch(() => undefined);
    this.child = undefined;
    this.attachedGatewayPid = undefined;
    this.managedConfig = undefined;
    this.startPromise = undefined;
    this.stopped = true;
    const homes = new Set([...this.homeManagers.values(), ...this.retiredHomeManagers]);
    for (const manager of homes) this.retiredHomeManagers.add(manager);
    this.homeManagers.clear();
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
    // Portable preparation may itself be waiting for this shutdown to finish.
    for (const cancel of this.dashboardAdmissionWaits.values()) cancel(new Error('Hermes runtime is shutting down'));
    for (const client of this.canonicalSockets.values()) {
      client.close();
      if (client.hasRunningProcess()) this.closingCanonicalSockets.add(client);
    }
    this.canonicalSockets.clear();
    const sockets = [...this.desktopSockets.values()];
    this.desktopSockets.clear();
    for (const socket of await Promise.all(sockets.map(item => item.catch(() => undefined)))) socket?.close();
    const pending = [...this.dashboardBackends.values()];
    this.dashboardBackends.clear();
    const backends = await Promise.all(pending.map((item) => item.catch(() => undefined)));
    await Promise.all(backends.map((backend) => (backend ? this.stopTrackedChild(backend.child) : Promise.resolve())));
  }

  private ensureDashboardBackend(profile: string): Promise<HermesDashboardBackend> {
    if (this.stopped) return Promise.reject(new Error('Hermes runtime is shutting down'));
    const existing = this.dashboardBackends.get(profile);
    if (existing) return existing;
    const pending = this.startDashboardBackend(profile).catch((error) => {
      if (this.dashboardBackends.get(profile) === pending) this.dashboardBackends.delete(profile);
      throw error;
    });
    this.dashboardBackends.set(profile, pending);
    return pending;
  }

  private async startDashboardBackend(profile: string): Promise<HermesDashboardBackend> {
    const stopped = new Promise<never>((_, reject) => this.dashboardAdmissionWaits.set(profile, reject));
    try {
      await Promise.race([this.awaitPreparedRuntime(), stopped]);
      this.assertStartupAllowed();
    } finally { this.dashboardAdmissionWaits.delete(profile); }
    const startup = this.launchDashboardBackend(profile);
    this.dashboardStartups.add(startup);
    try { return await startup; }
    finally { this.dashboardStartups.delete(startup); }
  }

  private async launchDashboardBackend(profile: string): Promise<HermesDashboardBackend> {
    const gatewayLaunch = resolveManagedHermesLaunch(this.options);
    if (!gatewayLaunch) throw new HermesClientError("invalid-config", "Hermes is not installed");
    this.preparePluginRuntime(gatewayLaunch);
    const profileArg = gatewayLaunch.args.indexOf("--profile");
    const prefix = profileArg >= 0 ? gatewayLaunch.args.slice(0, profileArg) : [];
    const port = await (this.options.allocatePort || allocateLoopbackPort)();
    const token = crypto.randomBytes(32).toString("base64url");
    const launch: ManagedHermesLaunch = {
      ...gatewayLaunch,
      // oxlyc owns a backend for this profile; newer Hermes otherwise routes
      // named-profile serve to the machine-level dashboard process.
      args: [...prefix, "--profile", profile, "serve", "--isolated", "--host", LOOPBACK_HOST, "--port", String(port)],
    };
    const childEnv: NodeJS.ProcessEnv = {
      ...(this.options.portableRuntime ? {} : process.env),
      ...this.env,
      HERMES_GATEWAY_LOCK_DIR: path.join(hermesRoot(this.options.homeDir || homedir(), this.env), 'cache', 'gateway-locks'),
      HERMES_DASHBOARD_SESSION_TOKEN: token,
      HERMES_DESKTOP: "1",
      HERMES_BIN: resolveManagedHermesWorkerExecutable(launch, this.options.platform, this.options.exists),
      HERMES_WEB_DIST: portableRuntimeForPython(launch.command)?.desktop || path.resolve(this.options.cwd || process.cwd(), ".generated", "hermes-desktop"),
      NO_COLOR: "1",
      PYTHONUNBUFFERED: "1",
      PYTHONUTF8: "1",
      OXLYC_HERMES_SOURCE_DIR: launch.pythonPathEntry || this.env.OXLYC_HERMES_SOURCE_DIR,
      PYTHONPATH: appendPythonPath(launch.pythonPathEntry, this.env.PYTHONPATH),
    };
    const networkEnv = gatewayLaunch.args[0] === '-m'
      ? await prepareHermesNetworkEnvironment(gatewayLaunch.command, childEnv, this.options.signal) : childEnv;
    this.assertStartupAllowed();
    const child = (this.options.launchChild || defaultLaunchChild)(launch, networkEnv);
    this.trackChild(child);
    const backend = { baseUrl: `http://${LOOPBACK_HOST}:${port}`, child, token };
    const startupDetails = new HermesStartupDiagnostics(child, networkEnv, 'desktop-backend');
    let failure: Error | undefined;
    let diagnostic: string | undefined;
    const collectSummary = (chunk: Buffer | string) => { diagnostic ||= safeHermesStartupDiagnostic(String(chunk)); };
    child.stderr?.on("data", collectSummary);
    child.once("error", (error) => {
      failure = error instanceof Error ? error : new Error("Hermes Desktop backend failed to launch");
    });
    child.once("exit", (code, signal) => {
      startupDetails.exit(code, signal);
      failure ||= new Error(
        `Hermes Desktop backend exited (${signal ? `signal ${String(signal)}` : `code ${String(code)}`})${diagnostic ? `: ${diagnostic}` : ''}`,
      );
      const current = this.dashboardBackends.get(profile);
      if (current) {
        void current
          .then((active) => {
            if (active.child === child) this.dashboardBackends.delete(profile);
          })
          .catch(() => undefined);
      }
    });
    const deadline = Date.now() + (this.options.startupTimeoutMs || DEFAULT_DESKTOP_STARTUP_TIMEOUT_MS);
    try {
      while (Date.now() < deadline) {
        this.assertStartupAllowed();
        if (failure) throw failure;
        try {
          const response = await fetch(`${backend.baseUrl}/api/status`, {
            headers: { "X-Hermes-Session-Token": token },
            signal: AbortSignal.timeout(2_000),
          });
          if (response.ok) return backend;
        } catch {
          // Python imports and FastAPI startup can take several seconds on Windows.
        }
        await wait(150);
      }
      throw new HermesClientError(
        "timeout",
        `Hermes Desktop capability backend did not become ready${diagnostic ? `: ${diagnostic}` : ""}`,
      );
    } catch (error) {
      startupDetails.stop();
      await this.stopTrackedChild(child).catch(() => undefined);
      const failure = error instanceof HermesClientError
        ? new HermesClientError(error.code, error.message, error.status)
        : new Error(error instanceof Error ? error.message : 'Hermes Desktop backend failed to start');
      throw startupDetails.attach(failure, error);
    } finally {
      child.stderr?.removeListener('data', collectSummary);
      startupDetails.stop();
    }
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
      const apiKey = this.resolveRoleApiKey(safeProfile(this.env), '');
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
    // 主 Profile 必须在拉起网关前自举（目录骨架/config/.env/SOUL），
    // 否则 Hermes 网关对不存在的 Profile 直接退出（exit code 1）：
    //   Hermes sidecar exited before becoming ready (code 1): Profile 'x' does not exist
    try {
      ensureMainProfile(this.options.homeDir || homedir(), safeProfile(this.env), this.env);
    } catch {
      // 自举失败不抛：让网关自己报告（如权限问题），日志里会有更精确诊断。
    }

    const port = await (this.options.allocatePort || allocateLoopbackPort)();
    const profile = safeProfile(this.env);
    // New multiplex runners load the primary adapter from the root's secrets,
    // while /p/<profile> continues to authenticate with that profile's own key.
    // Keep both scoped credentials available across upgrades and rollbacks.
    ensureGatewayListenerKey(hermesRoot(this.options.homeDir || homedir(), this.env));
    const webapp = this.options.webapp && officialWebappBundle(launch, this.env, this.options.cwd || process.cwd());
    if (webapp) enableDefaultWebapp(hermesRoot(this.options.homeDir || homedir(), this.env), await allocateLoopbackPort());
    // Project synchronization may run after the UI opens: migrate the existing
    // profiles before the gateway takes its startup tool snapshot. Fail closed.
    const configuredProfiles = prepareHermesMcpProfiles(hermesRoot(this.options.homeDir || homedir(), this.env));
    // 主 Profile 也走 resolveRoleApiKey：与角色 Profile（createClientForRole）一致，
    // 优先读取 profile .env 的静态 API_SERVER_KEY，网关侧对 named profile 按 profile
    // 作用域读同一份 .env 鉴权；只有读不到（无 .env / key 过短）才 fallback 到随机 key，
    // 避免两边 key 不一致导致 probe() 收 401 而 25s 超时 SIGKILL（flapping）。
    const fallbackKey = crypto.randomBytes(32).toString("base64url");
    const apiKey = this.resolveRoleApiKey(profile, fallbackKey);
    const config = { baseUrl: `http://${LOOPBACK_HOST}:${port}/p/${profile}`, apiKey };
    const childEnv: NodeJS.ProcessEnv = {
      ...(this.options.portableRuntime ? {} : process.env),
      ...this.env,
      HERMES_HOME: hermesRoot(this.options.homeDir || homedir(), this.env),
      ...(webapp ? { HERMES_WEBAPP_DIST: webapp.dist } : {}),
      HERMES_PROFILE: undefined,
      // Official lock namespace override: independent project homes must never
      // discover or replace another project's (or the user's own) host gateway.
      HERMES_GATEWAY_LOCK_DIR: path.join(hermesRoot(this.options.homeDir || homedir(), this.env), 'cache', 'gateway-locks'),
      API_SERVER_ENABLED: "true",
      API_SERVER_HOST: LOOPBACK_HOST,
      API_SERVER_PORT: String(port),
      API_SERVER_KEY: apiKey,
      // 多 Profile multiplex：一个 gateway 同时服务 /p/<roleId>/ 路由，
      // 每个角色 Profile 用自己的 HERMES_HOME（SOUL/skills/memory/模型配置隔离）。
      GATEWAY_MULTIPLEX_PROFILES: "1",
      HERMES_BIN: resolveManagedHermesWorkerExecutable(launch, this.options.platform, this.options.exists),
      NO_COLOR: "1",
      PYTHONUNBUFFERED: "1",
      PYTHONUTF8: "1",
      OXLYC_HERMES_SOURCE_DIR: launch.pythonPathEntry || this.env.OXLYC_HERMES_SOURCE_DIR,
      PYTHONPATH: appendPythonPath(launch.pythonPathEntry, this.env.PYTHONPATH),
    };
    const networkEnv = launch.args[0] === '-m'
      ? await prepareHermesNetworkEnvironment(launch.command, childEnv, this.options.signal) : childEnv;
    this.assertStartupAllowed();
    const child = (this.options.launchChild || defaultLaunchChild)(launch, networkEnv);
    this.trackChild(child);
    this.child = child;
    this.managedConfig = config;

    const startupDetails = new HermesStartupDiagnostics(child, networkEnv, 'gateway');
    let startupFailure: Error | undefined;
    let startupDiagnostic: string | undefined;
    const collectSummary = (chunk: Buffer | string) => { startupDiagnostic ||= safeHermesStartupDiagnostic(String(chunk)); };
    child.stderr?.on("data", collectSummary);
    child.once("error", (error) => {
      startupFailure = error instanceof Error ? error : new Error("Hermes sidecar failed to launch");
    });
    child.once("exit", (code, signal) => {
      startupDetails.exit(code, signal);
      if (this.child === child) {
        this.child = undefined;
        this.managedConfig = undefined;
      }
      startupFailure ||= new Error(
        `Hermes sidecar exited before becoming ready (${signal ? `signal ${String(signal)}` : `code ${String(code)}`})${
          startupDiagnostic ? `: ${startupDiagnostic}` : ""
        }`,
      );
    });

    const startupTimeoutMs = this.options.startupTimeoutMs || gatewayStartupTimeoutMs(configuredProfiles);
    const deadline = Date.now() + startupTimeoutMs;
    const startupAbort = new AbortController();
    const startupTimer = setTimeout(() => startupAbort.abort(), startupTimeoutMs);
    try {
      while (Date.now() < deadline) {
        this.assertStartupAllowed();
        if (startupFailure) throw startupFailure;
        try {
          await this.makeClient(config).probe(startupAbort.signal);
          return;
        } catch (error) {
          if (error instanceof HermesClientError && error.code === "incompatible") throw error;
          if (error instanceof HermesClientError && error.code === "unauthorized") {
            throw new HermesClientError("unauthorized", "Hermes API Server rejected its local authentication key");
          }
          if (startupAbort.signal.aborted) break;
          await wait(Math.min(150, Math.max(0, deadline - Date.now())));
        }
      }
      throw new HermesClientError(
        "timeout",
        `Hermes sidecar did not become ready in time (${startupTimeoutMs / 1000}s)${startupDiagnostic ? `: ${startupDiagnostic}` : ""}`,
      );
    } catch (error) {
      startupDetails.stop();
      if (this.child === child) {
        this.child = undefined;
        this.managedConfig = undefined;
        try {
          await this.stopTrackedChild(child);
        } catch {
          // Best effort for a child owned by this manager.
        }
      }
      const failure = error instanceof HermesClientError
        ? new HermesClientError(error.code, error.message, error.status)
        : new HermesClientError("network", error instanceof Error ? error.message : "Hermes sidecar failed to start");
      throw startupDetails.attach(failure, error);
    } finally {
      child.stderr?.removeListener('data', collectSummary);
      startupDetails.stop();
      clearTimeout(startupTimer);
    }
  }
}

export const hermesRuntimeManager = new HermesRuntimeManager({ beforeStart: waitForDesktopStartup, webapp: true });

function readFileSafe(target: string): string {
  try {
    return readFileSync(target, "utf8");
  } catch {
    return "";
  }
}
