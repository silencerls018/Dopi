import { DOUBAO_DESKTOP_WINDOWS_ONLY, isCanvasSetupClient, supportsDoubaoDesktop, supportsZCodeInstall } from '../../shared/canvasClientSetup'
import { resolveCanvasSetupEntry } from './clientSetup'
import { codexClientForCatalog } from './modelInventory'
import type { NativeCanvasAgent, NativeCanvasConnectionStatus, NativeCanvasLoginResult, NativeCanvasModels } from '../../shared/nativeCanvas'
import { NATIVE_CANVAS_AGENT_NAMES } from '../../shared/nativeCanvas'
import { safeCodexError } from '../codexAgent/rpcClient'
import { openNativeCliTerminal } from '../nativeCliTerminal'

const connectionMessage = (value: unknown) => safeCodexError(value).message.replace(/^Codex：/, '')

type Location = { path: string }
type Dependencies = {
  locate?: (agent: NativeCanvasAgent) => Promise<Location | null>
  models: (force: boolean, agent: NativeCanvasAgent) => Promise<NativeCanvasModels>
  login?: (agent: NativeCanvasAgent, region?: 'cn' | 'global') => Promise<NativeCanvasLoginResult>
}

/** Read program paths only. Opening settings must not spawn clients, install, or probe accounts. */
export async function locateNativeCanvasClient(agent: NativeCanvasAgent): Promise<Location | null> {
  if (isCanvasSetupClient(agent)) {
    const entry = await resolveCanvasSetupEntry(agent, true)
    return entry ? { path: agent === 'qoder' ? entry.hostExe : entry.runtimeScript || entry.hostExe } : null
  }
  let resolved: string | undefined
  switch (agent) {
    case 'doubao': {
      const { discoverDoubaoLocation } = await import('../doubaoAgent/runtime')
      resolved = (await discoverDoubaoLocation())?.executablePath
      break
    }
    case 'traedesktop': {
      const { discoverTraeDesktopInstallation } = await import('./traeDesktopDiscovery')
      resolved = (await discoverTraeDesktopInstallation())?.exePath
      break
    }
  }
  return resolved ? { path: resolved } : null
}

async function signIn(agent: NativeCanvasAgent, region?: 'cn' | 'global'): Promise<NativeCanvasLoginResult> {
  switch (agent) {
    case 'codex': return (await import('../../roles/codexLogin')).startCodexSignIn()
    case 'workbuddy': {
      const entry = await (await import('../workbuddyAgent/service')).discoverConfiguredWorkBuddyEntry()
      if (!entry) return { ok: false, error: '未检测到 CodeBuddy CLI，请先按官方说明安装。' }
      const { shell } = await import('electron')
      await (await import('../workbuddyAgent/officialSdk')).loginOfficialCodeBuddy(entry, url => shell.openExternal(url))
      return { ok: true }
    }
    case 'minimax': return (await import('./minimaxAcp')).startMiniMaxCanvasLogin(region)
    case 'qoder': {
      const entry = await (await import('../qoderAgent/service')).discoverConfiguredQoderEntry()
      if (entry && !entry.runtimeScript && process.platform === 'win32') return openNativeCliTerminal(entry.hostExe, 'qoder', 'qodercli', 'login')
      return (await import('../qoderAgent/ipc')).runQoderAgentLogin(entry)
    }
    case 'gemini': return (await import('../antigravityAgent/service')).openAntigravitySignIn()
    case 'trae': {
      const entry = await (await import('./traeAcp')).discoverTraeCanvasEntry()
      if (!entry) return { ok: false, error: '请先安装 TRAE CLI。' }
      return openNativeCliTerminal(entry.hostExe, 'trae', 'traecli', 'login')
    }
    case 'doubao': return (await import('../doubaoAgent/service')).openDoubaoConnection()
    case 'doubaocli': {
      const entry = await resolveCanvasSetupEntry(agent)
      if (!entry) return { ok: false, error: '请先安装豆包官方 CLI。' }
      if (process.platform !== 'win32') {
        const binary = "'" + entry.hostExe.replaceAll("'", "'\\''") + "'"
        return { ok: false, error: `请在终端运行 ${binary} login，扫码完成后返回验证连接。` }
      }
      return openNativeCliTerminal(entry.hostExe, 'doubaocli', 'doubao', 'login')
    }
    case 'zcode':
    case 'traedesktop': {
      const entry = await locateNativeCanvasClient(agent)
      if (!entry) return { ok: false, error: '请先安装官方桌面客户端。' }
      const error = await (await import('electron')).shell.openPath(entry.path)
      return error ? { ok: false, error } : { ok: true }
    }
  }
}

