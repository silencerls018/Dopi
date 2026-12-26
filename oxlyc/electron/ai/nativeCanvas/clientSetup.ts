import { CANVAS_SETUP_CLIENTS, supportsCanvasClientUpdate, supportsZCodeInstall, type CanvasClientSetupState, type CanvasLogoutClient, type CanvasSetupClient, type CanvasSetupSnapshot, type ClientInstallProgress } from '../../shared/canvasClientSetup'
import { installOfficialNativeCli, readNativeCliVersion } from '../nativeCliInstall'
import { hasCanvasCliUpdate, latestCanvasCliVersion } from '../nativeCliRelease'
import { uiText } from '../../i18n/uiText'
import { supportsWindowsClientPath } from '../../shared/nativeCanvas'

/** Use exactly the entry the canvas will launch, including the selected Node runtime for script clients. */
export async function resolveCanvasSetupEntry(client: CanvasSetupClient, passive = false): Promise<{ hostExe: string; runtimeScript?: string } | null> {
  if (client === 'zcode') {
    const entry = await (await import('./zcodeInstallation')).discoverZCodeInstallation()
    return entry && { hostExe: entry.desktopPath }
  }
  if (client === 'doubaocli') {
    const hostExe = await (await import('../doubaoCli/discovery')).discoverDoubaoCli()
    return hostExe ? { hostExe } : null
  }
  if (client === 'codex') return (await import('../codexAgent/service')).discoverCodexAgentEntry(!passive, passive)
  if (client === 'workbuddy') return (await import('../workbuddyAgent/service')).discoverConfiguredWorkBuddyEntry()
  if (client === 'qoder') return (await import('../qoderAgent/service')).discoverConfiguredQoderEntry()
  if (client === 'gemini') return (await import('../antigravityAgent/workerLaunch')).resolveAntigravityAgentEntry()
  if (client === 'trae') return (await import('./traeAcp')).discoverTraeCanvasEntry()
  const entry = (await import('./minimaxAcp')).resolveMiniMaxCanvasEntry()
  return entry && { hostExe: entry.executable, runtimeScript: entry.args[0] }
}

async function checkInstallLocation(client: CanvasSetupClient, updating = false) {
  let explicit: string | undefined
  if (process.platform === 'win32' && (client === 'doubaocli' || client === 'zcode' || client === 'trae')) {
    explicit = (await import('../clientDiscovery/clientPaths')).readClientPath(client)
  }
  if (client === 'codex') explicit = process.env.CODEX_BIN
  if (client === 'zcode') explicit ||= process.env.OXLYC_ZCODE_DESKTOP_PATH?.trim()
  if (client === 'minimax') explicit = process.env.OXLYC_MINIMAX_CLI
  if (client === 'qoder') explicit = (await import('../qoderAgent/service')).readQoderAgentSettings().executablePath
  if (client === 'gemini') explicit = process.env.AGY_BIN
  if (client === 'trae') explicit ||= process.env.OXLYC_TRAE_CLI_PATH
  if (client === 'workbuddy') {
    explicit = (await import('../workbuddyAgent/service')).readWorkBuddySettings().executablePath
    if ((await import('../workbuddyAgent/installationDiscovery')).isLegacyWorkBuddySelection(explicit)) explicit = ''
  }
  if (explicit?.trim()) throw new Error(updating ? '当前使用指定的客户端路径，请通过原安装渠道更新，或恢复自动检测后再试。' : '指定的客户端路径不可用，请恢复自动检测或选择有效位置后重试。')
}

