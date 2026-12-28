import { isCanvasSetupClient, type CanvasClientSetupState, type CanvasLogoutClient, type CanvasSetupClient, type CanvasSetupSnapshot } from '../../electron/shared/canvasClientSetup'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '@fontsource-variable/inter/wght.css'
import '../../src/i18n'
import { SettingsDialog } from '../../src/workbench/settings/SettingsDialog'
import { ConfirmDialogHost } from '../../src/design/confirmDialog'
import { DEFAULT_NOTIFICATION_SETTINGS } from '../../electron/settings/notificationSettingsContract'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { installLibtvSettingsStub } from './libtv-settings.stub'
import type { NativeCanvasAgent, NativeCanvasConnectionStatus, NativeCanvasTextCompatibility } from '../../electron/shared/nativeCanvas'
import { refreshNativeTextCompatibility } from '../../src/workbench/settings/nativeTextCompatibility'

const params = new URLSearchParams(location.search)
document.documentElement.setAttribute('data-mantine-color-scheme', params.get('theme') || 'dark')
const delay = Number(params.get('delay') || 80)
const fixture = { syncCalls: [] as string[], asyncCalls: [] as string[], writes: [] as string[], runtimeProbes: 0, maxFrameGap: 0, frameTimes: [] as number[], failCatalog: params.has('error'), blocked: params.has('pending'), release: null as null | (() => void) }
const canvasFixture = { calls: [] as Array<{ action: string; agent?: string; verify?: boolean }>, signedIn: new Set<NativeCanvasAgent>(['workbuddy', 'traedesktop']),
  installed: new Set<NativeCanvasAgent>(['workbuddy', 'qoder', 'gemini', 'doubao', 'trae', 'traedesktop']),
  advanceInstall: null as null | (() => void), failNextInstall: false, loginRegion: '',
  codexLabel: 'a***@example.test', holdSwitchLogin: false, releaseSwitchLogin: null as null | (() => void),
  holdVersion: false, failNextVersion: false, releaseVersion: null as null | (() => void),
  updated: new Set<NativeCanvasAgent>(),
  reportLoginFailure: (client: CanvasSetupClient) => publishSetup(client, { loginError: '网页登录未完成' }),
  holdAgent: null as NativeCanvasAgent | null, release: null as null | (() => void), legacyProbes: 0,
  holdCompatibility: false, releaseCompatibility: null as null | (() => void), refreshCompatibility: () => refreshNativeTextCompatibility(true),
  compatibility: { enabled: params.has('compatibility') } as NativeCanvasTextCompatibility,
  broadcastCompatibility: (enabled: boolean, warnings: string[] = []) => { canvasFixture.compatibility = { enabled, warnings }; for (const callback of compatibilityListeners) callback(canvasFixture.compatibility) } }
