import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { shell } from 'electron'
import { unzipSync } from 'fflate'
import { x as extractTar } from 'tar'
import { getSettingsRoot } from '../settings/settingsRoot'
import { hardenedFetch } from '../hardenedFetch'
import { writeJsonFileAtomic } from '../jsonFile'
import { cliRecord as rec } from './mediaCliContract'
import { runMediaProcess, safeMediaCliError } from './mediaCliProcess'

export const FLOVA_VERSION = '0.0.15'
export const creativeRoot = (p: string) => path.join(getSettingsRoot(), 'creative-media', p)
const checksums: Record<string, string> = {
  windows_amd64: '855b21a0fee77ca0fbf2fe8c007304a617045e21e6d366834533dd74835a91a0',
  darwin_amd64: '4ac0e9f011ef87c99e49e453dfd6c25dfef8ece986ad2a72e48ff043f2f3b84d',
  darwin_arm64: '66b540ec07983f3182a9d06c0706a0407aeb9b1c4f9d3b49d387316d60d4cc3a',
  linux_amd64: 'e85196bb29d0d5ea5bf6b0fd42a24ccab867fe35460cbc41887124f7a1fff6c9',
  linux_arm64: '7d6e476ffa33a80433d0c2bd054a07359f4e8945a038ee8e8076183f6e900386',
}
export function flovaInstallation(): { binary: string; version: string } | null {
  try {
    const installed = JSON.parse(fs.readFileSync(path.join(creativeRoot('flova'), 'installation.json'), 'utf8'))
    return installed.version === FLOVA_VERSION && path.isAbsolute(installed.binary) && fs.existsSync(installed.binary) ? installed : null
  } catch { return null }
}
export function flovaEnv() {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith('FLOVA_')) delete env[key]
  // Keep official credential/config storage separate from other Flova clients.
  env.FLOVA_CONFIG_DIR = path.join(creativeRoot('flova'), 'config')
  env.FLOVA_HOME = env.FLOVA_CONFIG_DIR
  return env
}
let installation: Promise<void> | undefined
export function installFlova() {
  if (!installation) installation = install().finally(() => { installation = undefined })
  return installation
}
async function install() {
  const platform = process.platform === 'win32' ? 'windows' : process.platform, arch = process.arch === 'x64' ? 'amd64' : process.arch
  const hash = checksums[`${platform}_${arch}`]
  if (!hash) throw new Error('此平台暂无已校验的 Flova 安装包。')
  const filename = `flova-cli_v${FLOVA_VERSION}_${platform}_${arch}.${platform === 'windows' ? 'zip' : 'tar.gz'}`
  const root = creativeRoot('flova'); fs.mkdirSync(root, { recursive: true })
  const candidate = fs.mkdtempSync(path.join(root, 'runtime-')), name = platform === 'windows' ? 'flova.exe' : 'flova', binary = path.join(candidate, name)
  const archive = await hardenedFetch(`https://cli.flova.ai/releases/v${FLOVA_VERSION}/${filename}`, { timeoutMs: 180_000, maxBytes: 80 * 1024 * 1024 })
  if (createHash('sha256').update(archive.bytes).digest('hex') !== hash) throw new Error('Flova 官方安装包校验失败。')
  if (platform === 'windows') {
    const files = unzipSync(archive.bytes), bytes = files[name]
    if (!bytes) throw new Error('Flova 安装包缺少程序。')
    fs.writeFileSync(binary, bytes)
  } else {
    const file = path.join(candidate, filename); fs.writeFileSync(file, archive.bytes)
    await extractTar({ file, cwd: candidate, filter: (entry, item) => entry === name && 'type' in item && item.type === 'File' })
  }
  fs.chmodSync(binary, 0o755)
  const check = await runMediaProcess(binary, ['version'], { cwd: candidate, env: flovaEnv(), timeoutMs: 15_000 })
  if (check.code !== 0 || !check.stdout.includes(FLOVA_VERSION)) throw new Error('Flova 组件版本检查失败。')
  writeJsonFileAtomic(path.join(root, 'installation.json'), { binary, version: FLOVA_VERSION })
}
export class FlovaError extends Error {
  constructor(message: string, public data: Record<string, unknown> = {}) { super(safeMediaCliError(message)) }
}
// A timed-out write may already have reached the service. Only explicit reads may be retried.
function isFlovaRead(args: string[]) {
  return args[0] === 'project' && ['list', 'info'].includes(args[1]) || args[0] === 'model' && ['list', 'describe'].includes(args[1]) || args[0] === 'account' && args[1] === 'user'
}
function transientFlovaReadError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  if (/\b(?:401|403)\b|unauthorized|forbidden|certificate|x509|invalid argument|unknown flag/i.test(message)) return false
  return /TLS handshake timeout|i\/o timeout|connection reset by peer|ECONNRESET|ETIMEDOUT|EAI_AGAIN|请求超时/.test(message)
}
export async function runFlova(args: string[], options: { timeoutMs?: number; onStderr?: (chunk: string) => void } = {}): Promise<Record<string, unknown>> {
  const installed = flovaInstallation()
  if (!installed) throw new Error('请先安装 Flova 官方组件。')
  const cwd = path.join(creativeRoot('flova'), 'cwd'); fs.mkdirSync(cwd, { recursive: true })
  if (args[0] === 'auth' && args[1] === 'login') {
    const { runFlovaBrowserLogin } = await import('./flovaBrowserLogin')
    return runFlovaBrowserLogin(installed.binary, { cwd, env: flovaEnv(), timeoutMs: options.timeoutMs, openExternal: url => shell.openExternal(url) })
  }
  const readOnly = isFlovaRead(args), deadline = Date.now() + (options.timeoutMs || 60_000)
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await runMediaProcess(installed.binary, args, { cwd, env: flovaEnv(), ...options, ...(readOnly ? { timeoutMs: Math.max(1, deadline - Date.now()) } : {}) })
      let envelope: Record<string, unknown>
      try { envelope = rec(JSON.parse(result.stdout)) } catch { throw new FlovaError(result.stderr || 'Flova 未返回可识别的结果。') }
      if (result.code !== 0 || envelope.code !== 0) throw new FlovaError(String(envelope.message || result.stderr || 'Flova 请求失败。'), rec(envelope.data))
      return rec(envelope.data)
    } catch (error) {
      if (!readOnly || !transientFlovaReadError(error)) throw error
      if (attempt >= 1 || deadline - Date.now() <= 300) {
        const tls = /TLS handshake timeout/.test(String(error))
        throw new FlovaError(tls ? '连接 Flova 官方服务超时（TLS 握手超时），请检查网络或代理后重试。' : 'Flova 官方服务连接超时或中断，请检查网络或代理后重试。', error instanceof FlovaError ? error.data : {})
      }
      await new Promise(resolve => setTimeout(resolve, 300))
    }
  }
}
export function flovaCredentialScope() {
  const credentials = fs.readFileSync(path.join(flovaEnv().FLOVA_CONFIG_DIR!, 'credentials.yaml'))
  return createHash('sha256').update(credentials).digest('hex')
}
