import { spawn } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertVerifiedRelease, type RuntimePaths } from './portable/manifest';
import { assertSafeAncestors, verifyRuntimeInventory } from './portable/archive';
import { runtimeCleanupError } from './portable/diagnostics';
import type { InstalledRuntime } from './portable/store';
import { assertOfficialHermesRelease, downloadOfficialHermesSource, type OfficialHermesRelease } from './officialRelease';
import { stopOwnedHermesProcess } from './runtimeProcess';

export type OfficialBuildProgress = { phase: 'downloading' | 'building'; percent: number; message: string };
export type OfficialBuildOptions = { base: InstalledRuntime; candidateRoot: string; release: OfficialHermesRelease;
  signal?: AbortSignal; onProgress?: (event: OfficialBuildProgress) => void; resourcesDirectory?: string; temporaryDirectory?: string };

function within(root: string, relative: string): string {
  const result = path.resolve(root, relative), child = path.relative(root, result);
  if (!child || child.startsWith('..') || path.isAbsolute(child)) throw Error('INVALID_OFFICIAL_BUILD_PATH');
  return result;
}

function uniqueTool(files: Record<string, unknown>, pattern: RegExp): string {
  const matches = Object.keys(files).filter(name => pattern.test(name));
  if (matches.length !== 1) throw Error('SIGNED_BUILD_TOOLCHAIN_UNAVAILABLE');
  return matches[0];
}

export function officialBuildToolPaths(base: InstalledRuntime): { node: string; npm: string; uv: string; python: string } {
  assertVerifiedRelease(base.release);
  return {
    node: uniqueTool(base.release.files, /^tools\/[^/]+\/node\.exe$/),
    npm: uniqueTool(base.release.files, /^tools\/npm-[^/]+\/node_modules\/npm\/bin\/npm-cli\.js$/),
    uv: uniqueTool(base.release.files, /^tools\/uv-[^/]+\/uv\.exe$/),
    python: base.release.runtime.python,
  };
}

export function officialBuildEnvironment(root: string, toolDirectories: string[]): NodeJS.ProcessEnv {
  const scratch = within(root, '.official-build');
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE',
    'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
    'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE']) if (process.env[key]) env[key] = process.env[key];
  const user = path.join(scratch, 'user'), temporary = path.join(scratch, 'tmp');
  Object.assign(env, { HOME: user, USERPROFILE: user, APPDATA: path.join(user, 'roaming'), LOCALAPPDATA: path.join(user, 'local'),
    TEMP: temporary, TMP: temporary, TMPDIR: temporary, HERMES_HOME: path.join(user, 'hermes'),
    PATH: [...toolDirectories, path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')].join(path.delimiter),
    PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', PIP_NO_INPUT: '1',
    UV_NO_CONFIG: '1', UV_PYTHON_DOWNLOADS: 'never', UV_LINK_MODE: 'copy', UV_CACHE_DIR: path.join(scratch, 'uv-cache'),
    NPM_CONFIG_CACHE: path.join(scratch, 'npm-cache'), NPM_CONFIG_USERCONFIG: path.join(scratch, 'empty.npmrc'),
    NPM_CONFIG_GLOBALCONFIG: path.join(scratch, 'empty-global.npmrc'), NPM_CONFIG_IGNORE_SCRIPTS: 'true',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(scratch, 'empty.gitconfig'),
    CI: '1', NO_COLOR: '1', HERMES_DISABLE_LAZY_INSTALLS: '1' });
  return env;
}

function safeLog(value: string): string {
  return value.replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[redacted]@')
    .replace(/\bBearer\s+[^\s]+/gi, 'Bearer [redacted]')
    .replace(/\b([A-Z_]*(?:API_KEY|TOKEN|PASSWORD))\s*[=:]\s*[^\s]+/g, '$1=[redacted]');
}

