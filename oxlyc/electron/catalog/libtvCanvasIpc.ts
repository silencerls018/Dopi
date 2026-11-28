import { ipcMain, shell } from 'electron'
import { changeLibtvCanvas, getLibtvCanvasState, libtvCurrentCanvasUrl } from './libtvCanvasBinding'
import type { LibtvCanvasMutation } from './libtvCanvasContract'

export function registerLibtvCanvasIpc(): void {
  ipcMain.handle('oxlyc:libtv:canvases', () => getLibtvCanvasState())
  for (const action of ['create', 'select', 'rename'] as const) {
    ipcMain.handle(`oxlyc:libtv:canvas-${action}`, (_event, input: LibtvCanvasMutation) => changeLibtvCanvas(action, input))
  }
  ipcMain.handle('oxlyc:libtv:canvas-open', async (_event, input: LibtvCanvasMutation) => {
    await shell.openExternal(await libtvCurrentCanvasUrl(input))
  })
}
