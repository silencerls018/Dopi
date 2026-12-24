import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import type { HermesClient } from './client';
import type { HermesConnectionConfig } from './connectionConfig';
import {
  assertPortableRuntimeContext, getSelectedPortableRuntime, portableRuntimeForPython,
  portableRuntimeRequired, type PortableRuntimeContext,
} from './portableRuntimeBinding';
import { spawnHermesPython as spawn } from './portableRuntimeProcess';
import { stopOwnedHermesProcess } from "./runtimeProcess";
import {
  hermesRuntimeUpdateMarkerPath,
  readHermesRuntimeUpdateMarker,
  usesUpdatedHermesPackage,
} from "./runtimeUpdateMarker";
import { HermesClientError } from './types';

export type Environment = Record<string, string | undefined>;

export type ManagedHermesLaunch = {
  command: string;
  args: string[];
  cwd?: string;
  pythonPathEntry?: string;
};

export type HermesChildProcess = {
  stopTree?: () => Promise<void>;
  pid?: number;
  stdout?: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  once: (event: "error" | "exit" | "spawn", listener: (...args: unknown[]) => void) => unknown;
  kill: () => boolean;
};

export type RuntimeManagerOptions = {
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

export const LOOPBACK_HOST = "127.0.0.1";
const CHILD_EXIT_TIMEOUT_MS = 3_000;

export function safeProfile(env: Environment): string {
  const profile = (env.OXLYC_HERMES_PROFILE || "oxlyc").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) {
    throw new HermesClientError("invalid-config", "OXLYC_HERMES_PROFILE must be a safe profile name");
  }
  return profile;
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

export function appendPythonPath(entry: string | undefined, current: string | undefined): string | undefined {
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

export function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

export async function stopChildAndWait(child: HermesChildProcess): Promise<void> {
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