type Dependencies = {
  locate: typeof resolveCanvasSetupEntry
  readVersion: (entry: { hostExe: string; runtimeScript?: string }, client: CanvasSetupClient) => Promise<string>
  latest: (client: CanvasSetupClient) => Promise<string>
  updateAgy: (hostExe: string) => Promise<void>
  install: (client: CanvasSetupClient, report: (progress: ClientInstallProgress) => void) => Promise<void>
  checkLocation: typeof checkInstallLocation
}
const defaults: Dependencies = { locate: resolveCanvasSetupEntry,
  readVersion: async (entry, client) => {
    if (client === 'zcode') return (await import('./zcodeInstaller')).installedZCodeVersion(entry.hostExe)
    return readNativeCliVersion(entry, client === 'gemini' ? 'antigravity' : client)
  },
  latest: async client => {
    if (client === 'gemini') return (await import('../antigravityAgent/cliUpdate')).latestAgyVersion()
    if (client === 'zcode') return (await import('./zcodeInstaller')).latestZCodeVersion()
    return latestCanvasCliVersion(client)
  },
  updateAgy: async hostExe => (await import('../antigravityAgent/cliUpdate')).updateAgyCli(hostExe),
  install: async (client, report) => {
    if (client === 'zcode') await (await import('./zcodeInstaller')).installZCodeDesktop(report)
    else await installOfficialNativeCli(client === 'gemini' ? 'antigravity' : client, report)
    if (process.platform === 'win32' && supportsWindowsClientPath(client)) {
      await (await import('../clientDiscovery/windowsClients')).discoverWindowsClientPaths(client, true)
    }
  },
  checkLocation: checkInstallLocation }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

