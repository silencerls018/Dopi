#!/usr/bin/env node
/**
 * oxlyc 一键启动引导（跨平台：Windows / macOS / Linux）
 *
 * 目标：新电脑首次使用只需运行
 *     pnpm start        （或 node scripts/bootstrap.mjs）
 * 即可自动检测并补齐 Node 依赖、构建产物、Python 与 Hermes 环境，
 * 全部就绪后自动启动应用 —— 无需用户手动安装任何依赖。
 *
 * 全程幂等：已就绪的步骤自动跳过，重复运行不会重复安装。
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { ensurePnpmRunner, runPnpm } from './pnpmRunner.mjs'
import { findPythonLauncher } from './bootstrapPython.mjs'
import { prepareHermesRuntime, prepareInstalledHermesRuntime, selectedRuntime } from './hermes-runtime-setup.mjs'
import { deploymentReleasePath, ensureDeploymentRelease } from './hermes-deployment.mjs'
import { dependencyFingerprint, installedDevkitDependenciesMatch, preserveDevkitModulesBeforeInstall, resolveElectronExecutable } from './development-dependencies.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// 交接包根 = 仓库根 = 本脚本的上一级（oxlyc/scripts -> oxlyc -> 根）
const bundleRoot = path.resolve(__dirname, '..', '..')
const appRoot = path.resolve(__dirname, '..')
const runtimeRoot = path.join(bundleRoot, '.runtime')
const hermesHome = path.join(runtimeRoot, 'hermes-home')
const isWin = process.platform === 'win32'
const dependencyDir = process.env.OXLYC_DEPENDENCY_DIR || path.join(bundleRoot, 'dependencies')
let downloadsAllowed = false
async function allowDownloads(reason) {
  if (process.env.OXLYC_DEVKIT_ROOT) return // Local kit first; branch-specific additions are installed automatically.
  if (downloadsAllowed) return
  console.log(`\n[Dopi] ${reason}。安装会优先使用本地包/缓存；缺失部分需要联网。`)
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await prompt.question('允许联网补齐依赖吗？[y/N] ')
    if (!/^(y|yes)$/i.test(answer.trim())) throw Error('已停止。请补齐 dependencies 中的本地依赖后重试。')
    downloadsAllowed = true
  } finally { prompt.close() }
}

function log(step, msg = '') {
  console.log(`\n==> ${step}${msg ? '  ' + msg : ''}`)
}
function info(msg) {
  console.log(`    ${msg}`)
}

function run(cmd, args, opts = {}) {
  // Windows' command shell reparses `python -c` source and splits its spaces.
  // Invoke executables directly so every array item remains exactly one argument.
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: false, ...opts })
  if (r.status !== 0 && !opts.allowFailure) {
    throw new Error(`命令失败: ${cmd} ${args.join(' ')} (exit ${r.status})`)
  }
  return r
}

function has(cmd) {
  return spawnSync(isWin ? 'where' : 'which', [cmd], { stdio: 'ignore' }).status === 0
}

function contentFingerprint(entries) {
  const hash = createHash('sha256')
  const visit = (entry) => {
    if (!fs.existsSync(entry)) return
    const stats = fs.statSync(entry)
    if (stats.isDirectory()) {
      for (const name of fs.readdirSync(entry).sort()) visit(path.join(entry, name))
      return
    }
    if (!stats.isFile()) return
    hash.update(path.relative(appRoot, entry).replaceAll('\\', '/'))
    hash.update('\0')
    hash.update(fs.readFileSync(entry))
    hash.update('\0')
  }
  for (const entry of entries) visit(entry)
  return hash.digest('hex')
}

function markerMatches(markerPath, fingerprint) {
  try {
    return fs.readFileSync(markerPath, 'utf8').trim() === fingerprint
  } catch {
    return false
  }
}

function saveMarker(markerPath, fingerprint) {
  fs.writeFileSync(markerPath, `${fingerprint}\n`, 'utf8')
}

function ensureUv() {
  if (has('uv')) return true
  if (isWin && process.env.UV_PYTHON_INSTALL_DIR && process.env.OXLYC_DEPENDENCY_DIR) return false
  // 尝试自动安装 uv（依赖各自平台的包管理器）
  try {
    if (isWin && has('winget')) {
      spawnSync(
        'winget',
        [
          'install',
          '--id',
          'astral-sh.uv',
          '-e',
          '--accept-source-agreements',
          '--accept-package-agreements',
          '--silent',
        ],
        { stdio: 'inherit' },
      )
      if (process.env.LOCALAPPDATA) process.env.PATH = `${path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')}${path.delimiter}${process.env.PATH || ''}`
    } else if (has('brew')) {
      spawnSync('brew', ['install', 'uv'], { stdio: 'inherit' })
    } else if (has('curl')) {
      spawnSync('curl', ['-LsSf', 'https://astral.sh/uv/install.sh'], { stdio: 'inherit' })
    }
  } catch {
    /* ignore */
  }
  return has('uv')
}

