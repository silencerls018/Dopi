import type { IpcRenderer } from 'electron'
import type { NativeCanvasBridge, NativeCanvasEvent } from '../../shared/nativeCanvas'

export function createNativeCanvasBridge(ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>): NativeCanvasBridge {
  return {
    usage: () => ipc.invoke('oxlyc:native-canvas:usage'),
    textCompatibility: () => ipc.invoke('oxlyc:native-canvas:text-compatibility'),
    setTextCompatibility: enabled => ipc.invoke('oxlyc:native-canvas:set-text-compatibility', enabled),
    onTextCompatibilityChanged: callback => {
      const listener = (_event: unknown, state: Parameters<typeof callback>[0]) => callback(state)
      ipc.on('oxlyc:native-canvas:text-compatibility-changed', listener)
      return () => { ipc.removeListener('oxlyc:native-canvas:text-compatibility-changed', listener) }
    },
    connectionStatus: (agent, verify = false) => ipc.invoke('oxlyc:native-canvas:connection-status', agent, verify),
    clientSetup: () => ipc.invoke('oxlyc:native-canvas:client-setup'),
    refreshClients: () => ipc.invoke('oxlyc:native-canvas:refresh-clients'),
    installClient: (agent, action) => ipc.invoke('oxlyc:native-canvas:install-client', agent, action),
    onClientSetupChanged: callback => {
      const listener = (_event: unknown, state: Parameters<typeof callback>[0]) => callback(state)
      ipc.on('oxlyc:native-canvas:client-setup-changed', listener)
      return () => { ipc.removeListener('oxlyc:native-canvas:client-setup-changed', listener) }
    },
    login: (agent, region) => region ? ipc.invoke('oxlyc:native-canvas:login', agent, region) : ipc.invoke('oxlyc:native-canvas:login', agent),
    models: (agent, force = false) => ipc.invoke('oxlyc:native-canvas:models', agent, force),
    skills: () => ipc.invoke('oxlyc:native-canvas:skills'),
    importSkill: kind => ipc.invoke('oxlyc:native-canvas:import-skill', kind),
    deleteSkill: id => ipc.invoke('oxlyc:native-canvas:delete-skill', id),
    start: input => ipc.invoke('oxlyc:native-canvas:start', input),
    cancel: sessionId => ipc.invoke('oxlyc:native-canvas:cancel', { sessionId }),
    steer: (sessionId, messageId, text) => ipc.invoke('oxlyc:native-canvas:steer', { sessionId, messageId, text }),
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