/** Main-process jobs outlive settings panels. A version scan never probes an account or touches a canvas session. */
export function createCanvasClientSetup(notify: (value: CanvasSetupSnapshot) => void, deps = defaults) {
  let snapshot: CanvasSetupSnapshot = { revision: 0, clients: {} }
  const checks = new Map<CanvasSetupClient, Promise<void>>()
  const pathRevisions = new Map<CanvasSetupClient, number>()
  const jobs = new Map<CanvasSetupClient, Promise<void>>()
  const patch = (client: CanvasSetupClient, change: Partial<CanvasClientSetupState>) => {
    snapshot = { revision: snapshot.revision + 1, clients: { ...snapshot.clients, [client]: { ...snapshot.clients[client], ...change } } }
    notify(snapshot)
  }
  const check = (client: CanvasSetupClient) => {
    if (jobs.has(client) || snapshot.clients[client]?.signingIn || snapshot.clients[client]?.signingOut) return Promise.resolve()
    const active = checks.get(client)
    if (active) return active
    const revision = pathRevisions.get(client)
    const stale = () => revision !== pathRevisions.get(client)
    patch(client, { checking: true, error: undefined, updateAvailable: false, latestVersion: undefined })
    const pending = (async () => {
      const entry = await deps.locate(client)
      if (stale()) return
      if (!entry) {
        patch(client, { installed: false, version: undefined, loginError: undefined })
        return
      }
      patch(client, { installed: true, version: undefined })
      // ZCode manages its own updates. Running its GUI with --version would open it.
      if (client === 'zcode' && !supportsZCodeInstall(process.platform, process.arch)) return
      const version = await deps.readVersion(entry, client)
      if (stale()) return
      patch(client, { version })
      const latestVersion = await deps.latest(client)
      if (stale()) return
      patch(client, { latestVersion, updateAvailable: hasCanvasCliUpdate(version, latestVersion) })
    })().catch(error => { if (!stale()) patch(client, { error: errorText(error) }) }).finally(() => {
      if (stale()) return
      checks.delete(client)
      patch(client, { checking: false })
    })
    checks.set(client, pending)
    return pending
  }
  return {
    snapshot: () => snapshot,
    pathChanged(client: CanvasSetupClient, installed: boolean) {
      pathRevisions.set(client, (pathRevisions.get(client) ?? 0) + 1)
      checks.delete(client)
      patch(client, { installed, version: undefined, updateAvailable: false, latestVersion: undefined,
        checking: false, error: undefined, loginError: undefined, changed: undefined })
    },
    refresh: async (client?: CanvasSetupClient) => {
      if (client) return check(client)
      await Promise.all(CANVAS_SETUP_CLIENTS.map(check))
    },
    async logout(client: CanvasLogoutClient, signOut: () => Promise<{ ok: boolean; error?: string }>) {
      if (jobs.has(client) || snapshot.clients[client]?.signingIn || snapshot.clients[client]?.signingOut) {
        return { ok: false, error: uiText('canvasAccountWaitForTask') }
      }
      patch(client, { signingOut: true })
      try {
        const result = await signOut()
        if (result.ok) patch(client, { loginError: undefined, changed: { revision: snapshot.revision + 1, action: 'logout' } })
        return result
      } finally { patch(client, { signingOut: false }) }
    },
    async login(client: CanvasSetupClient, signIn: () => Promise<{ ok: boolean; error?: string }>) {
      if (snapshot.clients[client]?.signingOut) return { ok: false, error: uiText('canvasAccountWait') }
      if (jobs.has(client)) return { ok: false, error: '请等待客户端安装完成。' }
      patch(client, { signingIn: true, error: undefined, loginError: undefined })
      try {
        const result = await signIn()
        // Opening ZCode only hands off to its settings. Recheck models when the user returns.
        if (result.ok && client === 'zcode') patch(client, { installed: true })
        else if (result.ok) patch(client, { installed: true, changed: { revision: snapshot.revision + 1, action: 'login' } })
        else patch(client, { loginError: result.error || '登录未完成，请重试。' })
        return result
      } catch (reason) {
        const error = errorText(reason)
        patch(client, { loginError: error })
        return { ok: false, error }
      } finally { patch(client, { signingIn: false }) }
    },
    run(client: CanvasSetupClient, action: 'install' | 'update') {
      if (action === 'update' && !supportsCanvasClientUpdate(client)) return Promise.reject(new Error('此客户端由官方应用管理更新。'))
      const active = jobs.get(client)
      if (active) return active
      if (snapshot.clients[client]?.signingIn || snapshot.clients[client]?.signingOut) return Promise.reject(new Error(uiText('canvasAccountWait')))
      const checkInFlight = checks.get(client)
      patch(client, { progress: { phase: 'waiting' }, error: undefined })
      const job = (async () => {
        await checkInFlight
        const entry = await deps.locate(client)
        let target: string | undefined
        if (entry) {
          if (client === 'zcode') {
            patch(client, { installed: true, changed: { revision: snapshot.revision + 1, action } })
            return
          }
          const version = await deps.readVersion(entry, client)
          patch(client, { installed: true, version })
          if (action === 'install') {
            patch(client, { changed: { revision: snapshot.revision + 1, action } })
            return
          }
          target = await deps.latest(client)
          const updateAvailable = hasCanvasCliUpdate(version, target)
          patch(client, { latestVersion: target, updateAvailable })
          if (!updateAvailable) return
          await deps.checkLocation(client, true)
        } else {
          patch(client, { installed: false, version: undefined, updateAvailable: false, loginError: undefined })
          if (action === 'update') throw new Error('客户端已移除，请点击安装。')
        }
        if (!entry) await deps.checkLocation(client)
        if (client === 'gemini' && action === 'update' && entry) {
          patch(client, { progress: { phase: 'installing' } })
          await deps.updateAgy(entry.hostExe)
        } else await deps.install(client, progress => patch(client, { progress }))
        const installed = await deps.locate(client)
        if (!installed) throw new Error('官方安装器已退出，但画布还未找到客户端。请重试或查看官方安装说明。')
        if (client !== 'zcode') {
          const version = await deps.readVersion(installed, client)
          patch(client, { installed: true, version })
          if (target && hasCanvasCliUpdate(version, target)) throw new Error(`画布当前使用的版本仍为 ${version}。请检查客户端的安装位置后重试。`)
        }
        patch(client, { installed: true, updateAvailable: false, error: undefined, changed: { revision: snapshot.revision + 1, action } })
      })().catch(error => patch(client, { error: errorText(error) })).finally(() => {
        jobs.delete(client)
        patch(client, { progress: undefined })
      })
      jobs.set(client, job)
      return job
    },
  }
}
