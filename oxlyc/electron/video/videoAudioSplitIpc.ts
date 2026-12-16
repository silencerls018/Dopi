import { BrowserWindow, ipcMain } from 'electron'
import { acknowledgeVideoAudioSplit, cancelVideoAudioSplit, chooseVideoAudioSplitTrack, listVideoAudioSplits, startVideoAudioSplit, videoAudioSplitEvents } from './videoAudioSplit'
import type { VideoAudioSplitChange } from './videoAudioSplitContract'

export function registerVideoAudioSplitIpc(): void {
  videoAudioSplitEvents.on('changed', (change: VideoAudioSplitChange) => {
    for (const win of BrowserWindow.getAllWindows()) {
      // A closing window must never turn a persisted result into a failed split.
      try {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('oxlyc:video:split:changed', change)
      } catch (error) { console.warn('[video-audio-split] Could not notify window', error) }
    }
  })
  ipcMain.handle('oxlyc:video:split:start', (_event, input) => startVideoAudioSplit(input))
  ipcMain.handle('oxlyc:video:split:choose', (_event, input) => chooseVideoAudioSplitTrack(input))
  ipcMain.handle('oxlyc:video:split:list', (_event, input) => listVideoAudioSplits(input))
  ipcMain.handle('oxlyc:video:split:cancel', (_event, input) => cancelVideoAudioSplit(input))
  ipcMain.handle('oxlyc:video:split:acknowledge', (_event, input) => acknowledgeVideoAudioSplit(input))
}
