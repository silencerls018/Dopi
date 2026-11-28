import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const REQUIRED_PNPM_VERSION = '10.8.1'

function outputText(result) {
  return String(result?.stdout || result?.stderr || '').trim()
}

function probeRunner(runner, spawn = spawnSync) {
  const result = spawn(runner.command, [...runner.argsPrefix, '--version'], {
    encoding: 'utf8',
    env: runner.env,
    shell: runner.shell,
  })
  const version = outputText(result)
  return result.status === 0 && version === REQUIRED_PNPM_VERSION ? { ...runner, version } : undefined
}

function nodeRunner(nodeExecutable, cliPath, env, source) {
  return {
    command: nodeExecutable,
    argsPrefix: [cliPath],
    env,
    shell: false,
    source,
  }
}

function commandRunner(command, argsPrefix, env, shell, source) {
  return { command, argsPrefix, env, shell, source }
}

function npmCliCandidates(nodeExecutable, env) {
  const candidates = []
  if (env.npm_execpath && path.basename(env.npm_execpath).toLowerCase() === 'npm-cli.js') {
    candidates.push(env.npm_execpath)
  }
  candidates.push(path.join(path.dirname(nodeExecutable), 'node_modules', 'npm', 'bin', 'npm-cli.js'))
  return [...new Set(candidates.filter(Boolean))]
}

/**
 * Resolve an exact pnpm version without trusting a command shim merely because
 * it exists. A broken Corepack shim is common in embedded Node distributions.
 */
export function ensurePnpmRunner({
  runtimeRoot,
  nodeExecutable = process.execPath,
  env = process.env,
  platform = process.platform,
  fileSystem = fs,
  spawn = spawnSync,
  onInstall = () => {},
}) {
  const isWindows = platform === 'win32'
  const packageManagerRoot = path.join(runtimeRoot, 'package-manager')
  const cachedPnpmCli = path.join(packageManagerRoot, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  const cliCandidates = [env.OXLYC_PNPM_CLI, cachedPnpmCli].filter(Boolean)

  for (const cliPath of cliCandidates) {
    if (!fileSystem.existsSync(cliPath)) continue
    const healthy = probeRunner(nodeRunner(nodeExecutable, cliPath, env, 'pinned-cli'), spawn)
    if (healthy) return healthy
  }

  const systemPnpm = probeRunner(commandRunner('pnpm', [], env, isWindows, 'system-pnpm'), spawn)
  if (systemPnpm) return systemPnpm

  // Corepack is used only when `corepack pnpm --version` really succeeds and
  // resolves the exact packageManager version. We never call `corepack enable`.
  const corepackPnpm = probeRunner(commandRunner('corepack', ['pnpm'], env, isWindows, 'corepack'), spawn)
  if (corepackPnpm) return corepackPnpm

  let npmRunner
  for (const npmCli of npmCliCandidates(nodeExecutable, env)) {
    if (!fileSystem.existsSync(npmCli)) continue
    const candidate = nodeRunner(nodeExecutable, npmCli, env, 'bundled-npm')
    const probe = spawn(candidate.command, [...candidate.argsPrefix, '--version'], {
      encoding: 'utf8',
      env,
      shell: false,
    })
    if (probe.status === 0) {
      npmRunner = candidate
      break
    }
  }

  if (!npmRunner) {
    const systemNpm = commandRunner('npm', [], env, isWindows, 'system-npm')
    const probe = spawn(systemNpm.command, ['--version'], {
      encoding: 'utf8',
      env,
      shell: systemNpm.shell,
    })
    if (probe.status === 0) npmRunner = systemNpm
  }

  if (!npmRunner) {
    throw new Error(`未找到可用的 pnpm ${REQUIRED_PNPM_VERSION}、Corepack 或 npm。请安装完整的 Node.js 20.19+ 后重试。`)
  }

  onInstall(REQUIRED_PNPM_VERSION)
  const localArchive = path.join(env.OXLYC_DEPENDENCY_DIR || path.join(runtimeRoot, '..', 'dependencies'), `pnpm-${REQUIRED_PNPM_VERSION}.tgz`)
  fileSystem.mkdirSync(packageManagerRoot, { recursive: true })
  const install = spawn(
    npmRunner.command,
    [
      ...npmRunner.argsPrefix,
      'install',
      '--prefix',
      packageManagerRoot,
      '--no-save',
      '--package-lock=false',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      fileSystem.existsSync(localArchive) ? localArchive : `pnpm@${REQUIRED_PNPM_VERSION}`,
    ],
    {
      env: { ...env, CI: '1' },
      shell: npmRunner.shell,
      stdio: 'inherit',
    },
  )
  if (install.status !== 0) {
    throw new Error(`安装 pnpm ${REQUIRED_PNPM_VERSION} 失败（退出码 ${install.status}）。`)
  }

  const installed = probeRunner(nodeRunner(nodeExecutable, cachedPnpmCli, env, 'npm-installed-pnpm'), spawn)
  if (!installed) {
    throw new Error(`pnpm ${REQUIRED_PNPM_VERSION} 安装后未通过版本校验。`)
  }
  return installed
}

export function runPnpm(runner, args, options = {}, spawn = spawnSync) {
  return spawn(runner.command, [...runner.argsPrefix, ...args], {
    shell: runner.shell,
    ...options,
  })
}
