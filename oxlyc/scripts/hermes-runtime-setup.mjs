import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { findPythonLauncher, pythonLauncherArgs } from './bootstrapPython.mjs'
import { compareReleaseVersions as compareRuntimeVersions, readDeploymentRelease } from './hermes-deployment.mjs'
export { compareRuntimeVersions }

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

function validTarget(target) {
  return target && /^[a-f0-9]{40}$/.test(target.sha || '') && compareRuntimeVersions(target.version, '0.0.0') !== null
}

export function selectedRuntime(bundleRoot, { isWin = process.platform === 'win32' } = {}) {
  const appRoot = path.join(bundleRoot, 'oxlyc')
  const runtimeRoot = path.join(bundleRoot, '.runtime')
  const manifest = readJson(path.join(appRoot, 'hermes-runtime.json'))
  if (!validTarget(manifest) || manifest.pythonVersion !== '3.14'
    || !/^hermes-venv-[a-z0-9-]+$/.test(manifest.venvDirectory || '')) {
    throw new Error('hermes-runtime.json must pin a valid release and a dedicated Python 3.14 environment')
  }
  const deployment = readDeploymentRelease(bundleRoot)
  let target = deployment && compareRuntimeVersions(deployment.version, manifest.version) >= 0 ? deployment : manifest
  // A newly discovered release gets its own environment; a failed candidate
  // cannot alter the dependencies of the previous working installation.
  const verifiedVenv = target.sha === deployment?.sha && /^hermes-venv-[a-z0-9-]+$/.test(deployment?.venvDirectory || '')
    ? deployment.venvDirectory : null
  const venvName = verifiedVenv || (target.sha === manifest.sha ? manifest.venvDirectory : `${manifest.venvDirectory}-${target.sha.slice(0, 12)}`)
  const venvRoot = path.join(runtimeRoot, venvName)
  const markerPath = path.join(venvRoot, '.oxlyc-hermes-runtime-update.json')
  // Upgrade older installations to the project pin, without downgrading a newer user update.
  for (const marker of [readJson(markerPath), readJson(path.join(runtimeRoot, manifest.venvDirectory, '.oxlyc-hermes-runtime-update.json')),
    readJson(path.join(runtimeRoot, 'hermes-venv', '.oxlyc-hermes-runtime-update.json'))]) {
    if (validTarget(marker) && compareRuntimeVersions(marker.version, target.version) > 0) target = marker
  }
  const sourceRoot = path.join(runtimeRoot, 'hermes-agent-sources', target.sha)
  const kit = process.env.OXLYC_DEVKIT_ROOT
  if (kit && readJson(path.join(kit, 'manifest.json'))?.hermes?.sha === target.sha) {
    return { appRoot, runtimeRoot, manifest, target, devkit: true, sourceRoot: path.join(kit, 'hermes-agent'),
      venvRoot: path.join(kit, 'python'), markerPath: path.join(kit, 'python/.oxlyc-hermes-runtime-update.json'),
      python: path.join(kit, 'python/python.exe') }
  }
  return { appRoot, runtimeRoot, manifest, target, sourceRoot, venvRoot, markerPath, deployment,
    python: path.join(venvRoot, isWin ? 'Scripts/python.exe' : 'bin/python') }
}

