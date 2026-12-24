import crypto from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import type { HermesDesktopApiRequest } from './client';
import { hermesRoot } from './hermesHome';
import { portableRuntimeForPython } from './portableRuntimeBinding';
import {
  allocateLoopbackPort, appendPythonPath, defaultLaunchChild, LOOPBACK_HOST,
  resolveManagedHermesLaunch, resolveManagedHermesWorkerExecutable, safeHermesStartupDiagnostic, wait,
  type Environment, type HermesChildProcess, type ManagedHermesLaunch, type RuntimeManagerOptions,
} from './runtimeLaunch';
import { prepareHermesNetworkEnvironment } from './runtimeNetwork';
import { HermesStartupDiagnostics } from './startupDiagnostics';
import { HermesClientError } from './types';

// Desktop also warms the gateway module before serving its readiness endpoint.
const DEFAULT_DESKTOP_STARTUP_TIMEOUT_MS = 120_000;

type HermesDashboardBackend = {
  baseUrl: string;
  child: HermesChildProcess;
  token: string;
};

interface DashboardHost {
  isStopped(): boolean;
  awaitPreparedRuntime(): Promise<void>;
  assertStartupAllowed(): void;
  preparePluginRuntime(launch: ManagedHermesLaunch): void;
  trackChild(child: HermesChildProcess): void;
  stopTrackedChild(child: HermesChildProcess): Promise<void>;
}

/** One isolated settings backend per profile. Only admitted launches can block an update. */
export class DashboardBackends {
  private readonly backendsByProfile = new Map<string, Promise<HermesDashboardBackend>>();
  private readonly admissionWaits = new Map<string, (reason: Error) => void>();
  private readonly pendingStartups = new Set<Promise<HermesDashboardBackend>>();
  private readonly options: RuntimeManagerOptions;
  private readonly env: Environment;
  private readonly host: DashboardHost;

  constructor(options: RuntimeManagerOptions, env: Environment, host: DashboardHost) {
    this.options = options;
    this.env = env;
    this.host = host;
  }

  profiles() {
    return this.backendsByProfile.keys();
  }

  get startups(): ReadonlySet<Promise<HermesDashboardBackend>> {
    return this.pendingStartups;
  }

  awaitingAdmission(profile: string): boolean {
    return this.admissionWaits.has(profile);
  }

  cancelAdmissions(): void {
    // Portable preparation may itself be waiting for this shutdown to finish.
    for (const cancel of this.admissionWaits.values()) cancel(new Error('Hermes runtime is shutting down'));
  }

  async stopAll(): Promise<void> {
    const pending = [...this.backendsByProfile.values()];
    this.backendsByProfile.clear();
    const backends = await Promise.all(pending.map((item) => item.catch(() => undefined)));
    await Promise.all(backends.map((backend) => (backend ? this.host.stopTrackedChild(backend.child) : Promise.resolve())));
  }

  ensure(profile: string): Promise<HermesDashboardBackend> {
    if (this.host.isStopped()) return Promise.reject(new Error('Hermes runtime is shutting down'));
    const existing = this.backendsByProfile.get(profile);
    if (existing) return existing;
    const pending = this.startDashboardBackend(profile).catch((error) => {
      if (this.backendsByProfile.get(profile) === pending) this.backendsByProfile.delete(profile);
      throw error;
    });
    this.backendsByProfile.set(profile, pending);
    return pending;
  }

  private async startDashboardBackend(profile: string): Promise<HermesDashboardBackend> {
    const stopped = new Promise<never>((_, reject) => this.admissionWaits.set(profile, reject));
    try {
      await Promise.race([this.host.awaitPreparedRuntime(), stopped]);
      this.host.assertStartupAllowed();
    } finally { this.admissionWaits.delete(profile); }
    const startup = this.launchDashboardBackend(profile);
    this.pendingStartups.add(startup);
    try { return await startup; }
    finally { this.pendingStartups.delete(startup); }
  }

  private async launchDashboardBackend(profile: string): Promise<HermesDashboardBackend> {
    const gatewayLaunch = resolveManagedHermesLaunch(this.options);
    if (!gatewayLaunch) throw new HermesClientError("invalid-config", "Hermes is not installed");
    this.host.preparePluginRuntime(gatewayLaunch);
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
    this.host.assertStartupAllowed();
    const child = (this.options.launchChild || defaultLaunchChild)(launch, networkEnv);
    this.host.trackChild(child);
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
      const current = this.backendsByProfile.get(profile);
      if (current) {
        void current
          .then((active) => {
            if (active.child === child) this.backendsByProfile.delete(profile);
          })
          .catch(() => undefined);
      }
    });
    const deadline = Date.now() + (this.options.startupTimeoutMs || DEFAULT_DESKTOP_STARTUP_TIMEOUT_MS);
    try {
      while (Date.now() < deadline) {
        this.host.assertStartupAllowed();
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
      await this.host.stopTrackedChild(child).catch(() => undefined);
      const failure = error instanceof HermesClientError
        ? new HermesClientError(error.code, error.message, error.status)
        : new Error(error instanceof Error ? error.message : 'Hermes Desktop backend failed to start');
      throw startupDetails.attach(failure, error);
    } finally {
      child.stderr?.removeListener('data', collectSummary);
      startupDetails.stop();
    }
  }

  async request(profile: string, request: HermesDesktopApiRequest): Promise<unknown> {
    const backend = await this.ensure(profile);
    this.host.assertStartupAllowed();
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
}
