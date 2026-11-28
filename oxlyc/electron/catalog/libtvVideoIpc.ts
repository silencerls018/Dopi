import { ipcMain } from 'electron';
import { getLibtvVideoModels, retrieveLibtvVideoJob, startLibtvVideo } from './libtvVideo';

export function registerLibtvVideoIpc(): void {
  ipcMain.handle('oxlyc:libtv:video-models', () => getLibtvVideoModels());
  ipcMain.handle('oxlyc:libtv:video-start', (_event, input) => startLibtvVideo(input));
  ipcMain.handle('oxlyc:libtv:video-get', (_event, input) => retrieveLibtvVideoJob(input));
}
