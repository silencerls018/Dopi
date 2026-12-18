import { webUtils, type IpcRenderer } from 'electron'
import type { NativeCanvasBridge, NativeCanvasEvent } from '../../shared/nativeCanvas'

export function createNativeCanvasBridge(ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>): NativeCanvasBridge {
  return {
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
    refreshClients: client => client === undefined ? ipc.invoke('oxlyc:native-canvas:refresh-clients')
      : ipc.invoke('oxlyc:native-canvas:refresh-clients', client),
    installClient: (agent, action) => ipc.invoke('oxlyc:native-canvas:install-client', agent, action),
    onClientSetupChanged: callback => {
      const listener = (_event: unknown, state: Parameters<typeof callback>[0]) => callback(state)
      ipc.on('oxlyc:native-canvas:client-setup-changed', listener)
      return () => { ipc.removeListener('oxlyc:native-canvas:client-setup-changed', listener) }
    },
    login: (agent, region) => region ? ipc.invoke('oxlyc:native-canvas:login', agent, region) : ipc.invoke('oxlyc:native-canvas:login', agent),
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
