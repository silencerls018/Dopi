import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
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
    return { appRoot, runtimeRoot, manifest, target, sourceRoot: path.join(kit, 'hermes-agent'),
      venvRoot: path.join(kit, 'python'), markerPath: path.join(kit, 'python/.oxlyc-hermes-runtime-update.json'),
      python: path.join(kit, 'python/python.exe') }
  }
  return { appRoot, runtimeRoot, manifest, target, sourceRoot, venvRoot, markerPath,
    python: path.join(venvRoot, isWin ? 'Scripts/python.exe' : 'bin/python') }
}

export function runtimeIsReady(runtime, spawn = spawnSync) {
  const marker = readJson(runtime.markerPath)
  const ready = readJson(path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json'))
  if (!marker || marker.sha !== runtime.target.sha || marker.version !== runtime.target.version || ready?.sha !== marker.sha
    || ready.pythonVersion !== runtime.manifest.pythonVersion
    || !fs.existsSync(runtime.python) || !fs.existsSync(path.join(runtime.sourceRoot, 'pyproject.toml'))) return false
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
    '    import hermes_cli.main',
    '    from importlib import import_module, util',
    '    modern = util.find_spec("tools.mcp") and util.find_spec("tools.mcp.connection")',
    '    client = import_module("tools.mcp.connection" if modern else "tools.mcp_tool")',
    '    assert client._ensure_mcp_sdk() and (callable(client.streamable_http_client) if modern else client._MCP_HTTP_AVAILABLE)',
    '    import aiohttp, tui_gateway.methods_onboarding',
  ].join('\n')
  const result = spawn(runtime.python, ['-B', '-c', probe], {
    env: { ...process.env, PYTHONPATH: runtime.sourceRoot, HERMES_DISABLE_LAZY_INSTALLS: '1', PYTHONUTF8: '1' },
    // Match the managed runtime's cold import budget before deciding to reinstall.
    encoding: 'utf8', windowsHide: true, timeout: 90_000,
  })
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

export function prepareHermesRuntime(bundleRoot, { launcher, onProgress = console.error, spawn = spawnSync } = {}) {
  const runtime = selectedRuntime(bundleRoot)
  // Existing installs receive the same guarded repairs as clean installs, without
  // reinstalling dependencies or touching profile data. --check remains read-only.
  if (fs.existsSync(runtime.python) && fs.existsSync(path.join(runtime.sourceRoot, 'install-stamp.json'))) {
    run(runtime.python, ['-B', path.join(runtime.appRoot, 'scripts/hermes_runtime_compat.py'), runtime.sourceRoot])
  }
  if (runtimeIsReady(runtime, spawn)) return runtime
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
  const writer = path.join(runtime.sourceRoot, 'scripts/write_install_stamp.py')
  const stamp = readJson(path.join(runtime.sourceRoot, 'install-stamp.json'))
  if (stamp?.commit !== runtime.target.sha || stamp?.baseVersion !== runtime.target.version) {
    run(runtime.python, [writer, '--output', path.join(runtime.sourceRoot, 'install-stamp.json'),
      '--commit', runtime.target.sha, '--branch', `release/${runtime.target.version}`,
      '--base-version', runtime.target.version, '--distance', '0', '--source', 'oxlyc-release',
      '--distribution', 'desktop-app', '--update-mechanism', 'external'], {
      env: { ...process.env, PYTHONUTF8: '1', GIT_CEILING_DIRECTORIES: path.dirname(runtime.sourceRoot) },
    })
  }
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