function findPython() {
  return findPythonLauncher({ isWin, commandExists: has })
}

async function prepareRuntime() {
  await ensureDeploymentRelease(bundleRoot, { refresh: process.argv.includes('--refresh-hermes'), onProgress: info })
  const installed = selectedRuntime(bundleRoot)
  if (prepareInstalledHermesRuntime(installed)) return installed

  log('检查 Python 3.14')
  let python = findPython()
  if (!python && isWin && fs.existsSync(dependencyDir)) {
    const installer = fs.readdirSync(dependencyDir).filter(name => /^python-3\.14\.\d+-amd64\.exe$/.test(name)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0]
    if (installer) {
      const target = path.join(runtimeRoot, 'python')
      info(`使用本地 Python 安装包：${installer}`)
      run(path.join(dependencyDir, installer), ['/quiet', 'InstallAllUsers=0', 'Include_launcher=0', 'Include_test=0', 'PrependPath=0', `TargetDir=${target}`])
      process.env.OXLYC_PYTHON = path.join(target, 'python.exe')
      python = findPython()
    }
  }
  if (!python) {
    await allowDownloads('未找到 Python 3.14 或可用的本地安装包')
  }
  if (!python && ensureUv()) {
    info('使用 uv 自动安装 Python 3.14…')
    run('uv', ['python', 'install', '3.14'])
    python = findPythonLauncher({ isWin, commandExists: has })
  }
  if (!python) {
    throw new Error('未找到 Python 3.14，且无法自动安装。请安装 Python：https://www.python.org/downloads/')
  }
  info(`Python：${python.label}（${python.version}）`)
  await allowDownloads('Hermes 环境需要安装或修复')
  return prepareHermesRuntime(bundleRoot, { launcher: python, onProgress: info })
}

