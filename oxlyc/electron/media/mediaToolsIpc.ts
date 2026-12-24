import { ipcMain } from "electron";
import { registerPreviewCacheIpc } from './previewCache';
import { registerScreenshotIpc } from "../screenshot/screenshotIpc";
import { registerVideoAudioSplitIpc } from '../video/videoAudioSplitIpc';
import { registerAudioTrimIpc } from '../audio/audioTrimIpc';

export function registerMediaToolsIpc(): void {
  ipcMain.handle("oxlyc:video:extract-frame", async (_event, payload) => {
    const { extractVideoFrameToAsset } = await import("../video/extractVideoFrame");
    return extractVideoFrameToAsset(payload);
  });
  registerVideoAudioSplitIpc();
  registerAudioTrimIpc();
  ipcMain.handle("oxlyc:video:extract-filmstrip", async (_event, payload) => {
    const { extractVideoFilmstripToAsset } = await import("../video/extractVideoFrame");
    return extractVideoFilmstripToAsset(payload);
  });
  registerScreenshotIpc();
  registerPreviewCacheIpc();
  ipcMain.handle("oxlyc:video:detect-shot-cuts", async (_event, payload) => {
    const { detectShotCuts } = await import("../video/detectShotCuts");
    return detectShotCuts(payload);
  });
  ipcMain.handle("oxlyc:media:asset-info", async (_event, payload) => {
    const { readMediaAssetInfo } = await import("./mediaAssetInfo");
    return readMediaAssetInfo(payload);
  });
  ipcMain.handle("oxlyc:video:generate-depth", async (_event, payload) => {
    const { generateDepthVideo } = await import("../video/depthVideo");
    return generateDepthVideo(payload as never);
  });
  ipcMain.handle("oxlyc:image:decompose-layers", async (_event, payload) => {
    const { decomposeLayers } = await import("../image/decomposeLayers");
    return decomposeLayers(payload);
  });
  ipcMain.handle("oxlyc:scene3d:frames-to-video", async (_event, payload) => {
    const { framesToVideoAsset } = await import("../video/framesToVideo");
    return framesToVideoAsset(payload);
  });
}
