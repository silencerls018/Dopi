import crypto from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { prepareHermesMcpProfiles } from '../../capabilityCore/hermesMcpRegistration';
import type { HermesConnectionConfig } from './connectionConfig';
import { ensureGatewayListenerKey, ensureMainProfile, hermesRoot } from './hermesHome';
import { enableDefaultWebapp, officialWebappBundle } from './officialWebapp';
import {
  allocateLoopbackPort, appendPythonPath, defaultLaunchChild, LOOPBACK_HOST,
  resolveManagedHermesWorkerExecutable, safeHermesStartupDiagnostic, safeProfile, wait,
  type Environment, type HermesChildProcess, type ManagedHermesLaunch, type RuntimeManagerOptions,
} from './runtimeLaunch';
import { prepareHermesNetworkEnvironment } from './runtimeNetwork';
import { resolveRoleApiKey } from './runtimeProfiles';
import { usesUpdatedHermesPackage } from './runtimeUpdateMarker';
import { HermesStartupDiagnostics } from './startupDiagnostics';
import { HermesClientError } from './types';

// Multiplexed gateways can discover MCP tools serially before exposing /health.
// Windows cold-start logs show 7-10s per canvas profile, in addition to interpreter startup.
export function gatewayStartupTimeoutMs(configuredProfiles: number): number {
  return Math.min(15 * 60_000, Math.max(120_000, 30_000 + configuredProfiles * 15_000));
}

interface GatewayHost {
  assertStartupAllowed(): void;
  onLaunch(child: HermesChildProcess, config: HermesConnectionConfig): void;
  /** Release only the current child. A later launch must survive a delayed exit. */
  detach(child: HermesChildProcess): boolean;
  stopTrackedChild(child: HermesChildProcess): Promise<void>;
  probe(config: HermesConnectionConfig, signal: AbortSignal): Promise<unknown>;
}

export async function launchManagedGateway(
  launch: ManagedHermesLaunch,
  options: RuntimeManagerOptions,
  env: Environment,
  host: GatewayHost,
): Promise<void> {
  // 主 Profile 必须在拉起网关前自举（目录骨架/config/.env/SOUL），
  // 否则 Hermes 网关对不存在的 Profile 直接退出（exit code 1）：
  //   Hermes sidecar exited before becoming ready (code 1): Profile 'x' does not exist
  try {
    ensureMainProfile(options.homeDir || homedir(), safeProfile(env), env);
  } catch {
    // 自举失败不抛：让网关自己报告（如权限问题），日志里会有更精确诊断。
  }

  const port = await (options.allocatePort || allocateLoopbackPort)();
  const profile = safeProfile(env);
  // New multiplex runners load the primary adapter from the root's secrets,
  // while /p/<profile> continues to authenticate with that profile's own key.
  // Keep both scoped credentials available across upgrades and rollbacks.
  ensureGatewayListenerKey(hermesRoot(options.homeDir || homedir(), env));
  const webapp = options.webapp && officialWebappBundle(launch, env, options.cwd || process.cwd());
  if (webapp) enableDefaultWebapp(hermesRoot(options.homeDir || homedir(), env), await allocateLoopbackPort());
  // Project synchronization may run after the UI opens: migrate the existing
  // profiles before the gateway takes its startup tool snapshot. Fail closed.
  const configuredProfiles = prepareHermesMcpProfiles(hermesRoot(options.homeDir || homedir(), env));
  // 主 Profile 也走 resolveRoleApiKey：与角色 Profile（createClientForRole）一致，
  // 优先读取 profile .env 的静态 API_SERVER_KEY，网关侧对 named profile 按 profile
  // 作用域读同一份 .env 鉴权；只有读不到（无 .env / key 过短）才 fallback 到随机 key，
  // 避免两边 key 不一致导致 probe() 收 401 而 25s 超时 SIGKILL（flapping）。
  const fallbackKey = crypto.randomBytes(32).toString("base64url");
  const apiKey = resolveRoleApiKey(options, env, profile, fallbackKey);
  const config = { baseUrl: `http://${LOOPBACK_HOST}:${port}/p/${profile}`, apiKey };
  const childEnv: NodeJS.ProcessEnv = {
    ...(options.portableRuntime ? {} : process.env),
    ...env,
    ...(launch.pythonPathEntry && usesUpdatedHermesPackage(launch.command)
      ? { HERMES_INSTALL_ROOT: undefined, HERMES_INSTALL_STATE_DIR: undefined } : {}),
    HERMES_HOME: hermesRoot(options.homeDir || homedir(), env),
    ...(webapp ? { HERMES_WEBAPP_DIST: webapp.dist } : {}),
    HERMES_PROFILE: undefined,
    // Official lock namespace override: independent project homes must never
    // discover or replace another project's (or the user's own) host gateway.
    HERMES_GATEWAY_LOCK_DIR: path.join(hermesRoot(options.homeDir || homedir(), env), 'cache', 'gateway-locks'),
    API_SERVER_ENABLED: "true",
    API_SERVER_HOST: LOOPBACK_HOST,
    API_SERVER_PORT: String(port),
    API_SERVER_KEY: apiKey,
    // 多 Profile multiplex：一个 gateway 同时服务 /p/<roleId>/ 路由，
    // 每个角色 Profile 用自己的 HERMES_HOME（SOUL/skills/memory/模型配置隔离）。
    GATEWAY_MULTIPLEX_PROFILES: "1",
    HERMES_BIN: resolveManagedHermesWorkerExecutable(launch, options.platform, options.exists),
    NO_COLOR: "1",
    PYTHONUNBUFFERED: "1",
    PYTHONUTF8: "1",
    OXLYC_HERMES_SOURCE_DIR: launch.pythonPathEntry || env.OXLYC_HERMES_SOURCE_DIR,
    PYTHONPATH: appendPythonPath(launch.pythonPathEntry, env.PYTHONPATH),
  };
  const networkEnv = launch.args[0] === '-m'
    ? await prepareHermesNetworkEnvironment(launch.command, childEnv, options.signal) : childEnv;
  host.assertStartupAllowed();
  const child = (options.launchChild || defaultLaunchChild)(launch, networkEnv);
  host.onLaunch(child, config);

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
    host.detach(child);
    startupFailure ||= new Error(
      `Hermes sidecar exited before becoming ready (${signal ? `signal ${String(signal)}` : `code ${String(code)}`})${
        startupDiagnostic ? `: ${startupDiagnostic}` : ""
      }`,
    );
  });

  const startupTimeoutMs = options.startupTimeoutMs || gatewayStartupTimeoutMs(configuredProfiles);
  const deadline = Date.now() + startupTimeoutMs;
  const startupAbort = new AbortController();
  const startupTimer = setTimeout(() => startupAbort.abort(), startupTimeoutMs);
  try {
    while (Date.now() < deadline) {
      host.assertStartupAllowed();
      if (startupFailure) throw startupFailure;
      try {
        await host.probe(config, startupAbort.signal);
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
    if (host.detach(child)) {
      try {
        await host.stopTrackedChild(child);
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
