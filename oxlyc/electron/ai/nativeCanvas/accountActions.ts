import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { getUiTextLocale, uiText } from '../../i18n/uiText'
import { getMainWindow } from '../../mainWindowRegistry'
import { isCanvasLogoutClient, isCanvasSetupClient } from '../../shared/canvasClientSetup'
import { isNativeCanvasAgent, type CanvasLogoutResult, type NativeCanvasAgent } from '../../shared/nativeCanvas'
import type { createCanvasClientSetup } from './clientSetup'
import type { createNativeCanvasConnections } from './connections'
import { accountChanging, beginAccountChange } from './usage'
import { nativeAccountGuard } from '../nativeAccountGuard'

function owner(event: IpcMainInvokeEvent) {
  const win = getMainWindow()
  return win && !event.sender.isDestroyed() && win.webContents === event.sender &&
    event.senderFrame && event.senderFrame === event.sender.mainFrame ? win : null
}

export function registerCanvasAccounts(setup: ReturnType<typeof createCanvasClientSetup>,
  connections: ReturnType<typeof createNativeCanvasConnections>, invalidate: (agent: NativeCanvasAgent) => void,
  currentLabel?: (agent: NativeCanvasAgent) => string | undefined) {
  const logins = new Map<NativeCanvasAgent, ReturnType<typeof connections.login>>()
  const login = (agent: unknown, region?: unknown) => {
    if (!isNativeCanvasAgent(agent)) throw new Error('请明确选择已接入的本机智能体')
    if (region !== undefined && (agent !== 'minimax' || region !== 'cn' && region !== 'global')) throw new Error('无效的登录地区')
    const running = logins.get(agent)
    if (running) return running
    const signIn = async () => {
      const result = await (region === undefined ? connections.login(agent) : connections.login(agent, region))
      if (result.ok && isCanvasSetupClient(agent)) invalidate(agent)
      return result
    }
    const result = (isCanvasSetupClient(agent) ? setup.login(agent, signIn) : signIn()).finally(() => logins.delete(agent))
    logins.set(agent, result)
    return result
  }
  ipcMain.handle('oxlyc:native-canvas:login', (_event, agent: unknown, region: unknown) => {
    if (isNativeCanvasAgent(agent) && accountChanging(agent)) return { ok: false, error: uiText('canvasAccountWait') }
    return login(agent, region)
  })
  ipcMain.handle('oxlyc:native-canvas:account-info', async (event, agent: unknown) => {
    if (!owner(event) || !isNativeCanvasAgent(agent)) return { canLogout: false }
    const guard = nativeAccountGuard(agent)
    const [label, canLogout] = await Promise.all([
      import('./accountIdentity').then(m => currentLabel?.(agent) || m.readCanvasAccountLabel(agent)).catch(() => undefined),
      isCanvasLogoutClient(agent) && import('./clientLogout').then(m => m.canLogoutCanvasClient(agent)).catch(() => false),
    ])
    return owner(event) && nativeAccountGuard(agent) === guard ? { label, canLogout } : { canLogout: false }
  })
  ipcMain.handle('oxlyc:native-canvas:logout', async (event, agent: unknown, action: unknown, region: unknown): Promise<CanvasLogoutResult> => {
    const win = owner(event)
    const en = getUiTextLocale() === 'en'
    if (!win || !isCanvasLogoutClient(agent) || (action !== 'logout' && action !== 'switch') ||
      (region !== undefined && (action !== 'switch' || agent !== 'minimax' || region !== 'cn' && region !== 'global'))) {
      return { ok: false, error: en ? 'Invalid account request.' : '请在 Dopi 主窗口选择有效的账号操作。' }
    }
    // The isolated preload dispatches only the inline confirmation click.
    // Check all projects and take the lock before yielding to the client.
    const wait = { ok: false, error: uiText('canvasAccountWaitForTask') }
    const state = setup.snapshot().clients[agent]
    if (state?.progress || state?.signingIn || state?.signingOut) return wait
    const release = beginAccountChange(agent)
    if (!release) return wait
    try {
      let verified = false
      const result = await setup.logout(agent, async () => {
        const command = await (await import('./clientLogout')).logoutCanvasClient(agent)
        if (command.ok) {
          invalidate(agent)
          const status = await connections.status(agent, true).catch(() => null)
          verified = status?.authState === 'required'
        }
        return command
      })
      if (!result.ok) return result
      if (!verified) return { ok: false, error: uiText('canvasAccountUnverified') }
      if (action !== 'switch' || owner(event) !== win) return { ok: true, signedOut: true }
      return { ...await login(agent, region), signedOut: true }
    } finally { release() }
  })
}
