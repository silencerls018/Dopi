import { execFile } from 'node:child_process'
import os from 'node:os'
import { stripVTControlCharacters } from 'node:util'
import { buildCodexSpawnEnv, buildCodexSpawnInvocation } from '../../catalog/codexCli'
import { getUiTextLocale } from '../../i18n/uiText'
import { isCanvasLogoutClient, type CanvasLogoutClient } from '../../shared/canvasClientSetup'
import { NATIVE_CANVAS_AGENT_NAMES, type NativeCanvasLoginResult } from '../../shared/nativeCanvas'
import { buildNativeAccountEnv } from '../nativeAccountNetwork'
import { resolveCanvasSetupEntry } from './clientSetup'

// Some clients treat unknown commands as model prompts. Match only entries
// in the command list, never descriptions, examples or interactive /logout.
function declares(help: string, command: 'logout' | 'auth'): boolean {
  let indent = -1
  for (const line of stripVTControlCharacters(help).split(/\r?\n/)) {
    if (/^\S/.test(line)) {
      indent = /^(?:(?:available )?(?:sub)?commands|(?:可用)?(?:子)?命令)\s*[:：]?\s*$/i.test(line) ? 0 : -1
    } else if (indent >= 0 && line.trim()) {
      const column = line.search(/\S/)
      if (!indent) indent = column
      if (column === indent && line.trim().split(/\s+/, 1)[0] === command) return true
    }
  }
  return false
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv, verbatim = false): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, {
      cwd: os.homedir(), env, windowsHide: true, windowsVerbatimArguments: verbatim,
      timeout: args.at(-1) === '--help' ? 8_000 : 30_000, maxBuffer: 256 * 1024,
    }, (error, stdout, stderr) => {
      if (error) reject(error)
      else resolve([stdout, stderr])
    })
    child.stdin?.end()
  })
}

async function resolveCli(agent: Exclude<CanvasLogoutClient, 'codex' | 'workbuddy'>) {
  if (agent === 'qoder') {
    const entry = await (await import('../qoderAgent/service')).discoverConfiguredQoderEntry()
    if (!entry) return null
    const env = (await import('../qoderAgent/workerLaunch')).buildQoderAgentEnv(entry)
    return { ...entry, env }
  }
  const entry = await resolveCanvasSetupEntry(agent)
  if (!entry) return null
  const env = agent === 'gemini' ? (await import('../antigravityAgent/workerLaunch')).antigravityProbeEnv()
    : agent === 'minimax' ? (await import('./minimaxAcp')).miniMaxEnvironment(buildNativeAccountEnv('minimax'))
      : buildNativeAccountEnv(agent)
  return { ...entry, env }
}

type LogoutAction = 'missing' | 'unsupported' | (() => Promise<unknown>)

/** Discovery only. Bind the action to the same executable and environment that declared it. */
async function resolveLogout(agent: CanvasLogoutClient): Promise<LogoutAction> {
  if (!isCanvasLogoutClient(agent)) return 'unsupported'
  if (agent === 'workbuddy') {
    const entry = await (await import('../workbuddyAgent/service')).discoverConfiguredWorkBuddyEntry()
    if (!entry) return 'missing'
    return async () => (await import('../workbuddyAgent/officialSdk')).logoutOfficialCodeBuddy(entry)
  }
  if (agent === 'codex') {
    const entry = await (await import('../codexAgent/service')).discoverCodexAgentEntry()
    if (!entry) return 'missing'
    const batch = process.platform === 'win32' && /\.(cmd|bat)$/i.test(entry.hostExe)
    if (batch && /["%!\r\n]/.test(entry.hostExe)) return 'unsupported'
    const { command, args } = buildCodexSpawnInvocation(entry.hostExe, ['logout'])
    return () => run(command, args, buildCodexSpawnEnv(), batch)
  }

  const entry = await resolveCli(agent)
  if (!entry) return 'missing'
  const { hostExe, runtimeScript, env } = entry
  const args = runtimeScript ? [runtimeScript] : []
  delete env.NODE_OPTIONS
  if (!runtimeScript) delete env.ELECTRON_RUN_AS_NODE
  env.DISABLE_AUTOUPDATER = '1'
  const help = await run(hostExe, [...args, '--help'], env)
  if (help.some(text => declares(text, 'logout'))) return () => run(hostExe, [...args, 'logout'], env)
  if (agent === 'doubaocli' && help.some(text => declares(text, 'auth'))) {
    const auth = await run(hostExe, [...args, 'auth', '--help'], env)
    if (auth.some(text => declares(text, 'logout'))) return () => run(hostExe, [...args, 'auth', 'logout'], env)
  }
  return 'unsupported'
}

export async function canLogoutCanvasClient(agent: CanvasLogoutClient): Promise<boolean> {
  try { return typeof await resolveLogout(agent) === 'function' }
  catch { return false }
}

/** Recheck on confirmation. Never expose CLI output or SDK errors to the renderer. */
export async function logoutCanvasClient(agent: CanvasLogoutClient): Promise<NativeCanvasLoginResult> {
  const en = getUiTextLocale() === 'en'
  if (!isCanvasLogoutClient(agent)) return { ok: false, error: en
    ? 'Manage this account in the official client.' : '请在对应的官方客户端中管理账号。' }
  const name = en && agent === 'doubaocli' ? 'Doubao CLI' : NATIVE_CANVAS_AGENT_NAMES[agent]
  try {
    const action = await resolveLogout(agent)
    if (action === 'missing') return { ok: false, error: en
      ? 'Could not find ' + name + '. Check the installation path.' : '未找到 ' + name + '，请检查安装位置。' }
    if (action === 'unsupported') {
      if (agent === 'qoder') return { ok: false, error: en
        ? 'Enter /logout in Qoder CLI, confirm sign-out, then return to sign in again.'
        : '请在 Qoder CLI 的交互窗口中输入 /logout，确认退出后返回登录。' }
      return { ok: false, error: en
        ? 'Sign out in the official ' + name + ' client, then return and verify the connection.'
        : '请在 ' + name + ' 官方客户端中退出账号，返回后验证连接。' }
    }
    await action()
    return { ok: true }
  } catch {
    return { ok: false, error: en
      ? 'Could not confirm sign-out. Check your account in ' + name + ' and verify the connection again.'
      : '未能确认 ' + name + ' 已退出，请在官方客户端检查账号后重新验证连接。' }
  }
}
