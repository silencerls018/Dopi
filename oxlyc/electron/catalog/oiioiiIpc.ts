import { ipcMain, shell } from 'electron'
import type { OiioiiCanvasInput } from './oiioiiContract'
import { installOiioii } from './oiioiiProcess'
import { createOiioiiCanvas, oiioiiCanvases, oiioiiCanvasUrl, oiioiiLogin, oiioiiLogout, oiioiiStatus, selectOiioiiCanvas, syncOiioiiModels } from './oiioiiService'

export function registerOiioiiIpc(): void {
  ipcMain.handle('oxlyc:oiioii:status', () => oiioiiStatus())
  ipcMain.handle('oxlyc:oiioii:install', () => installOiioii())
  ipcMain.handle('oxlyc:oiioii:login', () => oiioiiLogin())
  ipcMain.handle('oxlyc:oiioii:logout', () => oiioiiLogout())
  ipcMain.handle('oxlyc:oiioii:sync-models', () => syncOiioiiModels())
  ipcMain.handle('oxlyc:oiioii:canvases', (_event, id: string) => oiioiiCanvases(id))
  ipcMain.handle('oxlyc:oiioii:canvas-select', (_event, input: OiioiiCanvasInput) => selectOiioiiCanvas(input))
  ipcMain.handle('oxlyc:oiioii:canvas-create', (_event, input: OiioiiCanvasInput) => createOiioiiCanvas(input))
  ipcMain.handle('oxlyc:oiioii:canvas-open', async (_event, input: OiioiiCanvasInput) => { await shell.openExternal(await oiioiiCanvasUrl(input)) })
}
