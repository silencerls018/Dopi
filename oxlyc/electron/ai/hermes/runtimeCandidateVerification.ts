import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ensureGatewayListenerKey, hermesProfileHome } from './hermesHome';
import type { PortableRuntimeContext } from './portableRuntimeBinding';
import { assertHermesDesktopImports, assertHermesGatewayConfiguration } from './runtimeDependencies';
import { LOOPBACK_HOST, type Environment, type RuntimeManagerOptions } from './runtimeLaunch';
import type { HermesRuntimeManager } from './runtimeManager';

interface CandidateVerification {
  sourceRoot: string;
  python: string;
  parentEnv: Environment;
  portableRuntime?: PortableRuntimeContext;
  signal?: AbortSignal;
  expectedVersion?: string;
}

/** Verify updates in a disposable home, using a new manager with no live project state. */
export async function verifyRuntimeCandidate(
  { sourceRoot, python, parentEnv, portableRuntime, signal, expectedVersion }: CandidateVerification,
  createManager: (options: RuntimeManagerOptions) => HermesRuntimeManager,
): Promise<void> {
  signal?.throwIfAborted();
  const home = mkdtempSync(path.join(tmpdir(), 'oxlyc-hermes-candidate-'));
  const inherited: NodeJS.ProcessEnv = portableRuntime
    ? Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(SystemRoot|WINDIR|ComSpec|PATHEXT|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(key)))
    : { ...process.env, ...parentEnv };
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
    HERMES_INSTALL_ROOT: undefined, HERMES_INSTALL_STATE_DIR: undefined,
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
  const candidate = createManager({ env, homeDir: home, portableRuntime, signal });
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
    await candidate.verifyUpdateCompatibility(expectedVersion);
    const role = await candidate.createClientForRole('candidate-role');
    const probe = await role.probe();
    if (!probe.compatibility.compatible) throw new Error('Hermes 候选版本的角色路由验收失败');
    await candidate.requestProfileDesktopRpc('oxlyc', 'profiles.list', {});
    // Exercise the native roster refresh and composer config reads before
    // replacing the running version; an import/health probe misses these.
    await verifyCandidateGroupRead(candidate, signal, 'groups.capabilities', { profile: 'oxlyc' });
    await verifyCandidateGroupRead(candidate, signal, 'groups.list', { profile: 'oxlyc', limit: 1, offset: 0 });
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
async function verifyCandidateGroupRead(
  candidate: HermesRuntimeManager,
  signal: AbortSignal | undefined,
  method: 'groups.capabilities' | 'groups.list',
  params: Record<string, unknown>,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    try {
      await candidate.requestProfileDesktopRpc('oxlyc', method, params);
      return;
    } catch (error) {
      signal?.throwIfAborted();
      // Hermes uses OWNER_LOST_CODE for a temporarily unavailable owner. Only replay candidate reads.
      if (attempt >= 3 || !(error instanceof Error && 'code' in error && error.code === 5124)) throw error;
      await delay(500, undefined, { signal });
    }
  }
}
