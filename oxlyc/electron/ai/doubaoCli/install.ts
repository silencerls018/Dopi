import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getSettingsRoot } from '../../settings/settingsRoot'
import type { ClientInstallProgress } from '../../shared/canvasClientSetup'
import { buildNativeAccountEnv } from '../nativeAccountNetwork'
import { stopNativeCanvasProcess } from '../nativeCanvas/processStop'

/** Launch npm through its Node executable, including the portable DOPI devkit. */
function findNpm() {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(dir => path.isAbsolute(dir))
  if (process.env.OXLYC_NODE_EXE) dirs.unshift(path.dirname(process.env.OXLYC_NODE_EXE))
  const binary = process.platform === 'win32' ? 'node.exe' : 'node'
  for (const dir of dirs) {
    const node = path.join(dir, binary)
    if (!fs.existsSync(node)) continue
    const candidates = [path.join(dir, 'node_modules/npm/bin/npm-cli.js'), path.resolve(dir, '../lib/node_modules/npm/bin/npm-cli.js')]
    if (process.platform !== 'win32' && fs.existsSync(path.join(dir, 'npm'))) candidates.push(fs.realpathSync(path.join(dir, 'npm')))
    const npm = candidates.find(file => path.basename(file) === 'npm-cli.js' && fs.existsSync(file))
    if (npm) return { node, npm, dir }
  }
  throw new Error('安装豆包官方 CLI 需要 Node.js 18 或以上版本及 npm。请安装后重新打开 Dopi，或按豆包官方指南手动安装。')
}

export async function installDoubaoCli(report: (progress: ClientInstallProgress) => void) {
  if (!['win32-x64', 'darwin-arm64', 'linux-x64'].includes(`${process.platform}-${process.arch}`)) {
    throw new Error('豆包官方 CLI 支持 Windows x64、macOS ARM64 和 Linux x64。')
  }
  const { node, npm, dir } = findNpm()
  const prefix = path.join(getSettingsRoot(), 'cli', 'doubao-npm')
  const env = buildNativeAccountEnv('doubaocli')
  for (const key of Object.keys(env)) {
    if (/^(?:ELECTRON_RUN_AS_NODE|NODE_OPTIONS|npm_config_(?:offline|ignore_scripts)|DOUBAO_CLI_(?:WAIT_FOR_RUNTIME|INSTALL_OPERATION))$/i.test(key)) delete env[key]
  }
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') || 'PATH'
  env[pathKey] = dir + path.delimiter + (env[pathKey] || '')
  report({ phase: 'installing' })
  // npm's official postinstall verifies and installs the native runtime. Closed stdin
  // keeps an update from accepting a request to quit another active CLI instance.
  const child = spawn(node, [npm, 'install', '--global', '--prefix', prefix, '--registry=https://registry.npmjs.org/',
    '--foreground-scripts', '--ignore-scripts=false', '--no-audit', '--no-fund', '@bytedance/doubao-cli@latest'], {
    env, cwd: os.homedir(), windowsHide: true, detached: process.platform !== 'win32', stdio: 'pipe',
  })
  child.stdin.end()
  child.stdout.resume()
  child.stderr.resume()
  await new Promise<void>((resolve, reject) => {
    let timedOut = false
    const deadline = setTimeout(() => {
      timedOut = true
      void stopNativeCanvasProcess(child).then(() => reject(new Error('豆包官方 CLI 安装超时，请检查网络后重试。')), reject)
    }, 10 * 60_000)
    child.once('error', error => { clearTimeout(deadline); reject(error) })
    child.once('close', code => {
      clearTimeout(deadline)
      if (timedOut) return
      if (code === 0) resolve()
      else reject(new Error('豆包官方安装程序未完成。请检查网络、Node.js 版本，并在正在运行的豆包 CLI 任务结束后重试。'))
    })
  })
}
