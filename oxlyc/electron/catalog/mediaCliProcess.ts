import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { getSettingsRoot } from '../settings/settingsRoot'
import { cliRecord, MEDIA_CLI_NAMES, type MediaCliProvider } from './mediaCliContract'
import { nodeRuntimeEnvironment, resolveNodeRuntime } from '../runtime/nodeRuntime'

export const MEDIA_CLI_VERSIONS = { xiaoyunque: '1.0.48', nadou: '1.0.15' } as const
export const mediaCliRoot = (p: MediaCliProvider) => path.join(getSettingsRoot(), 'media-cli', p)
export type MediaCliInstallation = { version: string; binary: string; entry?: string }
export function mediaCliInstallation(p: MediaCliProvider): MediaCliInstallation | null {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(mediaCliRoot(p), 'installation.json'), 'utf8')) as MediaCliInstallation
    if (value.version !== MEDIA_CLI_VERSIONS[p] || !path.isAbsolute(value.binary) || !fs.existsSync(value.binary) || value.entry && !fs.existsSync(value.entry)) return null
    return value
  } catch { return null }
}
export function safeMediaCliError(value: unknown): string {
  return String(value instanceof Error ? value.message : value).replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/((?:access[_-]?key|token|authorization|cookie|secret)["'\s]*[:=]["'\s]*)[^\s,"'}]+/gi, '$1[redacted]')
    .replace(/https?:\/\/\S+/gi, '[官方链接]').slice(0, 700)
}
export class MediaCliError extends Error {
  constructor(message: string, public code = '', public details: Record<string, unknown> = {}) { super(safeMediaCliError(message)) }
}
/** A controlled cwd prevents a project's config.toml from changing the authenticated origin. */
export function mediaCliEnv(p: MediaCliProvider): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...nodeRuntimeEnvironment(process.env), NODE_USE_SYSTEM_CA: '1', NADOU_NO_UPDATE_CHECK: '1', NADOU_CLI_NO_UPDATE_NOTIFIER: '1', NADOU_CLI_NO_SKILL_NOTIFIER: '1', PIPPIT_CLI_DISABLE_UPDATE_CHECK: '1' }
  // Nadou uses a dedicated profile; Pippit retains the official OS credential store.
  for (const key of Object.keys(env)) if (/^(NADOU_(AUTH_MODE|UID|CONTEXT|THREAD_ID|PARENT_REQUEST_ID)|PIPPIT_CLI_(TELEMETRY|SOURCE)|XYQ_(OPENAPI_BASE|BASE_URL))/.test(key)) delete env[key]
  if (p === 'nadou') delete env.XYQ_ACCESS_KEY
  return env
}
export function runMediaProcess(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdin?: string; timeoutMs?: number; onStderr?: (chunk: string) => void }): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, windowsHide: true, shell: false })
    let stdout = '', stderr = '', stopped = ''
    const timer = setTimeout(() => { stopped = '请求超时，请查询原任务，不要重复生成。'; child.kill() }, options.timeoutMs || 60_000)
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += String(chunk); if (stdout.length > 16 * 1024 * 1024) { stopped = 'CLI 响应超过大小限制。'; child.kill() } })
    child.stderr.setEncoding('utf8').on('data', chunk => {
      stderr = (stderr + String(chunk)).slice(-32_000)
      try { options.onStderr?.(String(chunk)) } catch { stopped = '任务记录无法保存，请查询原任务。'; child.kill() }
    })
    child.stdin.on('error', () => { /* A rejected command can close stdin before reading the request. */ })
    child.stdin.end(options.stdin || '')
    child.once('error', error => { clearTimeout(timer); reject(new MediaCliError(error.message)) })
    child.once('close', code => { clearTimeout(timer); if (stopped) reject(new MediaCliError(stopped, 'PROCESS_INTERRUPTED')); else resolve({ stdout, stderr, code }) })
  })
}
export async function runMediaCli(p: MediaCliProvider, args: string[], options: { stdin?: unknown; timeoutMs?: number; semantic?: boolean } = {}): Promise<Record<string, unknown>> {
  const installed = mediaCliInstallation(p)
  if (!installed) throw new Error(`请先在设置中安装或更新${MEDIA_CLI_NAMES[p]}组件。`)
  const cwd = path.join(mediaCliRoot(p), 'cwd'); fs.mkdirSync(cwd, { recursive: true })
  if (p === 'xiaoyunque') fs.writeFileSync(path.join(cwd, 'config.toml'), 'xyq_api_url = "https://xyq.jianying.com"\nx-tt-env = ""\n')
  const semantic = p === 'xiaoyunque' && options.semantic
  if (semantic && !installed.entry) throw new Error('小云雀画布组件不完整，请重新安装。')
  const command = semantic ? resolveNodeRuntime() : installed.binary
  // Explicit browser login must remain interactive even with piped JSON output.
  // Keep all other automated commands non-interactive so they cannot prompt or start login.
  const browserLogin = p === 'nadou' && args[0] === 'auth' && args[1] === 'login'
  const finalArgs = semantic ? [installed.entry!, ...args] : p === 'nadou' ? [...args, '--profile', 'oxlyc', ...(browserLogin ? [] : ['--no-interactive']), '--json'] : args
  const result = await runMediaProcess(command, finalArgs, { cwd, env: mediaCliEnv(p), stdin: options.stdin === undefined ? undefined : JSON.stringify(options.stdin), timeoutMs: options.timeoutMs })
  let data: Record<string, unknown>
  try { data = cliRecord(JSON.parse(result.stdout)) } catch { throw new MediaCliError(result.stderr || 'CLI 返回了无法识别的响应。', 'INVALID_RESPONSE') }
  if (p === 'nadou') {
    if (data.ok !== true) { const e = cliRecord(data.error); throw new MediaCliError(String(e.message || '纳逗 Pro 请求失败'), String(e.code || ''), cliRecord(e.details)) }
    if (result.code !== 0) throw new MediaCliError(result.stderr || 'CLI 退出异常。')
    return cliRecord(data.data)
  }
  if (result.code !== 0 || data.ok === false) throw new MediaCliError(String(cliRecord(data.error).message || data.error_message || result.stderr || '小云雀请求失败'))
  return data
}
