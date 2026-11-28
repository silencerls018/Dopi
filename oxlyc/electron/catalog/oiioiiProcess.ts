import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { getSettingsRoot } from '../settings/settingsRoot'
import { hardenedFetch } from '../hardenedFetch'
import { writeJsonFileAtomic } from '../jsonFile'

export const OIIOII_VERSION = '0.1.11'
export const oiioiiRoot = () => path.join(getSettingsRoot(), 'oiioii')
export const oiioiiConfigDir = () => process.env.OIIOII_CONFIG_DIR || path.join(os.homedir(), '.oiioii')
export type OiioiiIdentity = { scope: string; apiKey: string; baseUrl: string; configDir: string }
type Installation = { nodePath: string; entryPath: string; installRoot: string }
const json = (file: string): Record<string, unknown> => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>
const optionalJson = (file: string): Record<string, unknown> => { try { return json(file) } catch { return {} } }
export const oiioiiInstalledVersion = (installation: Installation): string => String(optionalJson(path.join(path.dirname(installation.entryPath), '..', 'package.json')).version || '')

export function oiioiiIdentity(): OiioiiIdentity {
  const configDir = oiioiiConfigDir()
  const file = path.join(configDir, 'config.json')
  const config = fs.existsSync(file) ? json(file) : {}
  const apiKey = String(process.env.OIIOII_API_KEY || config.apiKey || '').trim()
  const baseUrl = String(process.env.OIIOII_BASE_URL || config.baseUrl || 'https://api.oiioii.ai').replace(/\/$/, '')
  // Never route official credentials to an arbitrary persisted override.
  if (!['https://api.oiioii.ai', 'https://api.oiioii.tv'].includes(baseUrl)) throw new Error('OiiOii CLI 后端不是受支持的官方地址，请检查 CLI 配置。')
  return { apiKey, baseUrl, configDir, scope: apiKey ? createHash('sha256').update(`${baseUrl}\0${apiKey}`).digest('hex') : '' }
}
export function assertOiioiiIdentity(scope: string): OiioiiIdentity {
  const current = oiioiiIdentity()
  if (!scope || current.scope !== scope) throw new Error('OiiOii 账号已变更，请刷新连接后重试。')
  return current
}
export function resolveOiioiiInstallation(): Installation | null {
  const pointer = path.join(oiioiiRoot(), 'installation.json')
  const roots = [String(optionalJson(pointer).installRoot || ''),
    process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'oiioii-cli') : path.join(os.homedir(), '.local', 'share', 'oiioii-cli')]
  for (const root of roots) {
    if (!root || !fs.existsSync(path.join(root, 'install.json'))) continue
    const record = optionalJson(path.join(root, 'install.json'))
    if (record.packageName !== '@oiioii/cli') continue
    const nodePath = String(record.nodePath || ''), entryPath = String(record.entryPath || '')
    if (path.isAbsolute(nodePath) && path.isAbsolute(entryPath) && fs.existsSync(nodePath) && fs.existsSync(entryPath)) return { nodePath, entryPath, installRoot: root }
  }
  return null
}
export function safeOiioiiError(value: unknown): string {
  return String(value instanceof Error ? value.message : value).replace(/oii_sk_[\w-]+/g, '[redacted]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 700)
}
export class OiioiiCommandError extends Error {
  constructor(message: string, public code: string, public details: Record<string, unknown> = {}) { super(safeOiioiiError(message)) }
}
export async function runOiioiiProcess(command: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, windowsHide: true, cwd: os.tmpdir(), shell: false })
    let stdout = '', stderr = '', timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs)
    child.stdout?.on('data', chunk => { stdout += String(chunk); if (stdout.length > 8 * 1024 * 1024) child.kill() })
    child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-16000) })
    child.on('error', error => { clearTimeout(timer); reject(new Error(safeOiioiiError(error))) })
    child.on('close', code => {
      clearTimeout(timer)
      if (timedOut) return reject(new OiioiiCommandError('OiiOii 请求超时；请查询原任务，避免重复生成。', 'TIMEOUT'))
      // Preserve structured failures for unknown-submission recovery, without printing prompts/keys.
      if (code !== 0 && !stdout.trim().startsWith('{')) return reject(new Error(safeOiioiiError(stderr || `OiiOii CLI 退出码 ${code}`)))
      resolve(stdout)
    })
  })
}
export async function runOiioiiCli(args: string[], identity?: OiioiiIdentity, timeoutMs = 45_000): Promise<Record<string, unknown>> {
  const installation = resolveOiioiiInstallation()
  if (!installation) throw new Error('请先在设置中安装 OiiOii CLI。')
  if (oiioiiInstalledVersion(installation) !== OIIOII_VERSION) throw new Error('请在设置中更新 OiiOii 组件后再使用。')
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_USE_SYSTEM_CA: '1', OIIOII_INSTALL_DIR: installation.installRoot,
    OIIOII_CONFIG_DIR: identity?.configDir || oiioiiConfigDir(), OIIOII_TELEMETRY_DISABLED: '1' }
  // Generation and polling use a captured identity, not mutable global CLI defaults.
  if (identity) Object.assign(env, { OIIOII_API_KEY: identity.apiKey, OIIOII_BASE_URL: identity.baseUrl })
  delete env.OIIOII_WORKSPACE_ID
  delete env.OIIOII_GENERATION_TRANSPORT
  const stdout = await runOiioiiProcess(installation.nodePath, [installation.entryPath, ...args, '--json'], env, timeoutMs)
  let envelope: { ok?: boolean; data?: Record<string, unknown>; error?: { code?: string; message?: string; details?: Record<string, unknown> } }
  try { envelope = JSON.parse(stdout) } catch { throw new Error('OiiOii CLI 返回了无法识别的响应，请更新 CLI。') }
  if (envelope.ok !== true) throw new OiioiiCommandError(envelope.error?.message || 'OiiOii 请求失败', envelope.error?.code || 'PROTOCOL_ERROR', envelope.error?.details)
  if (!envelope.data || typeof envelope.data !== 'object') throw new Error('OiiOii CLI 响应缺少 data。')
  return envelope.data
}
let installing: Promise<void> | undefined
export function installOiioii(): Promise<void> {
  if (!installing) installing = install().finally(() => { installing = undefined })
  return installing
}
async function install(): Promise<void> {
  const root = oiioiiRoot(); fs.mkdirSync(root, { recursive: true })
  // A failed installation never overwrites the currently working runtime.
  const candidate = fs.mkdtempSync(path.join(root, 'runtime-'))
  const windows = process.platform === 'win32', script = path.join(candidate, windows ? 'install.ps1' : 'install.sh')
  const response = await hardenedFetch(`https://static-oiioii-sg.hogiai.cn/cli/install.${windows ? 'ps1' : 'sh'}`, { timeoutMs: 30_000, maxBytes: 1024 * 1024 })
  fs.writeFileSync(script, response.bytes)
  const env = { ...process.env, OIIOII_ENV: 'production', OIIOII_INSTALL_DIR: candidate, OIIOII_BIN_DIR: path.join(candidate, 'bin'), OIIOII_CLI_VERSION: OIIOII_VERSION,
    OIIOII_NPM_PACKAGE_NAME: '@oiioii/cli', OIIOII_NPM_REGISTRY: 'https://registry.npmjs.org/', NODE_USE_SYSTEM_CA: '1' }
  await runOiioiiProcess(windows ? 'powershell.exe' : 'bash', windows ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script] : [script], env, 300_000)
  const record = json(path.join(candidate, 'install.json'))
  if (record.packageName !== '@oiioii/cli' || !path.isAbsolute(String(record.nodePath)) || !path.isAbsolute(String(record.entryPath))) throw new Error('OiiOii 安装记录无效。')
  for (const args of [['--version'], ['inspect', 'models', '--help'], ['workspaces', 'list', '--help'], ['task', 'status', '--help']]) {
    const text = await runOiioiiProcess(String(record.nodePath), [String(record.entryPath), ...args], env, 15000)
    if (args[0] === '--version' && !text.includes(OIIOII_VERSION)) throw new Error('OiiOii CLI 版本验证失败。')
  }
  writeJsonFileAtomic(path.join(root, 'installation.json'), { installRoot: candidate })
}