export function createNativeCanvasConnections(deps: Dependencies) {
  const locate = deps.locate || locateNativeCanvasClient
  return {
    async openDoubaoAccountSwitcher(): Promise<NativeCanvasLoginResult> {
      try {
        const entry = await locate('doubao')
        if (!entry) return { ok: false, error: '未检测到 Windows 豆包客户端。' }
        // The desktop app owns its account UI. Opening it neither changes the account nor starts a connection probe.
        const error = await (await import('electron')).shell.openPath(entry.path)
        return error ? { ok: false, error: connectionMessage(error) } : { ok: true }
      } catch (error) { return { ok: false, error: connectionMessage(error) } }
    },
    async status(agent: NativeCanvasAgent, verify = false): Promise<NativeCanvasConnectionStatus> {
      let installed = false
      try {
        const entry = await locate(agent)
        if (agent === 'doubao' && !entry && !supportsDoubaoDesktop(process.platform))
          return { installed: false, authState: 'error', message: DOUBAO_DESKTOP_WINDOWS_ONLY }
        installed = !!entry
        let resolvedPath = entry?.path
        if (!verify) {
          const canInstall = isCanvasSetupClient(agent) && (agent !== 'zcode' || supportsZCodeInstall(process.platform, process.arch))
          return { installed, authState: 'unknown', ...(resolvedPath ? { resolvedPath } : {}),
            message: installed ? '已检测到本机客户端，尚未验证登录和连接。' : canInstall ? '可点击安装，在后台下载官方客户端。' : '未检测到可用入口，请先按官方说明安装；安装后重新检测。' }
        }
        // A deliberate verification may also discover a nonstandard desktop install.
        const result = await deps.models(true, agent)
        installed = result.installed
        if (agent === 'codex') resolvedPath = codexClientForCatalog(result) || resolvedPath
        const message = result.message || ''
        if (installed && result.emptyCatalog && !result.models.length) {
          return { installed, authState: 'unknown', modelCount: 0, message, ...(resolvedPath && { resolvedPath }) }
        }
        const needsLogin = /未登录|尚未登录|请先.*登录|需要.*登录|not.?logged|not signed in|unauthenticated|authentication required/i.test(message)
        return { installed, authState: result.loggedIn ? 'verified' : installed ? needsLogin ? 'required' : 'error' : 'unknown',
          ...(resolvedPath ? { resolvedPath } : {}), modelCount: result.models.length,
          message: connectionMessage(new Error(message || (result.loggedIn ? result.models.length ? '连接已验证，可以在画布助手中选择使用。'
            : '账号已验证，但未返回可用模型，请稍后重试。' : installed ? '暂未验证连接，请检查客户端登录与网络后重试。' : '未检测到可用入口，请先按官方说明安装。'))) }
      } catch (error) {
        // Unsupported desktop versions are installed but not compatible; do not mislabel them as missing.
        if (error && typeof error === 'object' && 'installed' in error && error.installed === true) installed = true
        return { installed, authState: 'error', message: connectionMessage(error) }
      }
    },
    async login(agent: NativeCanvasAgent, region?: 'cn' | 'global'): Promise<NativeCanvasLoginResult> {
      try {
        if (!await locate(agent)) return { ok: false, error: agent === 'doubao' && !supportsDoubaoDesktop(process.platform)
          ? DOUBAO_DESKTOP_WINDOWS_ONLY : `未检测到 ${NATIVE_CANVAS_AGENT_NAMES[agent]} 的可用入口，请先按官方说明安装。` }
        const login = deps.login || signIn
        const result = await (region ? login(agent, region) : login(agent))
        return result.ok ? { ok: true } : { ok: false, error: connectionMessage(new Error(result.error || '登录未完成，请重试。')) }
      } catch (error) { return { ok: false, error: connectionMessage(error) } }
    },
  }
}
