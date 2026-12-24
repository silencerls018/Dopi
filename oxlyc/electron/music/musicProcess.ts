import { musicGenerationAccess } from "./musicGenerationAccess";
import { uiText } from '../i18n/uiText'
import { app, BrowserWindow, ipcMain, Menu, protocol, type WebContents } from "electron";
import path from "node:path";
import fs from "node:fs";
import { writeJsonFileAtomic } from "../jsonFile";
import { initializeMusicKeys, musicCredentials, musicSettingsView, readMusicCatalog } from "./musicSettings";
import { elevenLabsPermissionHint } from "../catalog/elevenLabsErrors";
import { cacheApiKeyRecords } from "../catalog/secrets";
import { syncMusicCryptoState } from "./musicCrypto";
import { createMusicImportQueue } from "./musicImportQueue";
import { requestMusicPipe, serveMusicPipe } from "./musicTransport";
import { sendPlayerCommand } from './localPlayer'
import type { MusicImport, MusicTarget } from "./musicContract";
import type { MusicAnalysisRuntime } from './musicAnalysisModels';
import { runMusicNativeAnalysis } from './musicNativeExecution';
import { currentPromptSyncTarget } from '../promptLibrary/promptSyncTarget';
import { updatePromptSyncSetup } from '../promptLibrary/promptSyncSetup';
import { promptSyncQr } from '../promptLibrary/promptSyncQr';
import type { PromptQrAction, PromptSyncSetupAction } from '../shared/promptSyncSetup';
import { MUSIC_FAVORITES_BRANCH, uploadMusicFavoriteLinks } from '../promptLibrary/remoteMusicFavorites';

const hostUserData = process.env.OXLYC_ELECTRON_USER_DATA_DIR?.trim() || app.getPath("userData");
const root = process.env.OXLYC_SETTINGS_DIR?.trim() || hostUserData;
const musicData = path.join(root, "music-workbench");
const cryptoSessionData = process.env.OXLYC_MUSIC_SESSION_DATA_DIR?.trim() || hostUserData;
process.env.OXLYC_SETTINGS_DIR = root;
fs.mkdirSync(musicData, { recursive: true });
app.setPath("userData", musicData);
app.setPath("sessionData", musicData);
if (process.env.OXLYC_MUSIC_APP_NAME) app.setName(process.env.OXLYC_MUSIC_APP_NAME);
if (process.platform === "win32") app.setAppUserModelId("com.oxlyc.music");
// Electron scheme declarations must precede app.ready. This small module only
// declares the scheme; its handler and workbench are loaded during companion startup.
// eslint-disable-next-line @typescript-eslint/no-require-imports
require(path.join(__dirname, '../../resources/music-workbench/music-preview.js')).prepareMusicPreview(protocol);

export function focusMusicWindow(): void {
  const window = BrowserWindow.getAllWindows()[0];
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  // A brief topmost transition brings it above other windows without pinning it.
  window.setAlwaysOnTop(true);
  window.focus();
  window.setAlwaysOnTop(false);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void startCompanion().catch(() => {
    console.error('DOPI_MUSIC_STARTUP_FAILED');
    app.exit(1);
  });
}

function checkFavoriteLinksRemote(remote: string): void {
  if (currentPromptSyncTarget().remote !== remote) throw new Error('同步仓库已更改，请重新读取仓库后再试。');
}

async function favoriteLinksSetup(action: PromptSyncSetupAction) {
  checkFavoriteLinksRemote(action.remote);
  const status = await updatePromptSyncSetup(action);
  checkFavoriteLinksRemote(action.remote);
  return status;
}

async function favoriteLinksQr(sender: WebContents, action: PromptQrAction) {
  if (action.kind === 'cancel') return promptSyncQr(sender, action);
  try {
    checkFavoriteLinksRemote(action.remote);
    const result = await promptSyncQr(sender, action);
    checkFavoriteLinksRemote(action.remote);
    if (!result.ok) throw new Error(result.error);
    if (!result.url) return result;
    const { musicSyncQrImage } = await import('./musicSyncQrImage');
    return { ...result, image: musicSyncQrImage(result.url) };
  } catch (error) {
    // Release the pending device session if the address changed or QR rendering failed.
    await promptSyncQr(sender, { ...action, kind: 'cancel' }).catch(() => {});
    throw error;
  }
}

async function refreshCompanionKeys(): Promise<void> {
  await Promise.all([
    initializeMusicKeys(),
    cacheApiKeyRecords('catalog', Object.values(readMusicCatalog()?.apiKeysByVendor || {})),
  ]);
}

