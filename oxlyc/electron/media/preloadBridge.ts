import type { IpcRenderer } from "electron";
import type { ScreenshotTarget, ScreenshotPreview, ScreenshotCommit } from '../shared/canvasScreenshot';

export function createMediaBridge(ipcRenderer: IpcRenderer) {
  return {
    assets: {
      identicalProjectImages: (projectId: string, urls: readonly string[]) =>
        ipcRenderer.invoke("oxlyc:assets:identical-project-images", projectId, urls) as Promise<string[][]>,
      organize: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:organize", payload),
      list: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:list", payload),
      // 素材文件夹（素材面收敛 2026-07-22 转正）：per-project 落盘,素材库唯一消费者。
      audioTagsGet: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:audio-tags-get", payload),
      audioTagsPatch: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:audio-tags-patch", payload),
      foldersGet: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:folders-get", payload),
      foldersSave: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:folders-save", payload),
      // 素材写入层（writeAsset/moveAssetFile）落盘即广播——素材库的统一刷新信号，
      // 拖拽、上传和 agent 等导入路径统一广播素材刷新。
      onUpdated: (cb: (payload: unknown) => void) => {
        const listener = (_: unknown, v: unknown) => cb(v);
        ipcRenderer.on("oxlyc:assets:updated", listener);
        return () => ipcRenderer.removeListener("oxlyc:assets:updated", listener);
      },
      importRemoteUrl: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:import-remote-url", payload),
      importFile: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:import-file", payload),
      // 播放懒自愈：oxlyc-local 视频解不了（HEVC 存量/供应商 HEVC 产物）→ 主进程转码出新 MP4 资产。
      ensurePlayable: (payload: unknown) => ipcRenderer.invoke("oxlyc:assets:ensure-playable", payload),
      download: (payload: unknown) =>
        ipcRenderer.invoke("oxlyc:assets:download", payload) as Promise<{
          ok: boolean;
          canceled?: boolean;
          path?: string;
        }>,
      // 自动另存（生成完成即调，best-effort）+ 集中设置页读写/选目录。
      autoSave: (payload: unknown) =>
        ipcRenderer.invoke("oxlyc:assets:auto-save", payload) as Promise<{ ok: boolean; path?: string }>,
      getAutoSavePrefs: () =>
        ipcRenderer.invoke("oxlyc:settings:auto-save-get") as Promise<{ enabled: boolean; dir: string }>,
      setAutoSavePrefs: (payload: unknown) =>
        ipcRenderer.invoke("oxlyc:settings:auto-save-set", payload) as Promise<{ enabled: boolean; dir: string }>,
      pickSaveDir: () => ipcRenderer.invoke("oxlyc:settings:pick-dir") as Promise<{ dir: string }>,
    },
    simpai: {
      presence: () => ipcRenderer.invoke("oxlyc:simpai:presence"),
      loraDetails: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:lora-details", payload),
      saveLora: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:save-lora", payload),
      modelDownloads: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:model-downloads", payload),
      discover: (payload?: unknown) => ipcRenderer.invoke("oxlyc:simpai:discover", payload),
      installLocation: () => ipcRenderer.invoke("oxlyc:simpai:install-location"),
      setInstallLocation: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:set-install-location", payload),
      pickInstallLocation: () => ipcRenderer.invoke("oxlyc:simpai:pick-install-location"),
      launch: () => ipcRenderer.invoke("oxlyc:simpai:launch"),
      stop: () => ipcRenderer.invoke("oxlyc:simpai:stop"),
      launchStatus: () => ipcRenderer.invoke("oxlyc:simpai:launch-status"),
      presets: () => ipcRenderer.invoke("oxlyc:simpai:presets"),
      modelCatalog: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:model-catalog", payload),
      modelStatus: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:model-status", payload),
      dryRun: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:dry-run", payload),
      run: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:run", payload),
      poll: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:poll", payload),
      control: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:control", payload),
      importOutput: (payload: unknown) => ipcRenderer.invoke("oxlyc:simpai:import-output", payload),
    },
    audio: {
      models: (action: unknown) => ipcRenderer.invoke('oxlyc:audio:models', action),
      join: (input: unknown) => ipcRenderer.invoke('oxlyc:audio:join', input),
      trim: (input: unknown) => ipcRenderer.invoke('oxlyc:audio:trim', input),
      cancelTrim: (requestId: string) => ipcRenderer.invoke('oxlyc:audio:trim:cancel', requestId),
    },
    video: {
      splitAudio: {
        onChanged: (callback: (change: import('../video/videoAudioSplitContract').VideoAudioSplitChange) => void) => {
          const listener = (_event: Electron.IpcRendererEvent, change: import('../video/videoAudioSplitContract').VideoAudioSplitChange) => callback(change)
          ipcRenderer.on('oxlyc:video:split:changed', listener)
          return () => { ipcRenderer.off('oxlyc:video:split:changed', listener) }
        },
        start: (input: unknown) => ipcRenderer.invoke('oxlyc:video:split:start', input),
        chooseTrack: (input: unknown) => ipcRenderer.invoke('oxlyc:video:split:choose', input),
        list: (input: unknown) => ipcRenderer.invoke('oxlyc:video:split:list', input),
        cancel: (input: unknown) => ipcRenderer.invoke('oxlyc:video:split:cancel', input),
        acknowledge: (input: unknown) => ipcRenderer.invoke('oxlyc:video:split:acknowledge', input),
      },
      extractFrame: (payload: unknown) =>
        ipcRenderer.invoke("oxlyc:video:extract-frame", payload) as Promise<{ url: string }>,
      extractFilmstrip: (payload: unknown) =>
        ipcRenderer.invoke("oxlyc:video:extract-filmstrip", payload) as Promise<{
          url: string;
          tiles: number;
          tileHeight: number;
        }>,
      detectShotCuts: (payload: unknown) =>
        ipcRenderer.invoke("oxlyc:video:detect-shot-cuts", payload) as Promise<unknown>,
      generateDepth: (payload: unknown) =>
        ipcRenderer.invoke("oxlyc:video:generate-depth", payload) as Promise<{
          url: string;
          assetId?: string;
          model: string;
        }>,
    },
    media: {
      assetInfo: (payload: unknown) => ipcRenderer.invoke("oxlyc:media:asset-info", payload) as Promise<unknown>,
    },
    previewCache: {
      onInvalidated: (cb: (payload: { projectId?: string }) => void) => {
        const listener = (_: unknown, payload: { projectId?: string }) => cb(payload);
        ipcRenderer.on('oxlyc:preview:invalidated', listener);
        return () => ipcRenderer.removeListener('oxlyc:preview:invalidated', listener);
      },
      lookup: (payload: unknown) => ipcRenderer.invoke('oxlyc:preview:lookup', payload),
      info: (id: string) => ipcRenderer.invoke('oxlyc:preview:info', id),
      configure: (payload: unknown) => ipcRenderer.invoke('oxlyc:preview:configure', payload),
      clear: (id: string) => ipcRenderer.invoke('oxlyc:preview:clear', id),
      generate: (payload: unknown) => ipcRenderer.invoke('oxlyc:preview:generate', payload),
    },
    screenshot: {
      get: () => ipcRenderer.invoke("oxlyc:screenshot:get") as Promise<unknown>,
      set: (payload: unknown) => ipcRenderer.invoke("oxlyc:screenshot:set", payload) as Promise<unknown>,
      openPermissionSettings: () => ipcRenderer.invoke("oxlyc:screenshot:open-permission-settings") as Promise<unknown>,
      setTarget: (target: ScreenshotTarget | null) => ipcRenderer.invoke("oxlyc:screenshot:set-target", target),
      commit: (request: ScreenshotCommit) => ipcRenderer.invoke("oxlyc:screenshot:commit", request),
      discard: (id: string) => ipcRenderer.invoke("oxlyc:screenshot:discard", id),
      // 走查专用：对应的 handler 只在主进程 OXLYC_E2E=1 时注册，生产环境这里会直接 reject（门禁在主进程侧）。
      e2eCapture: () => ipcRenderer.invoke("oxlyc:screenshot:e2e-capture") as Promise<unknown>,
      onCaptured: (cb: (payload: ScreenshotPreview) => void) => {
        const listener = (_: unknown, value: ScreenshotPreview) => cb(value);
        ipcRenderer.on("oxlyc:screenshot:captured", listener);
        return () => ipcRenderer.removeListener("oxlyc:screenshot:captured", listener);
      },
      onDenied: (cb: (payload: { screenAccess: string }) => void) => {
        const listener = (_: unknown, value: { screenAccess: string }) => cb(value);
        ipcRenderer.on("oxlyc:screenshot:denied", listener);
        return () => ipcRenderer.removeListener("oxlyc:screenshot:denied", listener);
      },
      onFailed: (cb: (payload: { reason: string }) => void) => {
        const listener = (_: unknown, value: { reason: string }) => cb(value);
        ipcRenderer.on("oxlyc:screenshot:failed", listener);
        return () => ipcRenderer.removeListener("oxlyc:screenshot:failed", listener);
      },
    },
    image: {
      decomposeLayers: (payload: unknown) =>
        ipcRenderer.invoke("oxlyc:image:decompose-layers", payload) as Promise<{ layers: string[] }>,
    },
  };
}
