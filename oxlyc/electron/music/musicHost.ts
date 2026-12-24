import { handleElevenConnection } from '../catalog/elevenConnection';
import { app, BrowserWindow, ipcMain } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getSettingsRoot } from "../settings/settingsRoot";
import { savePromptSyncRemote } from '../promptLibrary/promptSyncTarget';
import { importSavedMusicApi, saveMusicAndSyncCatalog } from './musicCatalogBridge';
import { refreshElevenLabsModels, createElevenLabsVoice } from '../catalog/elevenLabsRemote';
import { composeElevenPlan } from '../catalog/elevenMusicPlanner';
import { getElevenLabsVoiceLibrary, deleteElevenLabsVoice } from '../catalog/elevenLabsVoiceManagement';
import { manageMusicFinetunes } from '../catalog/musicFinetunes';
import { waitForMusicCryptoState } from "./musicCrypto";
import { requestMusicPipe, serveMusicPipe } from "./musicTransport";
import type { MusicDelivery, MusicImport, MusicTarget } from "./musicContract";
import { musicAnalysisSettingsView, musicAnalysisCredentials, saveMusicAnalysisSelection } from './musicAnalysisModels';

const targets = new Map<number, MusicTarget>();
const importedAssets = new Map<string, MusicDelivery["asset"]>();
const replies = new Map<string, { sender: number; resolve: (error?: string) => void }>();
let opening: Promise<void> | undefined;
let lastFocusedSender: number | undefined;
let musicChild: ChildProcess | undefined;
let generation = 0;
let shuttingDown = false;
let stopping: Promise<void> | undefined;

function activeMusicTarget() {
  if (!targets.size) return;
  const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && targets.has(w.webContents.id));
  const window = windows.find((w) => w.isFocused()) ||
    windows.find((w) => w.webContents.id === lastFocusedSender) || windows.at(-1);
  return window && targets.get(window.webContents.id);
}

function playerTheme() {
  const scheme = !shuttingDown && activeMusicTarget()?.colorScheme;
  return scheme === 'light' || scheme === 'dark' ? scheme : 'system';
}

let lastPlayerTheme: ReturnType<typeof playerTheme> = 'system';
let themeUpdate = Promise.resolve();
function publishPlayerTheme() {
  const colorScheme = playerTheme();
  if (lastPlayerTheme === colorScheme) return themeUpdate;
  lastPlayerTheme = colorScheme;
  // Keep rapid canvas switches in order. Never launch, focus or send canvas
  // data to the independent player. A new instance reads the scheme at startup.
  themeUpdate = themeUpdate.then(async () => {
    if (lastPlayerTheme !== colorScheme) return;
    await requestMusicPipe('player', { action: 'player-theme', colorScheme }, 500).catch(() => {});
  });
  return themeUpdate;
}

export function stopMusicWindow(): Promise<void> {
  if (stopping) return stopping;
  ++generation;
  stopping = (async () => {
    await requestMusicPipe('window', { action: 'shutdown' }, 1500).catch(() => {});
    const child = musicChild;
    if (child && child.exitCode === null && child.signalCode === null) {
      await Promise.race([new Promise<void>(resolve => child.once('exit', () => resolve())), new Promise<void>(resolve => setTimeout(resolve, 2000))]);
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }
  })().finally(() => { stopping = undefined; });
  return stopping;
}

export async function openMusicWindow(): Promise<void> {
  if (shuttingDown || stopping) throw new Error('MUSIC_CLOSING');
  // Coalesce rapid clicks while startup is in flight, then focus the single instance.
  if (opening) return opening;
  opening = (async () => {
    const started = generation;
    try {
      await requestMusicPipe("window", { action: "focus" }, 1500);
      return;
    } catch {
      /* not running */
    }
    const env: NodeJS.ProcessEnv = {
      ...process.env, OXLYC_MUSIC_PROCESS: "1", OXLYC_SETTINGS_DIR: getSettingsRoot(),
      OXLYC_MUSIC_SESSION_DATA_DIR: app.getPath("sessionData"),
      OXLYC_MUSIC_APP_NAME: app.getName(),
    };
    await waitForMusicCryptoState(app.getPath("sessionData"));
    if (started !== generation || shuttingDown) throw new Error('MUSIC_CLOSING');
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(process.execPath, app.isPackaged ? [] : [app.getAppPath()], {
      env,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    musicChild = child;
    child.once('exit', () => { if (musicChild === child) musicChild = undefined; });
    let launchError: Error | undefined;
    child.on("error", (error) => {
      launchError = error;
    });
    child.unref();
    for (let attempt = 0; attempt < 60; attempt++) {
      if (started !== generation || shuttingDown) { child.kill(); throw new Error('MUSIC_CLOSING'); }
      if (launchError) throw launchError;
      await new Promise((resolve) => setTimeout(resolve, 200));
      try {
        await requestMusicPipe("window", { action: "focus" }, 1000);
        return;
      } catch {
        /* startup */
      }
    }
    throw new Error("音乐窗口未能启动，请检查安装文件后重试。");
  })().finally(() => {
    opening = undefined;
  });
  return opening;
}

async function importMusic(item: MusicImport) {
  const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && targets.has(w.webContents.id));
  const window = item.target
    ? windows.find((w) => targets.get(w.webContents.id)?.projectId === item.target?.projectId)
    : windows.find((w) => w.isFocused()) ||
      windows.find((w) => w.webContents.id === lastFocusedSender) ||
      windows.at(-1);
  const target = item.target || (window && targets.get(window.webContents.id));
  if (!window || !target?.projectId || !target.canvasId)
    throw new Error("请在主软件打开目标画布；音乐已保留为待导入。");
  const captured = { ...target };
  const ext = path.extname(item.filePath).toLowerCase();
  const mime: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".aiff": "audio/aiff",
    ".aif": "audio/aiff",
  };
  if (!mime[ext] || !path.isAbsolute(item.filePath)) throw new Error("请选择有效的本地音频文件。");
  const stat = await fs.stat(item.filePath);
  if (!stat.isFile() || stat.size > 200 * 1024 * 1024) throw new Error("音乐文件不存在或超过 200 MB。");
  const importKey = `${captured.projectId}:${captured.canvasId}:${item.id}`;
  let asset = importedAssets.get(importKey);
  if (!asset) {
    const bytes = await fs.readFile(item.filePath);
    const { writeAsset } = await import("../assets/projectAssetStore");
    asset = writeAsset(captured.projectId, bytes, path.basename(item.filePath), mime[ext], {
      kind: "upload",
      audioTag: "music",
      sceneName: captured.canvasName,
      musicImportId: item.id,
      license: item.license,
      musicSourceUrl: item.sourceUrl,
    }) as MusicDelivery["asset"];
    importedAssets.set(importKey, asset);
  }
  const savedAsset = asset;
  const requestId = randomUUID();
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      replies.delete(requestId);
      reject(new Error("画布未确认导入，音乐保留为待导入。"));
    }, 10000);
    replies.set(requestId, {
      sender: window.webContents.id,
      resolve: (error) => {
        clearTimeout(timeout);
        replies.delete(requestId);
        if (error) reject(new Error(error));
        else resolve();
      },
    });
    window.webContents.send("oxlyc:music:deliver", {
      requestId,
      delivery: {
        id: item.id,
        target: captured,
        asset: { ...savedAsset, name: item.title || savedAsset.name },
        license: item.license,
        sourceUrl: item.sourceUrl,
      } satisfies MusicDelivery,
    });
  });
  return { imported: true, canvasName: captured.canvasName };
}

