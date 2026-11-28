import { ipcMain } from 'electron'
import { acknowledgeVideoAudioSplit, cancelVideoAudioSplit, chooseVideoAudioSplitTrack, listVideoAudioSplits, startVideoAudioSplit } from './videoAudioSplit'

export function registerVideoAudioSplitIpc(): void {
  ipcMain.handle('oxlyc:video:split:start', (_event, input) => startVideoAudioSplit(input))
  ipcMain.handle('oxlyc:video:split:choose', (_event, input) => chooseVideoAudioSplitTrack(input))
  ipcMain.handle('oxlyc:video:split:list', (_event, input) => listVideoAudioSplits(input))
  ipcMain.handle('oxlyc:video:split:cancel', (_event, input) => cancelVideoAudioSplit(input))
  ipcMain.handle('oxlyc:video:split:acknowledge', (_event, input) => acknowledgeVideoAudioSplit(input))
}