const compatibilityListeners = new Set<(state: NativeCanvasTextCompatibility) => void>()
const setupListeners = new Set<(value: CanvasSetupSnapshot) => void>()
let setupSnapshot: CanvasSetupSnapshot = { revision: 0, clients: {} }
function publishSetup(client: CanvasSetupClient, patch: CanvasClientSetupState) {
  setupSnapshot = { revision: setupSnapshot.revision + 1, clients: { ...setupSnapshot.clients, [client]: { ...setupSnapshot.clients[client], ...patch } } }
  for (const listener of setupListeners) listener(setupSnapshot)
}
const waitForInstallStep = () => new Promise<void>(resolve => { canvasFixture.advanceInstall = resolve })
Object.assign(window, { canvasAgentFixture: canvasFixture })
Object.assign(window, { settingsFixture: fixture })
let lastFrame = performance.now()
function frame(now: number) { const gap = now - lastFrame; fixture.maxFrameGap = Math.max(fixture.maxFrameGap, gap); fixture.frameTimes.push(gap); lastFrame = now; requestAnimationFrame(frame) }
requestAnimationFrame(frame)
function blocking(name: string) { fixture.syncCalls.push(name); const end = performance.now() + delay; while (performance.now() < end) { /* Simulate synchronous IPC latency. */ } }
const vendors = [
  { key: 'apimart', name: 'APIMart', hasApiKey: true, enabled: true, baseUrlHint: 'https://api.example.test', authType: 'bearer' },
  { key: 'studio', name: '我的模型平台', hasApiKey: true, enabled: true, baseUrlHint: 'https://studio.example.test/v1', authType: 'bearer' },
  { key: 'dreamina', name: '即梦', hasApiKey: true, enabled: true, authType: 'bearer' },
  { key: 'libtv-live', name: 'LibTV', hasApiKey: true, enabled: true, authType: 'bearer' },
]
if (params.has('credentialsMissing')) vendors.filter(v => v.key === 'dreamina' || v.key === 'libtv-live').forEach(v => { v.hasApiKey = false })
const models = Array.from({ length: 240 }, (_, index) => ({ vendorKey: index < 100 ? 'apimart' : 'studio', modelKey: `model-${index}`, labelZh: `创作模型 ${index + 1}`, kind: index % 3 === 0 ? 'text' : index % 3 === 1 ? 'image' : 'video', enabled: true }))
const mcp = { tokenReady: true, rpcRunning: true, server: { command: 'oxlyc', args: [] }, clients: { claude: { installed: false, configPath: '', snippet: '' }, codex: { installed: false, configPath: '', snippet: '' }, cursor: { installed: false, configPath: '', snippet: '' } } }
async function catalogRead() {
  fixture.asyncCalls.push('snapshot')
  if (fixture.blocked) await new Promise<void>(resolve => { fixture.release = resolve })
  else await new Promise(resolve => setTimeout(resolve, delay * 4))
  if (fixture.failCatalog) throw new Error('目录读取失败（测试）')
  return { vendors, models, mappings: [] }
}
const choices = [{ vendorKey: 'studio', modelKey: 'model-100', label: '我的平台 · 主力文本模型', available: true }, { vendorKey: 'apimart', modelKey: 'model-0', label: 'APIMart · 备用文本模型', available: true }]
let selected = choices[0]
if (params.has('retired')) { selected = { vendorKey: 'qoder-agent', modelKey: 'qoder-agent', label: 'Qoder 旧文本转接', available: true }; choices.push(selected) }
let notificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS }
const collaborationSettings = { a2aEnabled: false, sessionSearchEnabled: params.has('legacySearch') }
const crewRoles = [
  { id: 'director', name: '导演', wikiReadEnabled: false, wikiHasContent: params.has('wiki') },
  { id: 'editor', name: '剪辑师', wikiReadEnabled: params.has('legacyWiki'), wikiHasContent: false },
].map(role => ({ ...role, defaultsAvailable: true, apiMode: 'general', hasCustomApi: false }))
const screenshot = { enabled: false, registered: false, accelerator: 'Alt+Shift+Q', screenAccess: 'granted' }
const selection = () => ({ choices, selected: { vendorKey: selected.vendorKey, modelKey: selected.modelKey }, effective: { vendorKey: selected.vendorKey, modelKey: selected.modelKey } })
const syncWrite = (key: string) => { fixture.writes.push(key); blocking('credential-write'); return {} }
window.oxlycDesktop = {
  platform: 'win32',
  screenshot: {
    get: async () => ({ ...screenshot }),
    set: async (patch: { enabled: boolean; accelerator: string }) =>
      ({ ...Object.assign(screenshot, patch, { registered: patch.enabled }) }),
  },
  assets: { getAutoSavePrefs: async () => ({ enabled: true, dir: 'D:/创作素材' }), setAutoSavePrefs: async (value: unknown) => value, pickSaveDir: async () => ({ dir: 'D:/新目录' }) },
  modelCatalog: {
    listModels: () => { blocking('models'); return models }, listVendors: () => { blocking('vendors'); return vendors },
    listMappings: () => { blocking('mappings'); return [] }, health: () => ({ ok: true, counts: {}, issues: [] }),
    settingsSnapshot: catalogRead,
    setModelsEnabledAsync: async (changes: Array<{ vendorKey: string; modelKey: string; enabled: boolean }>) => {
      for (const change of changes) {
        const model = models.find(item => item.vendorKey === change.vendorKey && item.modelKey === change.modelKey)
        if (model) model.enabled = change.enabled
      }
      fixture.asyncCalls.push('models:set-enabled')
      return changes
    },
    upsertVendorApiKey: (key: string) => syncWrite(key), clearVendorApiKey: (key: string) => syncWrite(key),
    upsertVendorApiKeyAsync: async (key: string) => { fixture.writes.push(key); const vendor = vendors.find(v => v.key === key); if (vendor) vendor.hasApiKey = true; return {} }, clearVendorApiKeyAsync: async (key: string) => { fixture.writes.push(key); const vendor = vendors.find(v => v.key === key); if (vendor) vendor.hasApiKey = false; return {} },
    upsertModel: (value: { vendorKey: string; modelKey: string; enabled: boolean }) => { const model = models.find(item => item.vendorKey === value.vendorKey && item.modelKey === value.modelKey); if (model) model.enabled = value.enabled; return model },
    listModelsAsync: async () => models, listVendorsAsync: async () => vendors, healthAsync: async () => ({ ok: true, counts: {}, issues: [] }),
  },
  capability: { mcpInfo: () => { blocking('mcp'); return mcp }, mcpInfoAsync: async () => { fixture.asyncCalls.push('mcp'); await new Promise(resolve => setTimeout(resolve, delay)); return mcp } },
  roleProfiles: {
    textApis: async () => { fixture.asyncCalls.push('textApis'); return selection() },
    setDefaultTextApi: async (ref: { vendorKey: string }) => { fixture.writes.push('textApi:' + ref.vendorKey); selected = choices.find(item => item.vendorKey === ref.vendorKey)!; return selection() },
    maintenance: async (project: string) => {
      fixture.asyncCalls.push('maintenance:' + project)
      return { ok: true, roles: crewRoles.map(role => ({ ...role })) }
    },
    saveSettings: async (project: string, roleId: string, patch: { wikiReadEnabled: boolean }) => {
      fixture.writes.push(`role:${project}:${roleId}:${JSON.stringify(patch)}`)
      Object.assign(crewRoles.find(role => role.id === roleId)!, patch)
      return { ok: true, settings: { ...patch } }
    },
    restoreDefaults: async (project: string, roleId: string) => {
      fixture.writes.push(`restore:${project}:${roleId}`)
      return { ok: true, backupPath: 'fixture-backup', projectBackupPath: 'fixture-project-backup' }
    },
  },
  nativeCanvas: {
    textCompatibility: async () => {
      const value = canvasFixture.compatibility
      if (canvasFixture.holdCompatibility) await new Promise<void>(resolve => { canvasFixture.releaseCompatibility = () => { canvasFixture.holdCompatibility = false; resolve() } })
      return value
    },
    setTextCompatibility: async (enabled: boolean) => { fixture.writes.push('compatibility:' + enabled); canvasFixture.broadcastCompatibility(enabled, enabled ? ['Qoder 恢复失败（隔离测试），其他账号仍可配置。'] : []); return canvasFixture.compatibility },
    onTextCompatibilityChanged: (callback: (state: NativeCanvasTextCompatibility) => void) => { compatibilityListeners.add(callback); return () => compatibilityListeners.delete(callback) },
    clientSetup: async () => setupSnapshot,
    onClientSetupChanged: (callback: (value: CanvasSetupSnapshot) => void) => { setupListeners.add(callback); return () => setupListeners.delete(callback) },
    refreshClients: async (client?: CanvasSetupClient) => {
      if (!client) return publishSetup('workbuddy', { installed: true, version: '1.0.0', latestVersion: '1.1.0', updateAvailable: true })
      canvasFixture.calls.push({ action: 'version', agent: client })
      publishSetup(client, { checking: true, error: undefined, latestVersion: undefined, updateAvailable: false })
      if (canvasFixture.holdVersion) await new Promise<void>(resolve => { canvasFixture.releaseVersion = () => { canvasFixture.holdVersion = false; resolve() } })
      const updateAvailable = ['codex', 'gemini', 'zcode'].includes(client) && !canvasFixture.updated.has(client)
      const version = updateAvailable ? '1.0.0' : '1.1.0'
      if (canvasFixture.failNextVersion) {
        canvasFixture.failNextVersion = false
        return publishSetup(client, { checking: false, version, error: '版本查询超时' })
      }
      publishSetup(client, { installed: true, checking: false, version, latestVersion: '1.1.0', updateAvailable })
    },
    installClient: async (client: CanvasSetupClient, action: 'install' | 'update') => {
      canvasFixture.calls.push({ action, agent: client })
      publishSetup(client, { progress: { phase: 'waiting' }, error: undefined })
      await waitForInstallStep()
      publishSetup(client, { progress: { phase: 'downloading', bytes: 50, total: 100 } })
      await waitForInstallStep()
      if (canvasFixture.failNextInstall) {
        canvasFixture.failNextInstall = false
        publishSetup(client, { progress: undefined, error: '下载超时，请检查网络。' })
        return
      }
      if (client === 'zcode') {
        publishSetup(client, { progress: { phase: 'verifying' } })
        await waitForInstallStep()
      }
      publishSetup(client, { progress: { phase: 'installing' } })
      await waitForInstallStep()
      canvasFixture.installed.add(client)
      if (action === 'update') canvasFixture.updated.add(client)
      publishSetup(client, { installed: true, version: '1.1.0', updateAvailable: false, progress: undefined,
        changed: { revision: setupSnapshot.revision + 1, action } })
    },
    connectionStatus: async (agent: NativeCanvasAgent, verify = false): Promise<NativeCanvasConnectionStatus> => {
      canvasFixture.calls.push({ action: 'status', agent, verify })
      if (verify && canvasFixture.holdAgent === agent) await new Promise<void>(resolve => { canvasFixture.release = resolve })
      const installed = canvasFixture.installed.has(agent)
      const resolvedPath = `C:/Fixtures/${agent}/${canvasFixture.updated.has(agent) ? 'updated/' : ''}client.exe`
      if (!installed || !verify) return { installed, authState: 'unknown', message: '', ...(installed ? { resolvedPath } : {}) }
      if (agent === 'gemini') return { installed, authState: 'error', message: '连接验证失败（隔离测试）' }
      if (agent === 'trae') return { installed, authState: 'verified', modelCount: 0, message: '已登录，但模型列表暂不可用（隔离测试）' }
      return { installed, resolvedPath, authState: canvasFixture.signedIn.has(agent) ? 'verified' : 'required', modelCount: canvasFixture.signedIn.has(agent) ? 3 : 0, message: '' }
    },
    accountInfo: async (agent: NativeCanvasAgent) => {
      canvasFixture.calls.push({ action: 'accountInfo', agent })
      return agent === 'codex' && canvasFixture.signedIn.has(agent)
        ? { canLogout: true, label: canvasFixture.codexLabel } : { canLogout: false }
    },
    logout: async (agent: CanvasLogoutClient, action: 'logout' | 'switch') => {
      canvasFixture.calls.push({ action, agent })
      publishSetup(agent, { signingOut: true })
      canvasFixture.signedIn.delete(agent)
      publishSetup(agent, { loginError: undefined, changed: { revision: setupSnapshot.revision + 1, action: 'logout' } })
      publishSetup(agent, { signingOut: false })
      if (action === 'switch') {
        publishSetup(agent, { signingIn: true })
        if (canvasFixture.holdSwitchLogin) await new Promise<void>(resolve => {
          canvasFixture.releaseSwitchLogin = () => { canvasFixture.holdSwitchLogin = false; resolve() }
        })
        canvasFixture.codexLabel = 'b***@example.test'
        canvasFixture.signedIn.add(agent)
        publishSetup(agent, { installed: true, changed: { revision: setupSnapshot.revision + 1, action: 'login' } })
        publishSetup(agent, { signingIn: false })
      }
      return { ok: true, signedOut: true }
    },
    login: async (agent: NativeCanvasAgent, region?: string) => {
      canvasFixture.calls.push({ action: 'login', agent })
      canvasFixture.signedIn.add(agent)
      canvasFixture.loginRegion = region || ''
      if (isCanvasSetupClient(agent) && agent !== 'zcode') publishSetup(agent, { loginError: undefined, changed: { revision: setupSnapshot.revision + 1, action: 'login' } })
      return { ok: true }
    },
    models: async () => { throw new Error('Settings must not discover canvas models automatically') },
  },
  nativeAccountNetwork: { get: async () => ({ followGlobalProxy: false }), set: async (provider: string, followGlobalProxy: boolean) => { fixture.writes.push('network:' + provider); return { followGlobalProxy } } },
  nativeMedia: { status: async (provider: string) => { canvasFixture.calls.push({ action: 'media', agent: provider }); return { capabilities: [] } } },
  dreamina: { status: async () => ({ installed: true, loggedIn: true }) },
  libtv: { status: async () => ({ installed: true, loggedIn: true }) },
  agentRuntime: { probe: async () => { fixture.runtimeProbes++; await new Promise(resolve => setTimeout(resolve, delay * 10)); return { status: 'ready', version: '1.0', issues: [], features: { sessionContinuity: true, runSteer: true, toolProgressEvents: true, browserControl: true } } }, onUpdateEvent: () => () => {}, checkUpdate: async () => ({ available: false, currentVersion: '1.0', latestVersion: '1.0', currentSha: '', latestSha: '', source: 'git' }) },
  qoderAgent: { status: async () => { canvasFixture.legacyProbes++; return { installed: true, loggedIn: false, enabled: false, running: false, models: ['Auto'], model: 'Auto' } }, setEnabled: async () => ({ ok: true }), configure: async () => ({ ok: true }), login: async () => ({ ok: true }) },
  settings: { collaboration: {
    get: async () => ({ ...collaborationSettings }),
    set: async (patch: import('../../electron/settings/collaborationSettings').CollaborationSettingsPatch) =>
      ({ ...Object.assign(collaborationSettings, patch) }),
  }, notifications: { get: async () => notificationSettings, set: async (value: typeof notificationSettings) => (notificationSettings = value) }, projectLocation: { get: async () => ({ ok: true, location: { path: 'D:/我的项目', source: 'default' } }) } },
} as unknown as DesktopBridge
if (params.has('libtv')) installLibtvSettingsStub(window.oxlycDesktop!, params.has('disconnected'))
if (params.has('showcase')) {
  for (const id of ['workbuddy', 'codex', 'antigravity'] as const) {
    const status = { installed: true, loggedIn: true, enabled: true, running: true, models: ['auto', 'creative-model'], model: 'auto', reasoningEfforts: ['low', 'medium', 'high'], reasoningEffort: 'medium' }
    Object.assign(window.oxlycDesktop!, { [`${id}Agent`]: { status: async () => { canvasFixture.legacyProbes++; return status }, models: async () => ({ ok: true, status }), configure: async (patch: unknown) => ({ ok: true, status: Object.assign(status, patch) }), setEnabled: async (enabled: boolean) => ({ ok: true, status: Object.assign(status, { enabled }) }) } })
  }
}
function App() {
  const [open, setOpen] = React.useState(true)
  return <MantineProvider forceColorScheme={params.get('theme') === 'light' ? 'light' : 'dark'}><div className="min-h-screen bg-oxlyc-bg p-6 text-oxlyc-ink"><button onClick={() => setOpen(true)}>打开设置</button>
    {open ? <SettingsDialog initialTab={params.has('roles') ? 'roles' : params.has('presets') ? 'presets' : params.has('libtv') ? 'libtv' : params.has('models') ? 'models' : params.has('ai') ? 'ai' : 'file'} onClose={() => setOpen(false)} /> : null}
    <ConfirmDialogHost />
  </div></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