async function startCompanion(): Promise<void> {
  // Copy Chromium's encryption metadata before app.ready can create a different
  // in-memory key. This reads no API credential and exposes no workbench UI.
  syncMusicCryptoState(cryptoSessionData, musicData);
  app.on("second-instance", focusMusicWindow);
  const queueFile = path.join(app.getPath("userData"), "pending-imports.json");
  let pending: MusicImport[] = [];
  try {
    pending = JSON.parse(fs.readFileSync(queueFile, "utf8"));
  } catch {
    /* first use */
  }
  const publish = (message: string) =>
    BrowserWindow.getAllWindows().forEach((w) =>
      w.webContents.send("music:canvas-status", { message, pending: pending.length }),
    );
  if (!Array.isArray(pending)) pending = [];
  const queue = createMusicImportQueue({
    pending,
    persist: (items) => writeJsonFileAtomic(queueFile, items),
    target: () => requestMusicPipe<MusicTarget>("host", { action: "target" }, 1500),
    deliver: (item) => requestMusicPipe<{ canvasName: string }>("host", { action: "import", item }),
    publish,
  });
  const adoptFile = async (item: Omit<MusicImport, "id">) => {
    try {
      const target = await queue.captureTarget();
      const canvas = await queue.enqueue({ ...item, target });
      if (canvas.queued) publish("音乐已保留；打开画布后会自动加入声音组。");
      return { ok: true, canvas };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "添加音乐失败。" };
    }
  };
  ipcMain.handle("music:adopt-file", (_event, item: Omit<MusicImport, "id">) => adoptFile(item));
  ipcMain.handle("music:shared-settings", async () => {
    try { return await requestMusicPipe('host', { action: 'analysis-settings' }, 15000); }
    catch { return { ...musicSettingsView(), musicConnection: readMusicCatalog().elevenConnection?.mode, catalogConnected: false, analysisStatus: '主程序未连接；客户端模型选择和刷新需要主程序保持运行' }; }
  });
  ipcMain.handle('music:analysis-settings', (_event, refreshSource?: string) =>
    requestMusicPipe('host', { action: 'analysis-settings', refreshSource }, 85000));
  ipcMain.handle('music:analysis-save', (_event, input) => requestMusicPipe('host', { action: 'analysis-save', input }, 15000));
  ipcMain.handle('music:models-refresh', () => requestMusicPipe('host', { action: 'music-models-refresh' }, 85000));
  ipcMain.handle("music:canvas-context", () => queue.captureTarget());
  ipcMain.handle("music:canvas-menu", (event, item: Omit<MusicImport, "id">) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || !item?.filePath) return;
    Menu.buildFromTemplate([
      {
        label: uiText('addToCurrentCanvas'),
        click: () => { void adoptFile(item); },
      },
    ]).popup({ window });
  });
  // Only the bundled application can access credentials; keys never enter its renderer.
  (globalThis as typeof globalThis & { oxlycMusicIntegration?: unknown }).oxlycMusicIntegration = {
    elevenLabsPermissionHint,
    credentials: (kind: 'analysis' | 'music' | 'freesound') => {
      if (kind === 'music') return musicGenerationAccess();
      if (kind !== 'analysis') return musicCredentials(kind);
      return requestMusicPipe<MusicAnalysisRuntime>('host', { action: 'analysis-runtime' }, 85000).then(runtime => ({
        ...runtime, runText: (prompt: string, options: { signal: AbortSignal; onEvent: (event: unknown) => void }) =>
        runtime.execution.mode === 'native'
          ? runMusicNativeAnalysis(runtime, prompt, { root: musicData, ...options })
          : requestMusicPipe('host', { action: 'analysis-hermes', prompt }, 600000, options) }));
    },
    captureTarget: queue.captureTarget,
    importMusic: queue.enqueue,
    sendPlayerCommand,
    favoriteLinksTarget: () => ({ remote: currentPromptSyncTarget().remote, branch: MUSIC_FAVORITES_BRANCH }),
    favoriteLinksSetup,
    favoriteLinksQr,
    saveFavoriteLinksTarget: async ({ remote, expectedRemote }: { remote: string; expectedRemote: string }) => ({
      remote: await requestMusicPipe<string>('host', { action: 'favorite-links-target-save', remote, expectedRemote }),
      branch: MUSIC_FAVORITES_BRANCH,
    }),
    uploadFavoriteLinks: uploadMusicFavoriteLinks,
  };
  await app.whenReady();
  await refreshCompanionKeys();
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Bundled CommonJS application entry.
  require(path.join(__dirname, "../../resources/music-workbench/main.js"));
  await serveMusicPipe("window", async (payload) => {
    if (payload?.action === 'shutdown') {
      setTimeout(() => app.quit(), 50).unref();
      return { pid: process.pid, closing: true };
    }
    // Focus also covers settings changed while the companion was starting.
    if (payload?.action === 'refresh-credentials' || payload?.action === "focus") await refreshCompanionKeys();
    if (payload?.action === "focus") focusMusicWindow();
    return { pid: process.pid };
  });
  setInterval(() => {
    void queue.flush();
  }, 5000).unref();
  // The companion remains a separate taskbar window, but cannot outlive the
  // host. Also covers host crashes and shutdown races.
  let checking = false, missed = 0;
  const watch = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      const status = await requestMusicPipe<{ active: boolean }>('host', { action: 'host-status' }, 1500);
      missed = 0;
      if (!status.active) { app.quit(); }
    } catch { if (++missed >= 3) { app.quit(); } }
    finally { checking = false; }
  }, 2000);
  watch.unref();
  app.once('before-quit', () => clearInterval(watch));
}