function verifiedInstallation(runtime) {
  const marker = readJson(runtime.markerPath)
  const ready = readJson(path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json'))
  if (!marker || marker.sha !== runtime.target.sha || marker.version !== runtime.target.version || ready?.sha !== marker.sha
    || ready.pythonVersion !== runtime.manifest.pythonVersion
    || !fs.statSync(runtime.python, { throwIfNoEntry: false })?.isFile()
    || !fs.statSync(path.join(runtime.sourceRoot, 'pyproject.toml'), { throwIfNoEntry: false })?.isFile()) return null
  return marker
}

function assertManagedPaths(runtime) {
  const { runtimeRoot, sourceRoot, venvRoot, target } = runtime
  const cache = path.join(runtimeRoot, 'hermes-agent-sources')
  if (sourceRoot !== path.join(cache, target.sha) || path.dirname(venvRoot) !== runtimeRoot) {
    throw new Error('Hermes 运行环境不在受管目录内，已停止自动修复。')
  }
  // Windows junctions are links too. POSIX venv/bin/python itself is normally a symlink.
  for (const entry of [runtimeRoot, cache, sourceRoot, venvRoot, path.dirname(runtime.python),
    runtime.markerPath, path.join(venvRoot, '.oxlyc-hermes-runtime-ready.json'),
    path.join(runtimeRoot, 'hermes-deployment.json'), path.join(sourceRoot, 'pyproject.toml'),
    path.join(sourceRoot, 'scripts'), path.join(sourceRoot, 'scripts/write_install_stamp.py'),
    path.join(sourceRoot, 'install-stamp.json'), ...(process.platform === 'win32' ? [runtime.python] : [])]) {
    if (fs.lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Hermes 受管路径包含链接，已停止自动修复：${entry}`)
    }
  }
}

function hasReleaseStamp(runtime, file = path.join(runtime.sourceRoot, 'install-stamp.json')) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  const stamp = stat.isFile() && readJson(file)
  if (stamp?.commit !== runtime.target.sha || stamp?.baseVersion !== runtime.target.version
    || stamp?.updateMechanism !== 'external') {
    throw new Error('Hermes 版本标记与所选发行版不符，已保留原文件。')
  }
  return true
}

export function runtimeIsReady(runtime, spawn = spawnSync) {
  try {
    if (!runtime.devkit) {
      assertManagedPaths(runtime)
      if (!hasReleaseStamp(runtime)) return false
    }
    return probeInstallation(runtime, spawn)
  } catch { return false }
}

function probeInstallation(runtime, spawn) {
  if (!verifiedInstallation(runtime)) return false
  const compatibility = spawn(runtime.python, ['-B', path.join(runtime.appRoot, 'scripts/hermes_runtime_compat.py'), runtime.sourceRoot, '--check'], {
    encoding: 'utf8', windowsHide: true, timeout: 30_000,
  })
  if (compatibility.status !== 0) return false
  const probe = [
    'import os, sys, tempfile',
    'assert sys.version_info[:2] == (3, 14)',
    'with tempfile.TemporaryDirectory(prefix="oxlyc-hermes-ready-") as home:',
    '    os.environ["HERMES_HOME"] = home',
    '    os.environ.pop("HERMES_INSTALL_STATE_DIR", None)',
    '    if len(sys.argv) == 3:',
    '        os.environ.pop("HERMES_INSTALL_ROOT", None)',
    '        from hermes_cli.version_info import get_version_info',
    '        info = get_version_info()',
    '        if (info.base_version, info.commit) != tuple(sys.argv[1:]):',
    '            sys.exit(78)',
    '        del sys.argv[1:]',
    '    import hermes_cli.main',
    '    from importlib import import_module, util',
    '    modern = util.find_spec("tools.mcp") and util.find_spec("tools.mcp.connection")',
    '    client = import_module("tools.mcp.connection" if modern else "tools.mcp_tool")',
    '    assert client._ensure_mcp_sdk() and (callable(client.streamable_http_client) if modern else client._MCP_HTTP_AVAILABLE)',
    '    import aiohttp, tui_gateway.methods_onboarding',
  ].join('\n')
  const identity = !runtime.devkit && compareRuntimeVersions(runtime.target.version, '1.0.0') >= 0
    ? [runtime.target.version, runtime.target.sha] : []
  const result = spawn(runtime.python, ['-B', '-c', probe, ...identity], {
    cwd: runtime.sourceRoot,
    env: { ...process.env, PYTHONPATH: runtime.sourceRoot, HERMES_DISABLE_LAZY_INSTALLS: '1', PYTHONUTF8: '1' },
    // Match the managed runtime's cold import budget before deciding to reinstall.
    encoding: 'utf8', windowsHide: true, timeout: 90_000,
  })
  // A conflicting identity is a configuration error. Reinstalling Python packages cannot fix it.
  if (result.status === 78) throw new Error('实际加载的 Hermes 版本与发布记录不一致，已保留原运行环境。')
  return result.status === 0
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8', shell: false, windowsHide: true, timeout: 300_000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, PYTHONUTF8: '1', PIP_NO_INPUT: '1', PIP_DEFAULT_TIMEOUT: '30', PIP_RETRIES: '2' },
    ...options,
  })
  if (result.status !== 0) {
    throw new Error(`${command} failed (${result.status ?? result.error?.message}): ${(result.stderr || result.stdout || '').slice(-6000)}`)
  }
  return result
}

function writeReleaseStamp(runtime) {
  const { sourceRoot, target, python } = runtime
  assertManagedPaths(runtime)
  const writer = path.join(sourceRoot, 'scripts/write_install_stamp.py')
  if (!fs.lstatSync(writer, { throwIfNoEntry: false })?.isFile()
    || fs.lstatSync(path.join(sourceRoot, '.git'), { throwIfNoEntry: false })) {
    throw new Error('Hermes 源码目录不是可识别的官方发行归档，无法写入版本标记。')
  }
  const output = path.join(sourceRoot, 'install-stamp.json')
  const temporary = `${output}.${randomUUID()}.tmp`
  try {
    run(python, ['-B', writer, '--output', temporary,
      '--commit', target.sha, '--branch', `release/${target.version}`,
      '--base-version', target.version, '--distance', '0', '--source', 'oxlyc-release',
      '--distribution', 'desktop-app', '--update-mechanism', 'external'], {
      env: { ...process.env, PYTHONUTF8: '1', GIT_CEILING_DIRECTORIES: path.dirname(sourceRoot) },
      timeout: 30_000,
    })
    if (!hasReleaseStamp(runtime, temporary)) throw new Error('Hermes 未生成版本标记。')
    // Another launch may have finished while the official writer was running.
    if (!hasReleaseStamp(runtime)) fs.renameSync(temporary, output)
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}

// Only local, already verified installations can be repaired before bootstrap
// asks for a system Python or permission to download dependencies.
export function prepareInstalledHermesRuntime(runtime, spawn = spawnSync) {
  if (runtime.devkit) {
    if (runtimeIsReady(runtime, spawn)) return true
    throw new Error('离线开发包中的 Hermes 运行环境校验失败，请重新准备开发包。')
  }
  assertManagedPaths(runtime)
  const { target, manifest, deployment, venvRoot } = runtime
  if (!hasReleaseStamp(runtime)) {
    // A legacy marker can influence selection but cannot attest its own identity.
    const marker = verifiedInstallation(runtime)
    const fromUpdate = target === deployment && deployment.source === 'verified-in-app-update'
    if ((target !== deployment && target !== manifest) || (target.source && !fromUpdate)
      || (fromUpdate && (deployment.venvDirectory !== path.basename(venvRoot) || marker?.source !== 'editable-archive'))
      || (!fromUpdate && marker && marker.source !== 'official-release')) {
      throw new Error('Hermes 发行记录与已验证的运行环境不一致，已停止自动修复。')
    }
    if (!marker) return false
    writeReleaseStamp(runtime)
  }
  if (fs.existsSync(runtime.python)) {
    run(runtime.python, ['-B', path.join(runtime.appRoot, 'scripts/hermes_runtime_compat.py'), runtime.sourceRoot])
  }
  return probeInstallation(runtime, spawn)
}

export function prepareHermesRuntime(bundleRoot, { launcher, onProgress = console.error, spawn = spawnSync } = {}) {
  const runtime = selectedRuntime(bundleRoot)
  if (prepareInstalledHermesRuntime(runtime, spawn)) return runtime
  fs.mkdirSync(runtime.runtimeRoot, { recursive: true })
  if (!launcher) {
    launcher = findPythonLauncher({ isWin: process.platform === 'win32', commandExists: command => spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [command], { windowsHide: true }).status === 0 })
    if (!launcher) throw new Error('Python 3.14 is required. Run pnpm start to install it automatically, or uv python install 3.14.')
  }
  onProgress(`Preparing Hermes ${runtime.target.version} with Python 3.14; previous environments are retained.`)
  fs.rmSync(path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json'), { force: true })
  if (!fs.existsSync(path.join(runtime.sourceRoot, 'pyproject.toml'))) {
    run(launcher.command, pythonLauncherArgs(launcher, [path.join(runtime.appRoot, 'scripts/fetch-hermes-source.py'), runtime.target.sha, runtime.sourceRoot]))
  }
  // Never remove or recreate the previous Python 3.12 environment.
  if (!fs.existsSync(runtime.python)) {
    run(launcher.command, pythonLauncherArgs(launcher, ['-m', 'venv', runtime.venvRoot]))
  }
  run(runtime.python, ['-c', 'import sys; assert sys.version_info[:2] == (3,14), "Hermes environment requires Python 3.14"'])
  if (!hasReleaseStamp(runtime)) writeReleaseStamp(runtime)
  onProgress('Installing the official Hermes package and local API dependencies…')
  run(runtime.python, ['-B', path.join(runtime.appRoot, 'scripts/install-hermes-runtime.py'), runtime.sourceRoot, runtime.venvRoot], { timeout: 1_800_000 })
  onProgress('Checking real gateway and management APIs in a temporary Hermes home…')
  run(runtime.python, [path.join(runtime.appRoot, 'scripts/verify-hermes-runtime.py'), runtime.sourceRoot], { timeout: 300_000 })
  // Publish readiness only after validation. A failed candidate never becomes the selected launch.
  fs.writeFileSync(runtime.markerPath, JSON.stringify({ sha: runtime.target.sha, version: runtime.target.version, source: 'official-release' }), 'utf8')
  fs.writeFileSync(path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json'), JSON.stringify({
    sha: runtime.target.sha, pythonVersion: runtime.manifest.pythonVersion, verifiedAt: new Date().toISOString(),
  }), 'utf8')
  return runtime
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const bundleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  try {
    const runtime = process.argv.includes('--prepare') ? prepareHermesRuntime(bundleRoot) : selectedRuntime(bundleRoot)
    const ready = runtimeIsReady(runtime)
    console.log(JSON.stringify({ ready, python: runtime.python, sourceRoot: runtime.sourceRoot, version: runtime.target.version, sha: runtime.target.sha }))
    process.exitCode = ready ? 0 : 1
  } catch (error) {
    console.error(`[oxlyc] ${error.message}`)
    process.exitCode = 1
  }
}