/** Cancellation owns the entire process tree and settles only after it stops. */
export async function runOfficialBuildStep(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal, timeoutMs = 30 * 60_000): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let failure: unknown, output = '', settled = false, stopping = false, closed = false, stopped = false;
    let closeCode: number | null = null;
    const finish = (error?: unknown) => {
      if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel);
      if (error) reject(error); else resolve();
    };
    const complete = () => {
      // A launcher can close before taskkill has finished its descendants.
      // Keep the candidate until both close and tree termination have settled.
      if (closed && (!stopping || stopped)) finish(failure || (closeCode === 0 ? undefined : Error(`OFFICIAL_BUILD_FAILED (${closeCode}): ${safeLog(output)}`)));
    };
    const stop = (error: unknown) => {
      failure ??= error; if (stopping || settled) return; stopping = true;
      void stopOwnedHermesProcess(child).then(() => { stopped = true; complete(); },
        problem => finish(Object.assign(new AggregateError([error, problem], 'OFFICIAL_BUILD_PROCESS_CLEANUP_FAILED'), { preserveCandidate: true })));
    };
    const cancel = () => stop(signal?.reason || Error('RUNTIME_OPERATION_CANCELLED'));
    const timer = setTimeout(() => stop(Error('OFFICIAL_BUILD_TIMEOUT')), timeoutMs); timer.unref();
    const capture = (chunk: Buffer) => { output = (output + chunk.toString('utf8')).slice(-24_000); };
    child.stdout.on('data', capture); child.stderr.on('data', capture);
    // Windows can report ENOTCONN on both pipes when CreateProcess rejects cwd.
    // Treat those as the same owned-step failure, never an uncaught app error.
    const pipeFailed = (error: Error) => { failure ??= error; if (child.pid) stop(error); else finish(error); };
    child.stdout.on('error', pipeFailed); child.stderr.on('error', pipeFailed);
    child.once('error', error => { failure ??= error; if (!child.pid) finish(error); });
    child.once('close', code => { closed = true; closeCode = code; complete(); });
    signal?.addEventListener('abort', cancel, { once: true }); if (signal?.aborted) cancel();
  });
}
const execute = runOfficialBuildStep;

async function removeOwned(root: string, relative: string): Promise<void> {
  const target = within(root, relative);
  await assertSafeAncestors(target, false);
  await fs.rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}

async function removeBuildModules(root: string, directory: string, signal?: AbortSignal): Promise<void> {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    signal?.throwIfAborted(); const file = path.join(directory, entry.name);
    if (entry.name === 'node_modules') { await removeOwned(root, path.relative(root, file)); continue; }
    if (entry.isDirectory() && !entry.isSymbolicLink()) await removeBuildModules(root, file, signal);
  }
}

/** pnpm canonicalizes junctions before spawning lifecycle scripts. Use a real,
 * transaction-owned checkout outside the deeply nested installed payload. */
export async function createOfficialDesktopWorkspace(source: string, signal?: AbortSignal, temporaryRoot = tmpdir()) {
  signal?.throwIfAborted();
  await assertSafeAncestors(source);
  await assertSafeAncestors(temporaryRoot);
  const root = await fs.mkdtemp(path.join(temporaryRoot, 'dh-'));
  const identity = await fs.lstat(root);
  const dispose = async () => {
    const current = await fs.lstat(root).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!current) return;
    await assertSafeAncestors(root);
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== identity.dev || current.ino !== identity.ino)
      throw Object.assign(Error('OFFICIAL_BUILD_WORKSPACE_CHANGED'), { preserveCandidate: true });
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const repo = path.join(root, 'src'), desktop = path.join(root, 'desktop');
    // Leave room for pnpm's default virtual-store and lifecycle package paths.
    // Fail before starting a package script; never move a V7 build back to C:.
    if ((await fs.realpath(root)).length + 4 > 120) throw Error('OFFICIAL_BUILD_TEMP_PATH_TOO_LONG: choose a shorter installation directory');
    await fs.cp(source, repo, { recursive: true, dereference: false, errorOnExist: true, force: false });
    signal?.throwIfAborted();
    await fs.mkdir(path.join(root, '.official-build'));
    return { root, repo, desktop, dispose };
  } catch (error) {
    try { await dispose(); }
    catch (cleanup) { throw Object.assign(new AggregateError([error, cleanup], 'OFFICIAL_BUILD_WORKSPACE_CLEANUP_FAILED'), { preserveCandidate: true }); }
    throw error;
  }
}

