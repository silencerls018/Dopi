import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (...args: unknown[]) => void>(),
  app: { isPackaged: true, getVersion: () => '0.19.0' },
  send: vi.fn(),
  openExternal: vi.fn(),
  updater: {
    on: vi.fn(), checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn(),
    autoDownload: true, autoInstallOnAppQuit: true, logger: null,
  },
}))

vi.mock('electron', () => ({
  app: mocks.app,
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: mocks.send } }] },
  ipcMain: { handle: (name: string, handler: (...args: unknown[]) => unknown) => mocks.handlers.set(name, handler) },
  shell: { openExternal: mocks.openExternal },
}))
vi.mock('electron-updater', () => ({ autoUpdater: mocks.updater }))

beforeEach(async () => {
  vi.resetModules()
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.listeners.clear()
  mocks.app.isPackaged = true
  mocks.updater.on.mockImplementation((event, listener) => mocks.listeners.set(event, listener))
  mocks.updater.checkForUpdates.mockReset().mockResolvedValue(null)
  mocks.openExternal.mockResolvedValue(undefined)
  const { registerUpdaterIpc } = await import('./autoUpdater')
  registerUpdaterIpc()
})

const check = () => mocks.handlers.get('oxlyc:update:check')!()

describe('CNB installer updates', () => {
  it('checks only when requested and leaves download and installation under user control', async () => {
    expect(mocks.updater.checkForUpdates).not.toHaveBeenCalled()
    expect(await check()).toEqual({ ok: true })
    expect(mocks.updater.checkForUpdates).toHaveBeenCalledOnce()
    expect(mocks.updater.autoDownload).toBe(false)
    expect(mocks.updater.autoInstallOnAppQuit).toBe(false)
    expect(mocks.updater.downloadUpdate).not.toHaveBeenCalled()
    expect(mocks.updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('reports a missing update manifest without claiming the installed app is current', async () => {
    const missing = Object.assign(new Error('Cannot find channel latest.yml: remote stack'), {
      code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND',
    })
    mocks.updater.checkForUpdates.mockRejectedValueOnce(missing)
    expect(await check()).toEqual({ ok: false })
    expect(mocks.send).toHaveBeenLastCalledWith('oxlyc:update:event', {
      type: 'error', message: '暂未找到适用于此系统的更新包。安装包可能尚未发布，或发布页暂时无法访问。',
    })
    mocks.listeners.get('error')!(missing)
    expect(mocks.send.mock.calls.every(([, event]) => event.type !== 'up-to-date')).toBe(true)
  })

  it.each([401, 403])('explains CNB access failures (%s)', async (statusCode) => {
    mocks.updater.checkForUpdates.mockRejectedValueOnce(Object.assign(new Error('denied'), { statusCode }))
    await check()
    expect(mocks.send).toHaveBeenLastCalledWith('oxlyc:update:event', {
      type: 'error', message: '更新服务器拒绝访问，请确认 CNB 安装包已开放下载。',
    })
  })

  it('preserves other failures instead of reporting that packages are missing', async () => {
    mocks.updater.checkForUpdates.mockRejectedValueOnce(new Error('connection timed out'))
    await check()
    expect(mocks.send).toHaveBeenLastCalledWith('oxlyc:update:event', { type: 'error', message: 'connection timed out' })
  })

  it('opens the CNB release page for manual installation', async () => {
    expect(await mocks.handlers.get('oxlyc:update:open-release')!()).toEqual({ ok: true })
    expect(mocks.openExternal).toHaveBeenCalledWith('https://cnb.cool/oclyc/newoxlyc/-/releases')
  })

  it('keeps source checkouts out of the installer update flow', async () => {
    mocks.app.isPackaged = false
    expect(await check()).toEqual({ ok: false, reason: 'not-packaged' })
    expect(mocks.updater.checkForUpdates).not.toHaveBeenCalled()
  })
})
