import { ipcMain, shell } from 'electron'
import type { UpdreamCanvasInput, UpdreamLoginInput } from './updreamContract'
import { installUpdream } from './updreamInstaller'
import {
  createUpdreamCanvas, selectUpdreamCanvas, syncUpdreamModels, updreamCanvases, updreamCanvasUrl,
  updreamLogin, updreamLogout, updreamStatus,
} from './updreamService'

export function registerUpdreamIpc(): void {
  ipcMain.handle('oxlyc:updream:status', () => updreamStatus())
  ipcMain.handle('oxlyc:updream:install', () => installUpdream())
  ipcMain.handle('oxlyc:updream:open-key-page', () => shell.openExternal('https://www.updream.cn/settings?tab=apikeys'))
  ipcMain.handle('oxlyc:updream:login', (_event, input: UpdreamLoginInput) => updreamLogin(input))
  ipcMain.handle('oxlyc:updream:logout', () => updreamLogout())
  ipcMain.handle('oxlyc:updream:sync-models', () => syncUpdreamModels())
  ipcMain.handle('oxlyc:updream:canvases', (_event, projectId: string) => updreamCanvases(projectId))
  ipcMain.handle('oxlyc:updream:canvas-select', (_event, input: UpdreamCanvasInput) => selectUpdreamCanvas(input))
  ipcMain.handle('oxlyc:updream:canvas-create', (_event, input: UpdreamCanvasInput) => createUpdreamCanvas(input))
  ipcMain.handle('oxlyc:updream:canvas-open', async (_event, input: UpdreamCanvasInput) => {
    await shell.openExternal(await updreamCanvasUrl(input))
  })
}