export async function registerMusicIpc(): Promise<void> {
  app.on('before-quit', event => {
    if (shuttingDown) return;
    shuttingDown = true;
    event.preventDefault();
    void Promise.all([stopMusicWindow(), publishPlayerTheme()]).finally(() => app.quit());
  });
  try { await importSavedMusicApi(); } catch (error) { console.error('[music] catalog import failed', error instanceof Error ? error.message : 'unknown error'); }
  app.on("browser-window-focus", (_event, window) => {
    lastFocusedSender = window.webContents.id;
    void publishPlayerTheme();
  });
  ipcMain.handle("oxlyc:music:open", openMusicWindow);
  ipcMain.handle("oxlyc:music:settings-get", () => musicAnalysisSettingsView());
  ipcMain.handle("oxlyc:music:settings-set", async (_event, value) => {
    const saved = await saveMusicAndSyncCatalog(value);
    return { ...await musicAnalysisSettingsView(), catalogMessage: saved.catalogMessage };
  });
  ipcMain.handle('oxlyc:music:eleven-connection', async (_event, action) => {
    const result = await handleElevenConnection(action);
    if (action !== 'status' && action !== 'cancel')
      void requestMusicPipe('window', { action: 'refresh-credentials' }, 1500).catch(() => { /* Workbench closed. */ });
    return result;
  });
  ipcMain.handle('oxlyc:music:models-refresh', () => refreshElevenLabsModels());
  ipcMain.handle('oxlyc:music:compose-plan', (_event, value) => composeElevenPlan(value));
  ipcMain.handle('oxlyc:music:voice-create', (_event, value) => createElevenLabsVoice(value));
  ipcMain.handle('oxlyc:music:voices-list', () => getElevenLabsVoiceLibrary());
  ipcMain.handle('oxlyc:music:voice-delete', (_event, value) => deleteElevenLabsVoice(value));
  ipcMain.handle('oxlyc:music:finetunes', (event, value) => manageMusicFinetunes(event.sender, value));
  ipcMain.on("oxlyc:music:target", (event, target: MusicTarget | null) => {
    if (target?.projectId && target.canvasId) targets.set(event.sender.id, target);
    else targets.delete(event.sender.id);
    void publishPlayerTheme();
  });
  ipcMain.on("oxlyc:music:ack", (event, payload) => {
    const reply = replies.get(payload.requestId);
    if (reply?.sender === event.sender.id) reply.resolve(payload.error);
  });
  void serveMusicPipe("host", async (payload, context) => {
    if (payload?.action === 'host-status') {
      return { active: !shuttingDown, colorScheme: playerTheme() };
    }
    if (payload?.action === 'analysis-settings') return musicAnalysisSettingsView(payload.refreshSource);
    if (payload?.action === 'analysis-save') return saveMusicAnalysisSelection(payload.input);
    if (payload?.action === 'favorite-links-target-save') {
      if (typeof payload.expectedRemote !== 'string') {
        throw new Error('同步仓库已更改，请重新读取仓库后再试。');
      }
      return savePromptSyncRemote(payload.remote, payload.expectedRemote).remote;
    }
    if (payload?.action === 'analysis-runtime') return musicAnalysisCredentials();
    if (payload?.action === 'analysis-hermes') {
      const { runMusicHermesAnalysis } = await import('./musicHermesExecution');
      return runMusicHermesAnalysis(payload.prompt, context.signal, context.emit);
    }
    if (payload?.action === 'music-models-refresh') {
      const result = await refreshElevenLabsModels();
      return { ...await musicAnalysisSettingsView(), catalogMessage: result.message };
    }
    if (payload?.action === "target") {
      const target = activeMusicTarget();
      if (!target) throw new Error("请打开目标画布");
      return target;
    }
    if (payload?.action !== "import") throw new Error("未知音乐操作");
    return importMusic(payload.item);
  }).catch((error) => console.error("[music] bridge unavailable", error.message));
}