/** The only executable baseline is a fully verified signed payload. A copied
 * candidate has its own tools, dependency tree and matching UI; original bytes
 * and all user profiles remain untouched throughout the build. */
export async function buildOfficialRuntime(options: OfficialBuildOptions): Promise<{ runtime: RuntimePaths; sourceArchiveSha256: string }> {
  const { base, release, signal, onProgress } = options;
  assertVerifiedRelease(base.release); assertOfficialHermesRelease(release); signal?.throwIfAborted();
  const root = path.resolve(options.candidateRoot), original = path.resolve(base.root);
  const contains = (parent: string, candidate: string) => {
    const relative = path.relative(parent, candidate);
    return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  };
  if (!path.isAbsolute(options.candidateRoot) || contains(original, root) || contains(root, original)) throw Error('INVALID_OFFICIAL_BUILD_PATH');
  await assertSafeAncestors(root, false);
  const resources = options.resourcesDirectory || (process.resourcesPath && existsSync(path.join(process.resourcesPath, 'hermes-official-build'))
    ? path.join(process.resourcesPath, 'hermes-official-build') : path.resolve(__dirname, '../../..'));
  const pythonHelper = path.join(resources, 'scripts/official-hermes-runtime.py');
  const desktopHelper = path.join(resources, 'scripts/official-hermes-build.mjs');
  const toolchainHelper = path.join(resources, 'scripts/hermes-desktop-toolchain.mjs');
  if (![pythonHelper, desktopHelper, toolchainHelper].every(existsSync)) throw Error('OFFICIAL_BUILD_RESOURCES_UNAVAILABLE');
  const tools = officialBuildToolPaths(base), runtime = { ...base.release.runtime };
  let owned = false;
  let workspace: Awaited<ReturnType<typeof createOfficialDesktopWorkspace>> | undefined;
  const progress = (percent: number, message: string, phase: OfficialBuildProgress['phase'] = 'building') => onProgress?.({ phase, percent, message });
  try {
    progress(2, '正在验证运行环境并准备更新…');
    await verifyRuntimeInventory(original, base.release, signal);
    await fs.mkdir(root); owned = true;
    for (const name of await fs.readdir(original)) {
      signal?.throwIfAborted();
      await fs.cp(path.join(original, name), path.join(root, name), { recursive: true, dereference: false, errorOnExist: true, force: false });
    }
    signal?.throwIfAborted(); await verifyRuntimeInventory(root, base.release, signal);
    const scratch = within(root, '.official-build'); await fs.mkdir(scratch);
    const binaries = Object.fromEntries(Object.entries(tools).map(([name, relative]) => [name, within(root, relative)])) as typeof tools;
    const env = officialBuildEnvironment(root, [path.dirname(binaries.node), path.dirname(binaries.python), path.dirname(binaries.uv)]);
    for (const variable of ['HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'HERMES_HOME']) await fs.mkdir(env[variable]!, { recursive: true });
    const archive = path.join(scratch, 'official-source.zip');
    progress(10, `正在下载 Hermes 官方 ${release.version} 源码…`, 'downloading');
    let lastDownloadProgress = 0;
    const sourceArchiveSha256 = await downloadOfficialHermesSource(release, archive, signal,
      bytes => { if (Date.now() - lastDownloadProgress >= 500) {
        lastDownloadProgress = Date.now(); progress(10, `正在下载 Hermes 官方源码：${(bytes / 1024 ** 2).toFixed(1)} MB`, 'downloading');
      } });
    const extracted = path.join(scratch, 'source');
    await execute(binaries.python, ['-I', '-B', '-X', 'utf8', pythonHelper, 'extract', archive, extracted, release.sha], root, env, signal, 5 * 60_000);
    await removeOwned(root, runtime.repo); await fs.rename(extracted, within(root, runtime.repo));
    const repo = within(root, runtime.repo);
    for (const file of ['pyproject.toml', 'uv.lock', 'package.json', 'apps/desktop/package.json', 'scripts/write_install_stamp.py'])
      if (!existsSync(path.join(repo, file))) throw Error(`OFFICIAL_SOURCE_INCOMPLETE: ${file}`);
    const request = path.join(scratch, 'desktop-request.json');
    const desktopRequest = { root, repo: runtime.repo, desktop: runtime.desktop, npm: binaries.npm, version: release.version, sha: release.sha };
    await fs.writeFile(request, JSON.stringify(desktopRequest));
    // Probe the actual signed-base Node and npm against both official manifests.
    // New releases pin pnpm through PM; no app/global Node or npm fallback.
    await execute(binaries.node, [toolchainHelper, 'plan', request], repo, env, signal, 60_000);
    const toolchain: { manager: 'npm' | 'pnpm'; version?: string } = JSON.parse(await fs.readFile(path.join(scratch, 'desktop-toolchain.json'), 'utf8'));
    progress(22, '正在准备官方运行环境，当前 Agent 保持运行…');
    await execute(binaries.python, ['-I', '-B', '-X', 'utf8', path.join(repo, 'scripts/write_install_stamp.py'),
      '--output', path.join(repo, 'install-stamp.json'), '--commit', release.sha, '--branch', `release/${release.version}`,
      '--base-version', release.version, '--distance', '0', '--source', 'dopi-official-build', '--distribution', 'desktop-app', '--update-mechanism', 'external'], repo, env, signal, 60_000);
    const venv = path.dirname(path.dirname(within(root, runtime.sitePackages)));
    const dependencyEnv = { ...env, UV_PROJECT_ENVIRONMENT: venv };
    // Recreate only the copied environment, so no editable pointer/launcher can
    // resolve back to the publisher's build machine or the current stable slot.
    await removeOwned(root, path.relative(root, venv));
    await execute(binaries.uv, ['venv', '--python', binaries.python, '--relocatable', venv], repo, dependencyEnv, signal, 120_000);
    await execute(binaries.uv, ['sync', '--frozen', '--no-default-groups', '--extra', 'mcp', '--extra', 'messaging',
      '--python', binaries.python, '--project', repo], repo, dependencyEnv, signal);
    await execute(binaries.python, ['-I', '-B', '-X', 'utf8', pythonHelper, 'record-venv', repo, venv,
      within(root, runtime.sitePackages), within(root, 'tools'), binaries.uv, binaries.python], root, env, signal, 5 * 60_000);
    progress(58, '正在准备与官方版本匹配的 Agent 界面…');
    // Keep the backend and its editable venv at their final candidate paths.
    // Only this disposable Node checkout receives dependencies and UI overlays.
    if (process.platform === 'win32') workspace = await createOfficialDesktopWorkspace(repo, signal, options.temporaryDirectory);
    const desktopRepo = workspace?.repo || repo;
    const desktopRoot = workspace?.root || root;
    const desktopOutput = workspace?.desktop || within(root, runtime.desktop);
    const buildRequest = workspace ? { ...desktopRequest, root: desktopRoot, repo: 'src', desktop: 'desktop' } : desktopRequest;
    await fs.writeFile(request, JSON.stringify(buildRequest));
    let desktopNode = binaries.node, desktopEnv = env;
    if (toolchain.manager === 'pnpm') {
      const prepared = path.join(scratch, 'pnpm-toolchain.json');
      const toolStore = within(root, 'tools');
      await execute(binaries.python, ['-I', '-B', '-X', 'utf8', pythonHelper, 'prepare-distribution-pnpm', repo,
        within(root, runtime.sitePackages), toolStore, prepared], root, env, signal, 20 * 60_000);
      const pnpm: { pnpm: string; node: string; version: string; nodeVersion: string } = JSON.parse(await fs.readFile(prepared, 'utf8'));
      for (const binary of [pnpm.pnpm, pnpm.node]) {
        if (!path.isAbsolute(binary) || within(toolStore, path.relative(toolStore, binary)) !== path.resolve(binary) || !existsSync(binary)) throw Error('OFFICIAL_PNPM_TOOL_PATH_INVALID');
      }
      if (pnpm.version !== toolchain.version) throw Error('OFFICIAL_PNPM_VERSION_MISMATCH');
      desktopNode = pnpm.node;
      desktopEnv = { ...env, PATH: [path.dirname(pnpm.pnpm), path.dirname(pnpm.node), env.PATH].join(path.delimiter),
        NPM_CONFIG_STORE_DIR: path.join(scratch, 'pnpm-store') };
      // Let upstream's exact-pin preinstall and reviewed allowBuilds policy run.
      delete desktopEnv.NPM_CONFIG_IGNORE_SCRIPTS;
      await fs.writeFile(request, JSON.stringify({ ...buildRequest, pnpmVersion: pnpm.version }));
      await execute(desktopNode, [toolchainHelper, 'install', request], desktopRepo, desktopEnv, signal, 20 * 60_000);
    } else if (toolchain.manager === 'npm') {
      await execute(binaries.node, [binaries.npm, 'ci', '--workspace', 'apps/desktop', '--ignore-scripts', '--no-audit', '--no-fund'], desktopRepo, env, signal, 20 * 60_000);
    } else throw Error('OFFICIAL_PACKAGE_MANAGER_UNSUPPORTED');
    const hasWebapp = Number(release.version.split('.')[0]) >= 1;
    if (hasWebapp) {
      await execute(desktopNode, [toolchainHelper, 'webapp', desktopRepo], desktopRepo, desktopEnv, signal, 15 * 60_000);
    }
    await execute(desktopNode, [desktopHelper, request], desktopRoot, desktopEnv, signal, 60_000);
    if (!workspace) await removeOwned(root, runtime.desktop);
    await execute(desktopNode, [toolchainHelper, 'vite', request], path.join(desktopRepo, 'apps/desktop'), desktopEnv, signal, 15 * 60_000);
    if (hasWebapp) {
      await fs.rename(path.join(desktopRepo, 'apps/desktop/dist-webapp'), path.join(desktopOutput, 'webapp'));
    }
    if (workspace) {
      await removeOwned(root, runtime.desktop);
      await fs.cp(desktopOutput, within(root, runtime.desktop), { recursive: true, dereference: false, errorOnExist: true, force: false });
    }
    await fs.copyFile(path.join(desktopRoot, '.official-build/desktop-stamp.json'), path.join(root, runtime.desktop, 'oxlyc-build.json'));
    await fs.copyFile(path.join(repo, 'LICENSE'), path.join(root, runtime.desktop, 'LICENSE-Hermes.txt'));
    if (workspace) { await workspace.dispose(); workspace = undefined; }
    const manifestFile = path.join(root, 'manifest.json'), manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
    manifest.ref = release.sha; await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    // Admit through the candidate's own bootstrap, not the build interpreter's
    // search path. Missing future core tools or stale venv state fail closed.
    await execute(binaries.python, ['-I', '-B', '-X', 'utf8', within(root, runtime.bootstrap),
      pythonHelper, 'check-runtime', repo, within(root, 'tools')], root, env, signal, 120_000);
    progress(88, '正在完成安装并准备检查…');
    await removeBuildModules(root, repo, signal);
    await removeOwned(root, '.official-build'); signal?.throwIfAborted();
    progress(90, '官方版本已准备好，正在检查兼容性…');
    return { runtime, sourceArchiveSha256 };
  } catch (error) {
    // Never remove a checkout while an unconfirmed child tree can still use it.
    if (workspace && !(error as { preserveCandidate?: boolean })?.preserveCandidate) {
      try { await workspace.dispose(); workspace = undefined; }
      catch (cleanup) { throw Object.assign(runtimeCleanupError('OFFICIAL_BUILD_WORKSPACE_CLEANUP_FAILED', error, cleanup), { preserveCandidate: true }); }
    }
    if (owned && !(error as { preserveCandidate?: boolean })?.preserveCandidate) {
      try { await assertSafeAncestors(root, false); await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
      catch (cleanup) { throw runtimeCleanupError('OFFICIAL_BUILD_CLEANUP_FAILED', error, cleanup); }
    }
    throw error;
  }
}