async function main() {
  fs.mkdirSync(runtimeRoot, { recursive: true })

  // 1. Node.js
  log('检查 Node.js')
  if (process.versions.node) {
    const [major, minor] = process.versions.node.split('.').map((part) => Number.parseInt(part, 10))
    if (!((major === 22 && minor >= 22) || (major === 24 && minor >= 11) || major >= 26)) {
      info(`Node.js 版本不兼容：${process.version}（官方 Hermes 界面需要 ^22.22.0 || ^24.11.0 || >=26.0.0）。请升级：https://nodejs.org/`)
      throw new Error('Node.js 不满足官方 Hermes 界面的构建要求')
    }
    info(`Node.js 就绪：${process.version}`)
  }

  let pnpmRunner
  function getPnpmRunner() {
    if (pnpmRunner) return pnpmRunner
    log('检查 pnpm')
    pnpmRunner = ensurePnpmRunner({
      runtimeRoot,
      onInstall(version) {
        info(`正在用 Node.js 自带的 npm 安装固定版本 pnpm ${version}…`)
      },
    })
    info(`pnpm：${pnpmRunner.version}（${pnpmRunner.source}）`)
    return pnpmRunner
  }

  function runPinnedPnpm(args, options = {}) {
    const runner = getPnpmRunner()
    const result = runPnpm(runner, args, { stdio: 'inherit', ...options })
    if (result.status !== 0) {
      throw new Error(`命令失败: pnpm ${args.join(' ')} (exit ${result.status})`)
    }
    return result
  }

  // 2. Reuse the managed Python before looking for a system-wide launcher.
  const prepared = await prepareRuntime()
  const hermesSource = prepared.sourceRoot
  info(`Hermes 运行时源码：${hermesSource}`)
  if (process.argv.includes('--hermes-only')) return

  // 3. npm 依赖：锁文件变化时自动同步，避免切换分支后沿用旧 node_modules。
  const dependencyMarker = path.join(runtimeRoot, 'oxlyc-dependencies.sha256')
  const dependenciesHash = dependencyFingerprint(appRoot)
  let electronReady = false
  try { electronReady = fs.existsSync(resolveElectronExecutable(appRoot)) } catch { /* incomplete installation */ }
  if (electronReady && installedDevkitDependenciesMatch(appRoot)) saveMarker(dependencyMarker, dependenciesHash)
  if (!electronReady || !markerMatches(dependencyMarker, dependenciesHash)) {
    log('同步 npm 依赖（首次运行或锁文件变化时可能较慢）…')
    await allowDownloads('项目依赖需要安装或同步')
    preserveDevkitModulesBeforeInstall(appRoot, process.env.OXLYC_DEVKIT_ROOT)
    runPinnedPnpm(['install', '--frozen-lockfile', '--prefer-offline'], {
      cwd: appRoot,
      env: { ...process.env, CI: '1' },
    })
    let binaryReady = false
    try { binaryReady = fs.existsSync(resolveElectronExecutable(appRoot)) } catch { /* install hook may have been skipped */ }
    if (!binaryReady) run(process.execPath, [path.join(appRoot, 'node_modules/electron/install.js')], { cwd: appRoot })
    if (!fs.existsSync(resolveElectronExecutable(appRoot))) throw Error('Electron 二进制缺失，依赖安装尚未完成。')
    saveMarker(dependencyMarker, dependenciesHash)
  } else {
    info('npm 依赖与锁文件一致，跳过。')
  }

  // 4. 构建产物：源码或构建配置变化时自动重建，避免启动旧分支残留的 dist。
  const distIndex = path.join(appRoot, 'dist', 'index.html')
  const buildMarker = path.join(runtimeRoot, 'oxlyc-build.sha256')
  const buildFingerprint = contentFingerprint([
    path.join(appRoot, 'package.json'),
    path.join(appRoot, 'pnpm-lock.yaml'),
    path.join(appRoot, 'src'),
    path.join(appRoot, 'electron'),
    path.join(appRoot, 'index.html'),
    path.join(appRoot, 'vite.config.ts'),
    path.join(appRoot, 'hermes-desktop.json'),
    path.join(appRoot, 'hermes-embed'),
    path.join(appRoot, 'scripts/build-hermes-capabilities.mjs'),
    path.join(appRoot, 'scripts/hermes-desktop-build.mjs'),
    deploymentReleasePath(bundleRoot),
    path.join(appRoot, 'tsconfig.app.json'),
    path.join(appRoot, 'electron', 'tsconfig.json'),
  ])
  if (!fs.existsSync(distIndex) || !markerMatches(buildMarker, buildFingerprint)) {
    await allowDownloads('需要构建应用，Hermes 构建工具可能需要补齐依赖')
    log('构建应用（首次运行或源码变化时可能较慢）…')
    runPinnedPnpm(['run', 'build'], { cwd: appRoot })
    saveMarker(buildMarker, buildFingerprint)
  } else {
    info('构建产物与当前源码一致，跳过。')
  }

  // The dedicated Python environment has already passed real local API validation.
  fs.mkdirSync(hermesHome, { recursive: true })
  if (process.argv.includes('--prepare-only')) { info('离线开发环境与构建检查完成。'); return }

  // 6. 启动应用
  log('依赖就绪，正在启动 Dopi…')
  const env = {
    ...process.env,
    OXLYC_HERMES_PYTHON: prepared.python,
    OXLYC_HERMES_SOURCE_DIR: hermesSource,
    OXLYC_HERMES_PROFILE: 'oxlyc',
    HERMES_HOME: hermesHome,
  }
  delete env.ELECTRON_RUN_AS_NODE
  const launcher = process.argv.includes('--dev') ? 'scripts/dev-electron.mjs' : 'scripts/start-electron.mjs'
  const child = spawn(process.execPath, [launcher], { cwd: appRoot, stdio: 'inherit', env })
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
}

main().catch((err) => {
  console.error(`\n[Dopi] 启动未成功：${err.message}`)
  console.error('[Dopi] 详细日志请查看 .runtime 目录。')
  process.exit(1)
})
