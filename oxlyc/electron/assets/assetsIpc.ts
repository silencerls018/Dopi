// 素材域 IPC 注册器（2026-07-22 素材面收敛时从 main.ts 抽出,R9 巨壳门岗）：
// 文件夹读写 + 本地文件导入 + 素材下载 + 自动另存/设置（集中设置页「文件与保存」）。
import { dialog, ipcMain } from "electron";
import { projectIdFromUrl } from "../ai/canvasProjectWindow";
import { mediaBusyNotice } from './mediaBusyNotice';
import { getAutoSavePrefs, setAutoSavePrefs, type AutoSavePrefs } from "./downloadPrefs";

export function registerAssetsIpc(): void {
  ipcMain.handle("oxlyc:assets:identical-project-images", async (event, projectId, urls) => {
    if (event.senderFrame !== event.sender.mainFrame || projectIdFromUrl(event.sender.getURL()) !== projectId) return [];
    const { identicalProjectImages } = await import("./identicalProjectImages");
    return identicalProjectImages(projectId, urls);
  });
  ipcMain.handle("oxlyc:assets:organize", async (_event, payload) => {
    const { projectDirById } = await import('../projects/repository');
    const { organizeMedia } = await import('./managedMedia');
    const { broadcastAssetsUpdated } = await import('./assetEvents');
    const root = projectDirById(payload.projectId);
    if (!root) throw new Error('Project not found');
    if (payload.tag != null && !['character', 'scene', 'prop'].includes(payload.tag)) throw new Error('Invalid classification');
    let updated;
    try {
      updated = organizeMedia(root, payload.relativePath, payload.title, payload.tag);
    } catch (error) {
      return mediaBusyNotice(error, payload.tag !== undefined);
    }
    if (updated) broadcastAssetsUpdated(payload.projectId);
    return updated;
  });
  ipcMain.handle("oxlyc:assets:audio-tags-get", async (_event, payload) => {
    const { getAudioClassifications } = await import('./audioClassifications');
    return getAudioClassifications(payload);
  });
  ipcMain.handle("oxlyc:assets:audio-tags-patch", async (_event, payload) => {
    const { patchAudioClassifications } = await import('./audioClassifications');
    const state = patchAudioClassifications(payload);
    const { broadcastAssetsUpdated } = await import('./assetEvents');
    broadcastAssetsUpdated(payload.projectId);
    return state;
  });
  ipcMain.handle("oxlyc:assets:folders-get", async (_event, payload) => {
    const { getAssetFolders } = await import("./assetFolders");
    return getAssetFolders(payload);
  });
  ipcMain.handle("oxlyc:assets:folders-save", async (_event, payload) => {
    const { saveAssetFolders } = await import("./assetFolders");
    return saveAssetFolders(payload);
  });
  ipcMain.handle("oxlyc:assets:import-file", async (_event, payload) => {
    const { importLocalFile } = await import("./localFileImport");
    return importLocalFile(payload);
  });
  ipcMain.handle("oxlyc:assets:ensure-playable", async (_event, payload) => {
    const { ensurePlayableAsset } = await import("./localFileImport");
    return ensurePlayableAsset(payload);
  });
  ipcMain.handle("oxlyc:assets:download", async (_event, payload) => {
    const { downloadAssetToDisk } = await import("./downloadAsset");
    return downloadAssetToDisk(payload);
  });
  // 自动另存：生成完成时渲染层调这里，把生成物静默复制一份到用户目录（best-effort，关/失败不打断生成）。
  ipcMain.handle("oxlyc:assets:auto-save", async (_event, payload) => {
    const { autoSaveAssetToDisk } = await import("./autoSaveAsset");
    const p = (payload || {}) as { url?: unknown; suggestedName?: unknown };
    return autoSaveAssetToDisk(String(p.url || ""), String(p.suggestedName || ""));
  });
  // 集中设置页「文件与保存」：读/写自动另存开关+目录、选目录。
  ipcMain.handle("oxlyc:settings:auto-save-get", () => getAutoSavePrefs());
  ipcMain.handle("oxlyc:settings:auto-save-set", (_event, payload) => {
    const p = (payload || {}) as Partial<AutoSavePrefs>;
    setAutoSavePrefs({ enabled: Boolean(p.enabled), dir: String(p.dir || "") });
    return getAutoSavePrefs();
  });
  ipcMain.handle("oxlyc:settings:pick-dir", async () => {
    const result = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
    return { dir: result.canceled || !result.filePaths[0] ? "" : result.filePaths[0] };
  });
}
