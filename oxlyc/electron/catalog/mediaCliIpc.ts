import { ipcMain, shell } from 'electron'
import { isMediaCliProvider, type MediaCliSelection } from './mediaCliContract'
import { installMediaCli } from './mediaCliInstaller'
import { createMediaCliCanvas, mediaCliCanvasUrl, loginMediaCli, logoutMediaCli, mediaCliCanvases, mediaCliStatus, selectMediaCliCanvas, syncMediaCliModels } from './mediaCliService'

export function registerMediaCliIpc() {
  const provider = (v: unknown) => { if (!isMediaCliProvider(v)) throw new Error('未知媒体服务。'); return v }
  ipcMain.handle('oxlyc:media-cli:status', (_e, p) => mediaCliStatus(provider(p)))
  ipcMain.handle('oxlyc:media-cli:install', (_e, p) => installMediaCli(provider(p)))
  ipcMain.handle('oxlyc:media-cli:login', (_e, p) => loginMediaCli(provider(p)))
  ipcMain.handle('oxlyc:media-cli:logout', (_e, p) => logoutMediaCli(provider(p)))
  ipcMain.handle('oxlyc:media-cli:sync', (_e, p) => syncMediaCliModels(provider(p)))
  ipcMain.handle('oxlyc:media-cli:canvases', (_e, p, projectId: string, spaceId?: string) => mediaCliCanvases(provider(p), projectId, spaceId))
  ipcMain.handle('oxlyc:media-cli:select', (_e, p, input: MediaCliSelection) => selectMediaCliCanvas(provider(p), input))
  ipcMain.handle('oxlyc:media-cli:create', (_e, p, input) => createMediaCliCanvas(provider(p), input))
  ipcMain.handle('oxlyc:media-cli:open', async (_e, p, input: MediaCliSelection) => {
    await shell.openExternal(await mediaCliCanvasUrl(provider(p), input))
  })
}
