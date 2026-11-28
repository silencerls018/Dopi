import { uiText } from '../i18n/uiText'
import { app, dialog, ipcMain } from 'electron';
import path from 'node:path';
import { getSettingsRoot } from '../settings/settingsRoot';
import { ComfyRuntimeManager } from './runtimeManager';
import type { LocalRuntimeRequest, RuntimeTarget } from './runtimeContract';

export function registerComfyRuntimeIpc(beforeStop?: (baseUrl: string) => Promise<void>, afterStop?: (baseUrl: string, promptIds: string[]) => void): ComfyRuntimeManager {
  const root = path.parse(app.getPath('home')).root;
  const manager = new ComfyRuntimeManager(getSettingsRoot(), path.join(root, 'Oxlyc-ComfyUI'));
  ipcMain.handle('oxlyc:comfyui-runtime:inspect', (_event, address?: string, rescan?: boolean) => manager.inspect(address, undefined, true, rescan === true));
  ipcMain.handle('oxlyc:comfyui-runtime:state', () => manager.state());
  ipcMain.handle('oxlyc:comfyui-runtime:cancel', () => manager.cancel());
  ipcMain.handle('oxlyc:comfyui-runtime:start', () => manager.start());
  ipcMain.handle('oxlyc:comfyui-runtime:stop', async (_event, address: string, confirmed?: boolean) => {
    const result = await manager.stop(address, confirmed === true, () => beforeStop?.(address) || Promise.resolve());
    if (result.stopped) afterStop?.(address, result.promptIds);
    return result;
  });
  ipcMain.handle('oxlyc:comfyui-runtime:inspect-local', (_event, directory: string, python?: string) => manager.inspectLocal(directory, python));
  ipcMain.handle('oxlyc:comfyui-runtime:remember-local', (_event, directory: string, python?: string) => manager.rememberLocal(directory, python));
  ipcMain.handle('oxlyc:comfyui-runtime:use-local', (_event, request?: LocalRuntimeRequest) => manager.useLocal(request));
  ipcMain.handle('oxlyc:comfyui-runtime:choose-existing', async () => {
    const result = await dialog.showOpenDialog({ title: uiText('selectAnExistingComfyuiInstallationFolderContainingMain'), properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0] || null;
  });
  ipcMain.handle('oxlyc:comfyui-runtime:choose-python', async () => {
    const result = await dialog.showOpenDialog({ title: uiText('selectThePythonExecutableUsedByThisComfyui'), properties: ['openFile'] });
    return result.canceled ? null : result.filePaths[0] || null;
  });
  ipcMain.handle('oxlyc:comfyui-runtime:install', (_event, directory: string, target: RuntimeTarget) => manager.install(directory, target));
  ipcMain.handle('oxlyc:comfyui-runtime:choose-directory', async () => {
    const result = await dialog.showOpenDialog({ title: uiText('selectAnInstallationLocationAnOxlycComfyuiSubfolder'), properties: ['openDirectory', 'createDirectory'] });
    return result.canceled || !result.filePaths[0] ? null : path.join(result.filePaths[0], 'Oxlyc-ComfyUI');
  });
  // Workflow quit coordination saves pages first, then stops this host's managed services.
  app.on('before-quit', () => { manager.cancel(); });
  return manager;
}
