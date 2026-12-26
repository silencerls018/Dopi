import { webUtils, type IpcRenderer } from 'electron'
import type { NativeCanvasBridge, NativeCanvasEvent } from '../../shared/nativeCanvas'

// The renderer cannot grant itself confirmation by passing a flag. Capture
// the actual button in the isolated world before React handles the click.
function confirmedLogout(ipc: Pick<IpcRenderer, 'invoke'>): NonNullable<NativeCanvasBridge['logout']> {
  let click: { event: MouseEvent; agent?: string; action?: string; region?: string } | undefined
  if (typeof window !== 'undefined') window.addEventListener('click', event => {
    click = undefined
    if (!event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return
    const button = event.target.closest<HTMLButtonElement>('button[data-account-confirm][data-account-agent]:enabled')
    if (!button || button.type !== 'button') return
    const { accountAgent, accountConfirm, accountRegion } = button.dataset
    click = { event, agent: accountAgent, action: accountConfirm, region: accountRegion }
  }, true)
  return async (agent, action, region) => {
    const current = click
    click = undefined
    // eventPhase returns to NONE immediately after dispatch. Never accept a
    // delayed call, a second call or a request for a different account action.
    if (!current?.event.isTrusted || !current.event.eventPhase || current.agent !== agent ||
      current.action !== action || current.region !== region) return { ok: false, cancelled: true }
    return ipc.invoke('oxlyc:native-canvas:logout', agent, action, region)
  }
}

export function createNativeCanvasBridge(ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>): NativeCanvasBridge {
  return {
    directApi: true,
    reserveTurn: scope => ipc.invoke('oxlyc:native-canvas:reserve-turn', scope),
    usage: () => ipc.invoke('oxlyc:native-canvas:usage'),
    textCompatibility: () => ipc.invoke('oxlyc:native-canvas:text-compatibility'),
    setTextCompatibility: enabled => ipc.invoke('oxlyc:native-canvas:set-text-compatibility', enabled),
    onTextCompatibilityChanged: callback => {
      const listener = (_event: unknown, state: Parameters<typeof callback>[0]) => callback(state)
      ipc.on('oxlyc:native-canvas:text-compatibility-changed', listener)
      return () => { ipc.removeListener('oxlyc:native-canvas:text-compatibility-changed', listener) }
    },
    connectionStatus: (agent, verify = false) => ipc.invoke('oxlyc:native-canvas:connection-status', agent, verify),
    openDoubaoAccountSwitcher: () => ipc.invoke('oxlyc:native-canvas:open-doubao-account-switcher'),
    openZCodeWorkspace: () => ipc.invoke('oxlyc:native-canvas:open-zcode-workspace'),
    verifyDoubaoChatAccount: (projectId, canvasId, threadId, accountKey) =>
      ipc.invoke('oxlyc:native-canvas:verify-doubao-chat-account', projectId, canvasId, threadId, accountKey),
    clientSetup: () => ipc.invoke('oxlyc:native-canvas:client-setup'),
    clientPath: (agent, action) => ipc.invoke('oxlyc:native-canvas:client-path', agent, action),
    refreshClients: client => client === undefined ? ipc.invoke('oxlyc:native-canvas:refresh-clients')
      : ipc.invoke('oxlyc:native-canvas:refresh-clients', client),
    installClient: (agent, action) => ipc.invoke('oxlyc:native-canvas:install-client', agent, action),
    onClientSetupChanged: callback => {
      const listener = (_event: unknown, state: Parameters<typeof callback>[0]) => callback(state)
      ipc.on('oxlyc:native-canvas:client-setup-changed', listener)
      return () => { ipc.removeListener('oxlyc:native-canvas:client-setup-changed', listener) }
    },
    login: (agent, region) => region ? ipc.invoke('oxlyc:native-canvas:login', agent, region) : ipc.invoke('oxlyc:native-canvas:login', agent),
    accountInfo: agent => ipc.invoke('oxlyc:native-canvas:account-info', agent),
    logout: confirmedLogout(ipc),
    models: (agent, force = false) => ipc.invoke('oxlyc:native-canvas:models', agent, force),
    skills: () => ipc.invoke('oxlyc:native-canvas:skills'),
    prepareSkillFolder: async (folder, projectId) => {
      // Only a genuine OS-backed File carries a path. Never take a path string
      // from the page or expose the resolved path to it.
      const directory = webUtils.getPathForFile(folder)
      if (!directory) return { ok: false, error: '请从本机拖入包含 SKILL.md 的文件夹。' }
      return ipc.invoke('oxlyc:native-canvas:prepare-skill-folder', projectId, directory)
    },
    importSkill: kind => ipc.invoke('oxlyc:native-canvas:import-skill', kind),
    renameSkill: (id, displayName) => ipc.invoke('oxlyc:native-canvas:rename-skill', id, displayName),
    deleteSkill: id => ipc.invoke('oxlyc:native-canvas:delete-skill', id),
    start: input => ipc.invoke('oxlyc:native-canvas:start', input),
    cancel: (sessionId, waitForRelease) => ipc.invoke('oxlyc:native-canvas:cancel', { sessionId, ...(waitForRelease && { waitForRelease }) }),
    steer: (sessionId, messageId, text, mode) => ipc.invoke('oxlyc:native-canvas:steer', { sessionId, messageId, text, ...(mode && { mode }) }),
    approve: (sessionId, approvalId, approved) => ipc.invoke('oxlyc:native-canvas:approve', { sessionId, approvalId, approved }),
    onEvent: (sessionId, callback) => {
      const listener = (_event: unknown, payload: { sessionId: string; event: NativeCanvasEvent }) => {
        if (payload.sessionId === sessionId) callback(payload.event)
      }
      ipc.on('oxlyc:native-canvas:event', listener)
      return () => { ipc.removeListener('oxlyc:native-canvas:event', listener) }
    },
  }
}
