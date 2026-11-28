import { uiText } from '../i18n/uiText'
import { ipcMain } from 'electron'
import { libtvMcpCancelLogin, libtvMcpLoginStart, libtvMcpLogout, libtvMcpStatus } from './libtvMcpAuth'
import { setLibtvMcpEnabled } from './libtvMcpStore'
import { syncLibtvMcpProfiles } from './libtvMcpProfiles'

export function registerLibtvMcpIpc(): void {
  ipcMain.handle('oxlyc:libtv-mcp:status', async () => {
    const status = await libtvMcpStatus()
    // Also retire stale enabled registrations after SDK token invalidation.
    if (status.authorized || status.enabled) {
      try { syncLibtvMcpProfiles() }
      catch { return { ...status, connected: false, message: uiText('couldNotSynchronizeAgentConfigurationRestartTheApp') } }
    }
    return status
  })
  ipcMain.handle('oxlyc:libtv-mcp:login', async () => {
    const result = await libtvMcpLoginStart()
    if (result.ok) {
      try { syncLibtvMcpProfiles() }
      catch { return { ok: false, message: uiText('libtvMcpIsAuthorizedButAgentConfigurationSync') } }
    }
    return result
  })
  ipcMain.handle('oxlyc:libtv-mcp:cancel-login', () => libtvMcpCancelLogin())
  ipcMain.handle('oxlyc:libtv-mcp:set-enabled', (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') throw new Error('Invalid LibTV MCP enabled state')
    setLibtvMcpEnabled(enabled)
    syncLibtvMcpProfiles()
  })
  ipcMain.handle('oxlyc:libtv-mcp:logout', () => {
    libtvMcpLogout()
    syncLibtvMcpProfiles()
  })
}
