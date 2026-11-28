import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { readDesktopToolchain, assertDesktopToolchain } from './hermes-desktop-toolchain.mjs'

// The pinned official renderer rejects npm 11.10–11.16. Keep a compatible CLI local to this checkout.
export const HERMES_BUILD_NPM_VERSION = '11.9.0'

export function compatibleBuildNode(required, candidates, satisfies, probe = file => {
  const result = spawnSync(file, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 })
  return result.status === 0 ? result.stdout?.trim() : ''
}) {
  for (const file of [...new Set(candidates)]) {
    if (!file || !path.isAbsolute(file)) continue
    const version = probe(file)
    if (version && satisfies(version, required)) return file
  }
  throw Error(`Hermes 界面构建需要 Node.js ${required}；当前和已安装的 Hermes 构建工具均不满足要求。请安装匹配版本或通过 OXLYC_NODE_EXE 指定；旧运行时保持不变。`)
}

// Reuse Hermes' own managed Node when an official release raises its engine
// requirement. This never replaces the system Node or the Agent runtime.
export function hermesDesktopBuildTools(runtimeRoot, sourceRoot, { python, env = process.env } = {}) {
  const plan = readDesktopToolchain(sourceRoot)
  const npm = ensureHermesBuildNpm(runtimeRoot)
  const semver = createRequire(npm.argsPrefix[0])('semver')
  if (plan.manager === 'pnpm') {
    const prepared = prepareHermesBuildPnpm(runtimeRoot, sourceRoot, { python, env })
    assertDesktopToolchain(plan, { node: prepared.nodeVersion, pnpm: prepared.version }, semver)
    return { manager: 'pnpm', command: prepared.node, argsPrefix: [], env: prepared.env, plan }
  }
  const required = plan.nodeRanges.join(' and ')
  const managed = process.platform === 'win32' && env.LOCALAPPDATA
    ? path.join(env.LOCALAPPDATA, 'hermes', 'tools') : null
  const candidates = [env.OXLYC_NODE_EXE, process.execPath]
  if (managed && fs.existsSync(managed)) for (const entry of fs.readdirSync(managed, { withFileTypes: true }).sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }))) {
    if (entry.isDirectory() && /^node-\d+\./.test(entry.name)) candidates.push(path.join(managed, entry.name, 'node.exe'))
  }
  const command = compatibleBuildNode(required, candidates, version => plan.nodeRanges.every(range => semver.satisfies(version, range)))
  const nodeVersion = spawnSync(command, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 15_000 }).stdout?.trim()
  assertDesktopToolchain(plan, { node: nodeVersion, npm: HERMES_BUILD_NPM_VERSION }, semver)
  return { ...npm, manager: 'npm', command, env, plan }
}

// Both source and packaged updates use the candidate's own PM installer and
// lock pin. Tools live in an isolated build cache, never the system Node.
export function prepareHermesBuildPnpm(runtimeRoot, sourceRoot, { python, env = process.env, spawn = spawnSync } = {}) {
  if (!python || !path.isAbsolute(python) || !fs.existsSync(python)) throw Error('Hermes pnpm 构建需要候选 Python 的绝对路径；旧运行时保持不变。')
  const plan = readDesktopToolchain(sourceRoot)
  if (plan.manager !== 'pnpm') throw Error('Official pnpm preparation requires a pnpm-locked source')
  const home = path.join(runtimeRoot, 'hermes-build-tools', 'pm', plan.version)
  fs.mkdirSync(home, { recursive: true })
  const output = path.join(home, `toolchain-${randomUUID()}.json`)
  const buildEnv = { ...env, HERMES_HOME: home, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }
  for (const name of Object.keys(buildEnv)) if (/^NPM_CONFIG_IGNORE_SCRIPTS$/i.test(name)) delete buildEnv[name]
  const run = (command, args, options = {}) => {
    const result = spawn(command, args, { cwd: sourceRoot, env: buildEnv, windowsHide: true, timeout: 15 * 60_000, ...options })
    if (result.error || result.status !== 0) throw result.error || Error(`Official pnpm tool preparation failed (${result.status}): ${(result.stderr || '').slice(-3000)}`)
    return result
  }
  // -I ignores PYTHONUTF8; opt in explicitly before decoding Chinese paths as UTF-8.
  const sitePackages = run(python, ['-I', '-X', 'utf8', '-B', '-c', 'import sysconfig; print(sysconfig.get_path("purelib"))'], { encoding: 'utf8' }).stdout.trim()
  if (!path.isAbsolute(sitePackages) || !fs.existsSync(sitePackages)) throw Error('Hermes candidate Python site-packages is unavailable')
  try {
    run(python, ['-I', '-B', fileURLToPath(new URL('./official-hermes-runtime.py', import.meta.url)), 'prepare-pnpm',
      sourceRoot, sitePackages, path.join(home, 'tools'), output], { stdio: 'inherit' })
    const prepared = JSON.parse(fs.readFileSync(output, 'utf8'))
    for (const name of ['node', 'pnpm']) if (!path.isAbsolute(prepared[name] || '') || !fs.existsSync(prepared[name])) throw Error(`Official PM ${name} binary is unavailable`)
    const nodeVersion = run(prepared.node, ['--version'], { encoding: 'utf8', timeout: 15_000 }).stdout.trim().replace(/^v/, '')
    const version = run(prepared.pnpm, ['--version'], { encoding: 'utf8', timeout: 15_000 }).stdout.trim()
    if (nodeVersion !== prepared.nodeVersion || version !== plan.version || version !== prepared.version) throw Error('Official PM tool version does not match its locked receipt')
    return { ...prepared, env: { ...buildEnv, PATH: [path.dirname(prepared.node), path.dirname(prepared.pnpm), buildEnv.PATH || ''].join(path.delimiter) } }
  } finally { fs.rmSync(output, { force: true }) }
}

export function ensureHermesBuildNpm(runtimeRoot, { node = process.execPath, env = process.env, spawn = spawnSync } = {}) {
  const root = path.join(runtimeRoot, 'hermes-build-tools')
  const cli = path.join(root, 'node_modules/npm/bin/npm-cli.js')
  const probe = () => {
    if (!fs.existsSync(cli)) return false
    const result = spawn(node, [cli, '--version'], { encoding: 'utf8', windowsHide: true })
    return result.status === 0 && result.stdout?.trim() === HERMES_BUILD_NPM_VERSION
  }
  if (!probe()) {
    fs.mkdirSync(root, { recursive: true })
    const bundled = path.join(path.dirname(node), 'node_modules/npm/bin/npm-cli.js')
    const explicit = env.npm_execpath && path.basename(env.npm_execpath) === 'npm-cli.js' ? env.npm_execpath : undefined
    const installer = [explicit, bundled].find(file => file && fs.existsSync(file))
    if (!installer) throw new Error('A full Node.js installation with npm is required to prepare Hermes Desktop build tools.')
    const result = spawn(node, [installer, 'install', '--prefix', root, '--no-save', '--package-lock=false', '--ignore-scripts', '--no-audit', '--no-fund', `npm@${HERMES_BUILD_NPM_VERSION}`], {
      cwd: root, env: { ...env, CI: '1' }, stdio: 'inherit', windowsHide: true, timeout: 180_000,
    })
    if (result.status !== 0 || !probe()) throw new Error(`Could not prepare npm ${HERMES_BUILD_NPM_VERSION} for the official Hermes renderer.`)
  }
  return { command: node, argsPrefix: [cli] }
}
