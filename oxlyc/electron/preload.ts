import type { PortableRuntimeSource, PortableRuntimeStatus } from './shared/portableRuntime';
import type { ScreenshotTarget, ScreenshotPreview, ScreenshotCommit } from './shared/canvasScreenshot';
import { contextBridge, ipcRenderer } from "electron";
import { createModelCatalogBridge } from './catalog/preloadBridge';
import { workspaceBridge } from './workspace/preloadBridge';
import { createWorkflowBridge } from './comfyui/workflowPreload';
import { createNativeCanvasBridge } from './ai/nativeCanvas/preload';
import type { LibtvCanvasMutation } from './catalog/libtvCanvasContract';
import { GENERATION_ACTIVITY_CHANNEL, type GenerationCanvasScope } from './shared/canvasGenerationDelivery';
import { DRAMA_OPEN_EVENT, type DramaLibraryRequest } from './shared/dramaAnalysisTool';
import { writingPreviewBridge } from './shared/writingPreviewDelivery';

type SyncResult<T> = { ok: true; value: T } | { ok: false; error: string };

function invokeSync<T>(channel: string, ...args: unknown[]): T {
  const result = ipcRenderer.sendSync(channel, ...args) as SyncResult<T>;
  if (!result || result.ok !== true) {
    throw new Error(result?.error || `Desktop IPC failed: ${channel}`);
  }
  return result.value;
}

ipcRenderer.on(DRAMA_OPEN_EVENT, (_event, request: DramaLibraryRequest & { projectId: string }) => {
  contextBridge.executeInMainWorld({
    func: (name: string, detail: DramaLibraryRequest & { projectId: string }) => window.dispatchEvent(new CustomEvent(name, { detail })),
    args: [DRAMA_OPEN_EVENT, request],
  });
});

contextBridge.exposeInMainWorld("oxlycDesktop", {
  nativeCanvas: createNativeCanvasBridge(ipcRenderer),
  blockingBatch: {
    preview: (q: {projectId: string}) => ipcRenderer.invoke('oxlyc:blocking-batch:preview', q),
    start: (q: import('./shared/blockingBatch').BlockingBatchRequest) => ipcRenderer.invoke('oxlyc:blocking-batch:start', q),
  },
  blockingGeneration: {
    previewLocalDraft: (q: { projectId: string; sceneId: string }) => ipcRenderer.invoke('oxlyc:blocking-generation:preview-local', q),
    prepare: (q: { projectId: string; sceneId: string; canvasId?: string }) => ipcRenderer.invoke('oxlyc:blocking-generation:prepare', q),
    start: (q: import('./shared/blockingGeneration').BlockingGenerationRequest) => ipcRenderer.invoke('oxlyc:blocking-generation:start', q),
    recover: (q: { projectId: string; sceneId: string }) => ipcRenderer.invoke('oxlyc:blocking-generation:recover', q),
    list: (q: { projectId: string }) => ipcRenderer.invoke('oxlyc:blocking-generation:list', q),
    onChanged: (callback: (job: import('./shared/blockingGeneration').BlockingGenerationJob) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, job: import('./shared/blockingGeneration').BlockingGenerationJob) => callback(job)
      ipcRenderer.on('oxlyc:blocking-generation:changed', listener)
      return () => { ipcRenderer.off('oxlyc:blocking-generation:changed', listener) }
    },
  },
  sceneBlocking: {
    diagramUrls: (q: { projectId: string }) => ipcRenderer.invoke('oxlyc:scene-blocking:diagram-urls', q),
    list: (q: { projectId: string }) => ipcRenderer.invoke('oxlyc:scene-blocking:list', q),
    inspect: (q: import('./shared/sceneBlocking').SceneBlockingLookup) => ipcRenderer.invoke('oxlyc:scene-blocking:inspect', q),
    inspectForShot: (q: import('./shared/sceneBlocking').SceneBlockingLookup) => ipcRenderer.invoke('oxlyc:scene-blocking:inspect-shot', q),
    inspectForShots: (q: import('./shared/sceneBlocking').ShotReferenceBatch) => ipcRenderer.invoke('oxlyc:scene-blocking:inspect-shots', q),
    inspectForEditor: (q: import('./shared/sceneBlocking').SceneBlockingLookup) => ipcRenderer.invoke('oxlyc:scene-blocking:inspect-editor', q),
    save: (q: import('./shared/sceneBlocking').SceneBlockingSave) => ipcRenderer.invoke('oxlyc:scene-blocking:save', q),
    adoptImage: (q: import('./shared/sceneBlocking').SceneBlockingAdopt) => ipcRenderer.invoke('oxlyc:scene-blocking:adopt', q),
    onChanged: (callback: (value: import('./shared/sceneBlocking').SceneBlockingChange) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, value: import('./shared/sceneBlocking').SceneBlockingChange) => callback(value)
      ipcRenderer.on('oxlyc:scene-blocking:changed', listener)
      return () => { ipcRenderer.off('oxlyc:scene-blocking:changed', listener) }
    },
  },
  comfyuiWorkflow: createWorkflowBridge(ipcRenderer),
  music: {
    open: () => ipcRenderer.invoke('oxlyc:music:open'),
    getSettings: () => ipcRenderer.invoke('oxlyc:music:settings-get'),
    refreshModels: () => ipcRenderer.invoke('oxlyc:music:models-refresh'),
    createVoice: (value: unknown) => ipcRenderer.invoke('oxlyc:music:voice-create', value),
    listVoices: () => ipcRenderer.invoke('oxlyc:music:voices-list'),
    deleteVoice: (value: unknown) => ipcRenderer.invoke('oxlyc:music:voice-delete', value),
    setSettings: (value: unknown) => ipcRenderer.invoke('oxlyc:music:settings-set', value),
    setTarget: (value: unknown) => ipcRenderer.send('oxlyc:music:target', value),
    acknowledge: (requestId: string, error?: string) => ipcRenderer.send('oxlyc:music:ack', { requestId, error }),
    onDelivery: (callback: (value: unknown) => void) => {
      const listener = (_event: unknown, value: unknown) => callback(value);
      ipcRenderer.on('oxlyc:music:deliver', listener);
      return () => ipcRenderer.removeListener('oxlyc:music:deliver', listener);
    },
  },
  platform: process.platform,
  i18n: {
    setLocale: (locale: "zh-CN" | "en") => ipcRenderer.send("oxlyc:i18n:set-locale", locale),
    // 首启探测系统语言用；拿不到就返回 ""（渲染层据此回落默认语言，绝不抛断首帧）。
    // 测试铁律：E2E/走查默认关探测（否则跟随 CI 机器系统语言 → 全批中文选择器测试崩），
    // 回落默认中文；仅「首启语言探测」专项走查显式 OXLYC_TEST_SYSTEM_LOCALE=1 才真探测。
    getSystemLocale: (): string => {
      if (process.env.OXLYC_E2E === "1" && process.env.OXLYC_TEST_SYSTEM_LOCALE !== "1") return "";
      try {
        return invokeSync<string>("oxlyc:i18n:get-system-locale");
      } catch {
        return "";
      }
    },
  },
  // 窗口控制（Windows 自绘标题栏用；mac 原生 chrome 不调用）。窄面：仅 min/max/close + 最大化态订阅。
  window: {
    minimize: () => ipcRenderer.invoke("oxlyc:window:minimize"),
    setColorScheme: (scheme: "light" | "dark") => ipcRenderer.send("oxlyc:window:set-color-scheme", scheme),
    maximize: () => ipcRenderer.invoke("oxlyc:window:maximize"),
    setFullscreen: (fullscreen: boolean) => ipcRenderer.invoke("oxlyc:window:set-fullscreen", fullscreen),
    getFullscreen: () => ipcRenderer.invoke("oxlyc:window:get-fullscreen"),
    close: () => ipcRenderer.invoke("oxlyc:window:close"),
    confirmClose: (requestId: string) =>
      ipcRenderer.send("oxlyc:window:close-response", { requestId, confirmed: true }),
    cancelClose: (requestId: string) =>
      ipcRenderer.send("oxlyc:window:close-response", { requestId, confirmed: false }),
    onCloseRequest: (cb: (payload: { requestId: string; hasDramaDraft?: boolean }) => void) => {
      const listener = (_: unknown, payload: { requestId: string; hasDramaDraft?: boolean }) => cb(payload);
      ipcRenderer.on("oxlyc:window:close-request", listener);
      return () => ipcRenderer.removeListener("oxlyc:window:close-request", listener);
    },
    onMaximized: (cb: (maximized: boolean) => void) => {
      const listener = (_: unknown, v: boolean) => cb(v);
      ipcRenderer.on("oxlyc:window:maximized", listener);
      return () => ipcRenderer.removeListener("oxlyc:window:maximized", listener);
    },
    onFullscreenChanged: (cb: (fullscreen: boolean) => void) => {
      const listener = (_: unknown, fullscreen: boolean) => cb(fullscreen);
      ipcRenderer.on("oxlyc:window:fullscreen", listener);
      return () => ipcRenderer.removeListener("oxlyc:window:fullscreen", listener);
    },
    onCanvasZoomShortcut: (cb: (direction: -1 | 1) => void) => {
      const listener = (_: unknown, direction: -1 | 1) => cb(direction);
      ipcRenderer.on("oxlyc:canvas:zoom-shortcut", listener);
      return () => ipcRenderer.removeListener("oxlyc:canvas:zoom-shortcut", listener);
    },
  },
  logRendererCrash: (message: unknown) => ipcRenderer.send("oxlyc:log:renderer-crash", message),
  app: {
    onServicesReady: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on('oxlyc:startup:services-ready', listener);
      return () => ipcRenderer.removeListener('oxlyc:startup:services-ready', listener);
    },
    reopenLibraryWindow: () => ipcRenderer.send("oxlyc:app:reopen-library-window"),
    hardReloadWindow: () => ipcRenderer.send("oxlyc:app:hard-reload-window"),
  },
  settings: {
    interfaceScale: {
      get: () => ipcRenderer.invoke('oxlyc:settings:interface-scale-get'),
      preview: value => ipcRenderer.invoke('oxlyc:settings:interface-scale-preview', value),
      set: value => ipcRenderer.invoke('oxlyc:settings:interface-scale-set', value),
      onChange: callback => {
        const listener = (_event: Electron.IpcRendererEvent, state: import('./shared/interfaceScale').InterfaceScaleState) => callback(state)
        ipcRenderer.on('oxlyc:settings:interface-scale-changed', listener)
        return () => ipcRenderer.off('oxlyc:settings:interface-scale-changed', listener)
      },
    } satisfies import('./shared/interfaceScale').InterfaceScaleBridge,
    graphics: {
      get: () => ipcRenderer.invoke("oxlyc:settings:graphics-get"),
      set: (payload: unknown) => ipcRenderer.invoke("oxlyc:settings:graphics-set", payload),
    },
    projectLocation: {
      get: () => ipcRenderer.invoke("oxlyc:settings:project-location-get"),
      pick: () => ipcRenderer.invoke("oxlyc:settings:project-location-pick"),
      reset: () => ipcRenderer.invoke("oxlyc:settings:project-location-reset"),
      reveal: () => ipcRenderer.invoke("oxlyc:settings:project-location-reveal"),
    },
    notifications: {
      get: () => ipcRenderer.invoke("oxlyc:settings:notifications-get"),
      set: (payload: unknown) => ipcRenderer.invoke("oxlyc:settings:notifications-set", payload),
    },
    collaboration: {
      get: () => ipcRenderer.invoke("oxlyc:settings:collaboration-get"),
      set: (payload: unknown) => ipcRenderer.invoke("oxlyc:settings:collaboration-set", payload),
    },
    crewAcceptance: {
      get: () => ipcRenderer.invoke("oxlyc:settings:crew-acceptance-get"),
      set: (payload: unknown) => ipcRenderer.invoke("oxlyc:settings:crew-acceptance-set", payload),
    },
  },
  nativeAccountNetwork: {
    get: (provider: string) => ipcRenderer.invoke('oxlyc:native-account-network:get', provider),
    set: (provider: string, followGlobalProxy: boolean) => ipcRenderer.invoke('oxlyc:native-account-network:set', { provider, followGlobalProxy }),
  },
  proxy: {
    get: () => ipcRenderer.invoke("oxlyc:proxy:get"),
    set: (payload: unknown) => ipcRenderer.invoke("oxlyc:proxy:set", payload),
    test: () => ipcRenderer.invoke("oxlyc:proxy:test"),
  },
  workspace: workspaceBridge,
  script: {
    import: () => ipcRenderer.invoke("oxlyc:script:import"),
    extract: (name: string, bytes: ArrayBuffer) => ipcRenderer.invoke("oxlyc:script:extract", name, bytes),
  },
  // 系统通知：任务跑完且窗口失焦时才发（判失焦在渲染层，主进程只负责发+点击拉回窗口）。
  notifications: {
    show: (payload: unknown) => ipcRenderer.invoke("oxlyc:notifications:show", payload),
  },
  projects: {
    rename: (projectId: string, name: string) => ipcRenderer.invoke('oxlyc:projects:rename', projectId, name),
    resetTaskHistory: (projectId: string) => ipcRenderer.invoke('oxlyc:projects:reset-task-history', projectId),
    list: () => invokeSync("oxlyc:projects:list"),
    listAsync: () => ipcRenderer.invoke("oxlyc:projects:list-async"),
    create: (record: unknown) => invokeSync("oxlyc:projects:create", record),
    read: (projectId: string) => invokeSync("oxlyc:projects:read", projectId),
    readAsync: (projectId: string) => ipcRenderer.invoke("oxlyc:projects:read-async", projectId),
    diagnose: (projectId: string) => ipcRenderer.invoke("oxlyc:projects:diagnose", projectId),
    recover: (projectId: string) => ipcRenderer.invoke("oxlyc:projects:recover", projectId),
    save: (projectId: string, record: unknown) => invokeSync("oxlyc:projects:save", projectId, record),
    saveAsync: (projectId: string, record: unknown) =>
      ipcRenderer.invoke("oxlyc:projects:save-async", projectId, record),
    delete: (projectId: string) => invokeSync("oxlyc:projects:delete", projectId),
    deleteAsync: (projectId: string) => ipcRenderer.invoke("oxlyc:projects:delete-async", projectId),
  },
  productionRuns: {
    exportSceneClips: (payload: unknown) => ipcRenderer.invoke("oxlyc:production-runs:export-clips", payload),
    list: (projectId: string) => ipcRenderer.invoke("oxlyc:production-runs:list", { projectId }),
    read: (projectId: string, runId: string) => ipcRenderer.invoke("oxlyc:production-runs:read", { projectId, runId }),
    createDraft: (payload: unknown) => ipcRenderer.invoke("oxlyc:production-runs:create-draft", payload),
    command: (projectId: string, runId: string, command: unknown) =>
      ipcRenderer.invoke("oxlyc:production-runs:command", { projectId, runId, command }),
    events: (projectId: string, runId: string, afterCursor: number) =>
      ipcRenderer.invoke("oxlyc:production-runs:events", { projectId, runId, afterCursor }),
  },
  dramaAssets: {
    focusWindow: (target: "canvas" | "library") => ipcRenderer.send("oxlyc:drama-assets:focus-window", target),
    closeLibraryWindow: () => ipcRenderer.send("oxlyc:drama-assets:close-library-window"),
    onLibraryWindowChanged: (listener: () => void) => {
      const notify = () => listener()
      ipcRenderer.on('oxlyc:drama-assets:window-changed', notify)
      return () => { ipcRenderer.removeListener('oxlyc:drama-assets:window-changed', notify) }
    },
    onAnalysisCardsPublished: (callback: (projectId: string) => void) => {
      const notify = (_event: Electron.IpcRendererEvent, projectId: string) => callback(projectId)
      ipcRenderer.on('oxlyc:drama-assets:analysis-cards-published', notify)
      return () => { ipcRenderer.removeListener('oxlyc:drama-assets:analysis-cards-published', notify) }
    },
    writeWithApi: (projectId: string, requestId: string, apiId: string, prompt: string, attachments?: import('./shared/canvasAttachments').CanvasAssistantAttachment[]) =>
      ipcRenderer.invoke('oxlyc:drama-assets:write-with-api', projectId, requestId, apiId, prompt, attachments),
    cancelWritingApi: (projectId: string, requestId: string) =>
      ipcRenderer.invoke('oxlyc:drama-assets:cancel-writing-api', projectId, requestId),
    listExecutionApis: (projectId: string, draftToken?: string) => ipcRenderer.invoke('oxlyc:drama-assets:execution-apis', projectId, draftToken),
    runExecutionApi: (projectId: string, draftToken: string, apiId: string, prompt: string, attachments?: import('./shared/canvasAttachments').CanvasAssistantAttachment[]) =>
      ipcRenderer.invoke('oxlyc:drama-assets:run-api', projectId, draftToken, apiId, prompt, attachments),
    videoAssetDirectory: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:video-directory', projectId),
    videoLibraryState: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:video-directory', projectId, 'library'),
    videoReferenceState: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:video-directory', projectId, true),
    analyses: (id: string) => ipcRenderer.invoke('oxlyc:drama-assets:analyses', id),
    analysis: (id: string, task: string) => ipcRenderer.invoke('oxlyc:drama-assets:analysis', id, task),
    analysisPrompts: (id: string, task: string, revision: number, raw: Record<string,unknown>) => ipcRenderer.invoke('oxlyc:drama-assets:analysis-prompts', id, task, revision, raw),
    publishAnalysisCards: (id: string, task: string, revision: number) => ipcRenderer.invoke('oxlyc:drama-assets:publish-analysis-cards', id, task, revision),
    prepareAnalysis: (id: string, task: string) => ipcRenderer.invoke('oxlyc:drama-assets:analysis-import', id, task),
    beginDraft: (projectId: string, revision: number) => ipcRenderer.invoke('oxlyc:drama-assets:begin-draft', projectId, revision),
    endDraft: (projectId: string, token: string) => ipcRenderer.invoke('oxlyc:drama-assets:end-draft', projectId, token),
    skillInfo: (projectId: string, skillId: string, readPromptMaterials?: boolean) => ipcRenderer.invoke('oxlyc:drama-assets:skill-info', projectId, skillId, readPromptMaterials),
    promptSkill: (projectId: string, skillId: string) => ipcRenderer.invoke('oxlyc:drama-assets:prompt-skill', projectId, skillId),
    bindWritingSkill: (projectId: string, skillId: string, fingerprint?: string, draftToken?: string) => ipcRenderer.invoke('oxlyc:drama-assets:bind-writing-skill', projectId, skillId, fingerprint, draftToken),
    readWritingSkillFile: (projectId: string, boundId: string, path: string, draftToken?: string) => ipcRenderer.invoke('oxlyc:drama-assets:read-writing-file', projectId, boundId, path, draftToken),
    getWritingDefault: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:writing-default', projectId),
    listWritingSkills: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:list-writing-skills', projectId),
    importWritingSkill: (projectId: string, kind: 'file' | 'directory') => ipcRenderer.invoke('oxlyc:drama-assets:import-writing-skill', projectId, kind),
    deleteWritingSkill: (projectId: string, skillId: string) => ipcRenderer.invoke('oxlyc:drama-assets:delete-writing-skill', projectId, skillId),
    onWritingSkillsChanged: (callback: () => void) => {
      const changed = () => callback()
      ipcRenderer.on('oxlyc:drama-assets:writing-skills-changed', changed)
      return () => ipcRenderer.removeListener('oxlyc:drama-assets:writing-skills-changed', changed)
    },
    chooseWritingDirectory: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:choose-writing-directory', projectId),
    openWritingDirectory: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:open-writing-directory', projectId),
    setWritingDefault: (projectId: string, skillId: string) => ipcRenderer.invoke('oxlyc:drama-assets:set-writing-default', projectId, skillId),
    savePromptFile: (projectId: string, title: string, markdown: string, draftToken?: string) =>
      ipcRenderer.invoke('oxlyc:drama-assets:save-prompt-file', projectId, title, markdown, draftToken),
    renderSkill: (projectId: string, raw: unknown, script?: string) => ipcRenderer.invoke('oxlyc:drama-assets:render-skill', projectId, raw, script),
    readDraft: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:read-draft', projectId),
    readWritingPreview: (id: string, scope: string) => ipcRenderer.invoke('oxlyc:drama-assets:read-writing-preview', id, scope),
    ...writingPreviewBridge((id, scope, revision, value) => ipcRenderer.invoke('oxlyc:drama-assets:save-writing-preview', id, scope, revision, value)),
    hasPendingDraft: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:has-pending-draft', projectId),
    saveDraft: (projectId: string, revision: number, value: unknown) => ipcRenderer.invoke('oxlyc:drama-assets:save-draft', projectId, revision, value),
    backup: (projectId: string, restore: boolean) => ipcRenderer.invoke('oxlyc:drama-assets:backup', projectId, restore),
    read: (projectId: string) => ipcRenderer.invoke('oxlyc:drama-assets:read', projectId),
    write: (projectId: string, expectedRevision: number, data: unknown, finishDraftRevision?: number, analysis?: import('./shared/drama/projectAnalysis').AnalysisImportGuard) =>
      ipcRenderer.invoke('oxlyc:drama-assets:write', projectId, expectedRevision, data, finishDraftRevision, analysis),
    image: (projectId: string, name: string, input: string | ArrayBuffer) =>
      ipcRenderer.invoke('oxlyc:drama-assets:image', projectId, name, input),
    prepareNamedImage: (projectId: string, mediaKey: string, name: string) =>
      ipcRenderer.invoke('oxlyc:drama-assets:prepare-named-image', projectId, mediaKey, name),
    recoverOriginal: (projectId: string, mediaKey: string) =>
      ipcRenderer.invoke('oxlyc:drama-assets:recover-original', projectId, mediaKey),
    export: (projectId: string, name: string, contents: string) =>
      ipcRenderer.invoke('oxlyc:drama-assets:export', projectId, name, contents),
  },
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
      onChanged: (callback: (change: import('./video/videoAudioSplitContract').VideoAudioSplitChange) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, change: import('./video/videoAudioSplitContract').VideoAudioSplitChange) => callback(change)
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
  dreamina: {
    status: () => ipcRenderer.invoke("oxlyc:dreamina:status"),
    loginStart: () => ipcRenderer.invoke("oxlyc:dreamina:login-start"),
    loginPoll: (deviceCode: string) => ipcRenderer.invoke("oxlyc:dreamina:login-poll", deviceCode),
    logout: () => ipcRenderer.invoke("oxlyc:dreamina:logout"),
    install: () => ipcRenderer.invoke("oxlyc:dreamina:install"),
  },
  tapnow: {
    status: () => ipcRenderer.invoke('oxlyc:tapnow:status'),
    login: (site: 'media' | 'ai') => ipcRenderer.invoke('oxlyc:tapnow:login', site),
    refresh: () => ipcRenderer.invoke('oxlyc:tapnow:refresh'),
    cancel: () => ipcRenderer.invoke('oxlyc:tapnow:cancel'),
    disconnect: () => ipcRenderer.invoke('oxlyc:tapnow:disconnect'),
  },
  libtvMcp: {
    status: () => ipcRenderer.invoke('oxlyc:libtv-mcp:status'),
    loginStart: () => ipcRenderer.invoke('oxlyc:libtv-mcp:login'),
    cancelLogin: () => ipcRenderer.invoke('oxlyc:libtv-mcp:cancel-login'),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('oxlyc:libtv-mcp:set-enabled', enabled),
    logout: () => ipcRenderer.invoke('oxlyc:libtv-mcp:logout'),
  },
  creativeMedia: {
    status: (p: import('./catalog/creativeMediaContract').CreativeProvider) => ipcRenderer.invoke('oxlyc:creative:status', p),
    login: () => ipcRenderer.invoke('oxlyc:creative:login'),
    saveKey: (p: import('./catalog/creativeMediaContract').CreativeProvider, key: string) => ipcRenderer.invoke('oxlyc:creative:key', p, key),
    disconnect: (p: import('./catalog/creativeMediaContract').CreativeProvider) => ipcRenderer.invoke('oxlyc:creative:disconnect', p),
    sync: (p: import('./catalog/creativeMediaContract').CreativeProvider) => ipcRenderer.invoke('oxlyc:creative:sync', p),
    projects: (id: string) => ipcRenderer.invoke('oxlyc:creative:projects', id),
    select: (input: import('./catalog/creativeMediaContract').CreativeSelection) => ipcRenderer.invoke('oxlyc:creative:select', input),
    createProject: (input: import('./catalog/canvasCreation').CanvasCreationInput) => ipcRenderer.invoke('oxlyc:creative:create-project', input),
    open: (p: import('./catalog/creativeMediaContract').CreativeProvider, projectId?: string, jobId?: string) => ipcRenderer.invoke('oxlyc:creative:open', p, projectId, jobId),
    jobs: (p: import('./catalog/creativeMediaContract').CreativeProvider, id: string) => ipcRenderer.invoke('oxlyc:creative:jobs', p, id),
    confirmPlan: (projectId: string, jobId: string, scope: string) => ipcRenderer.invoke('oxlyc:creative:confirm', projectId, jobId, scope),
  },
  mediaCli: {
    status: (p: import('./catalog/mediaCliContract').MediaCliProvider) => ipcRenderer.invoke('oxlyc:media-cli:status', p),
    install: (p: import('./catalog/mediaCliContract').MediaCliProvider) => ipcRenderer.invoke('oxlyc:media-cli:install', p),
    login: (p: import('./catalog/mediaCliContract').MediaCliProvider) => ipcRenderer.invoke('oxlyc:media-cli:login', p),
    logout: (p: import('./catalog/mediaCliContract').MediaCliProvider) => ipcRenderer.invoke('oxlyc:media-cli:logout', p),
    syncModels: (p: import('./catalog/mediaCliContract').MediaCliProvider) => ipcRenderer.invoke('oxlyc:media-cli:sync', p),
    canvases: (p: import('./catalog/mediaCliContract').MediaCliProvider, id: string, space?: string) => ipcRenderer.invoke('oxlyc:media-cli:canvases', p, id, space),
    selectCanvas: (p: import('./catalog/mediaCliContract').MediaCliProvider, input: import('./catalog/mediaCliContract').MediaCliSelection) => ipcRenderer.invoke('oxlyc:media-cli:select', p, input),
    createCanvas: (p: import('./catalog/mediaCliContract').MediaCliProvider, input: import('./catalog/mediaCliContract').MediaCliCreate) => ipcRenderer.invoke('oxlyc:media-cli:create', p, input),
    openCanvas: (p: import('./catalog/mediaCliContract').MediaCliProvider, input: import('./catalog/mediaCliContract').MediaCliSelection) => ipcRenderer.invoke('oxlyc:media-cli:open', p, input),
  },
  updream: {
    status: () => ipcRenderer.invoke('oxlyc:updream:status'),
    install: () => ipcRenderer.invoke('oxlyc:updream:install'),
    login: (input: import('./catalog/updreamContract').UpdreamLoginInput) => ipcRenderer.invoke('oxlyc:updream:login', input),
    openKeyPage: () => ipcRenderer.invoke('oxlyc:updream:open-key-page'),
    logout: () => ipcRenderer.invoke('oxlyc:updream:logout'),
    syncModels: () => ipcRenderer.invoke('oxlyc:updream:sync-models'),
    canvases: (projectId: string) => ipcRenderer.invoke('oxlyc:updream:canvases', projectId),
    selectCanvas: (input: import('./catalog/updreamContract').UpdreamCanvasInput) => ipcRenderer.invoke('oxlyc:updream:canvas-select', input),
    createCanvas: (input: import('./catalog/updreamContract').UpdreamCanvasInput) => ipcRenderer.invoke('oxlyc:updream:canvas-create', input),
    openCanvas: (input: import('./catalog/updreamContract').UpdreamCanvasInput) => ipcRenderer.invoke('oxlyc:updream:canvas-open', input),
  },
  oiioii: {
    status: () => ipcRenderer.invoke('oxlyc:oiioii:status'),
    install: () => ipcRenderer.invoke('oxlyc:oiioii:install'),
    login: () => ipcRenderer.invoke('oxlyc:oiioii:login'),
    logout: () => ipcRenderer.invoke('oxlyc:oiioii:logout'),
    syncModels: () => ipcRenderer.invoke('oxlyc:oiioii:sync-models'),
    canvases: (projectId: string) => ipcRenderer.invoke('oxlyc:oiioii:canvases', projectId),
    selectCanvas: (input: import('./catalog/oiioiiContract').OiioiiCanvasInput) => ipcRenderer.invoke('oxlyc:oiioii:canvas-select', input),
    createCanvas: (input: import('./catalog/oiioiiContract').OiioiiCanvasInput) => ipcRenderer.invoke('oxlyc:oiioii:canvas-create', input),
    openCanvas: (input: import('./catalog/oiioiiContract').OiioiiCanvasInput) => ipcRenderer.invoke('oxlyc:oiioii:canvas-open', input),
  },
  libtv: {
    video: {
      models: () => ipcRenderer.invoke('oxlyc:libtv:video-models'),
      start: (input: import('./catalog/libtvVideoContract').LibtvVideoInput) => ipcRenderer.invoke('oxlyc:libtv:video-start', input),
      get: (input: { requestId: string; projectId: string }) => ipcRenderer.invoke('oxlyc:libtv:video-get', input),
    },
    canvases: {
      list: () => ipcRenderer.invoke('oxlyc:libtv:canvases'),
      create: (input: LibtvCanvasMutation) => ipcRenderer.invoke('oxlyc:libtv:canvas-create', input),
      select: (input: LibtvCanvasMutation) => ipcRenderer.invoke('oxlyc:libtv:canvas-select', input),
      rename: (input: LibtvCanvasMutation) => ipcRenderer.invoke('oxlyc:libtv:canvas-rename', input),
      open: (input: LibtvCanvasMutation) => ipcRenderer.invoke('oxlyc:libtv:canvas-open', input),
    },
    status: () => ipcRenderer.invoke("oxlyc:libtv:status"),
    diagnostics: () => ipcRenderer.invoke('oxlyc:libtv:diagnostics'),
    syncModels: (force?: boolean) => ipcRenderer.invoke("oxlyc:libtv:sync-models", force),
    install: () => ipcRenderer.invoke("oxlyc:libtv:install"),
    loginStart: () => ipcRenderer.invoke("oxlyc:libtv:login-start"),
    logout: () => ipcRenderer.invoke("oxlyc:libtv:logout"),
  },
  sixhome: {
    syncModels: () => ipcRenderer.invoke("oxlyc:sixhome:sync-models"),
    status: () => ipcRenderer.invoke("oxlyc:sixhome:status"),
    login: (input: { username: string; password: string; remember?: boolean }) =>
      ipcRenderer.invoke("oxlyc:sixhome:login", input),
    logout: () => ipcRenderer.invoke("oxlyc:sixhome:logout"),
    setConnectionMode: (mode: 'http' | 'browser') =>
      ipcRenderer.invoke("oxlyc:sixhome:connection-mode", mode),
  },
  qoderAgent: {
    configure: (config: { model?: string; executablePath?: string; reasoningEffort?: string }) => ipcRenderer.invoke('oxlyc:qoder-agent:configure', config),
    chooseExecutable: () => ipcRenderer.invoke('oxlyc:qoder-agent:choose-executable'),
    status: (force?: boolean) => ipcRenderer.invoke("oxlyc:qoder-agent:status", force),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke("oxlyc:qoder-agent:set-enabled", { enabled }),
    login: () => ipcRenderer.invoke("oxlyc:qoder-agent:login"),
  },
  workbuddyAgent: {
    configure: (config: { model?: string; executablePath?: string; reasoningEffort?: string }) => ipcRenderer.invoke('oxlyc:workbuddy-agent:configure', config),
    chooseExecutable: () => ipcRenderer.invoke('oxlyc:workbuddy-agent:choose-executable'),
    status: (force?: boolean) => ipcRenderer.invoke('oxlyc:workbuddy-agent:status', force),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('oxlyc:workbuddy-agent:set-enabled', { enabled }),
    login: () => ipcRenderer.invoke('oxlyc:workbuddy-agent:login'),
  },
  nativeMedia: {
    status: (provider: string, force?: boolean) => ipcRenderer.invoke('oxlyc:native-media:status', provider, force),
    setEnabled: (provider: string, kind: string, enabled: boolean) => ipcRenderer.invoke('oxlyc:native-media:enable', provider, kind, enabled),
    doubaoProjectChat: (enabled?: boolean) => ipcRenderer.invoke('oxlyc:native-media:doubao-project-chat', enabled),
    reviewDoubaoVideo: (payload: unknown) => ipcRenderer.invoke('oxlyc:native-media:review-doubao-video', payload),
    confirmDoubaoVideo: (payload: unknown) => ipcRenderer.invoke('oxlyc:native-media:confirm-doubao-video', payload),
  },
  codexAgent: {
    status: (force?: boolean) => ipcRenderer.invoke('oxlyc:codex-agent:status', force),
    models: (force?: boolean) => ipcRenderer.invoke('oxlyc:codex-agent:models', force),
    configure: (input: { model?: string; reasoningEffort?: string }) => ipcRenderer.invoke('oxlyc:codex-agent:configure', input),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('oxlyc:codex-agent:set-enabled', { enabled }),
    login: () => ipcRenderer.invoke('oxlyc:codex-agent:login'),
  },
  antigravityAgent: {
    status: (force?: boolean) => ipcRenderer.invoke('oxlyc:antigravity-agent:status', force),
    models: (force?: boolean) => ipcRenderer.invoke('oxlyc:antigravity-agent:models', force),
    configure: (input: { model?: string; reasoningEffort?: string }) => ipcRenderer.invoke('oxlyc:antigravity-agent:configure', input),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('oxlyc:antigravity-agent:set-enabled', { enabled }),
    login: () => ipcRenderer.invoke('oxlyc:antigravity-agent:login'),
  },
  doubaoAgent: {
    status: (force?: boolean) => ipcRenderer.invoke('oxlyc:doubao-agent:status', force),
    models: (force?: boolean) => ipcRenderer.invoke('oxlyc:doubao-agent:models', force),
    configure: (input: { model?: string }) => ipcRenderer.invoke('oxlyc:doubao-agent:configure', input),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('oxlyc:doubao-agent:set-enabled', { enabled }),
    login: () => ipcRenderer.invoke('oxlyc:doubao-agent:login'),
  },
  scene3d: {
    framesToVideo: (payload: unknown) =>
      ipcRenderer.invoke("oxlyc:scene3d:frames-to-video", payload) as Promise<{ url: string; assetId?: string }>,
  },
  tasks: {
    run: async (payload: unknown, onTextProgress?: (count: number) => void) => {
      if (!onTextProgress) return ipcRenderer.invoke("oxlyc:tasks:run", payload);
      const id = crypto.randomUUID();
      const channel = 'oxlyc:tasks:text:count:' + id;
      const listener = (_event: unknown, count: number) => onTextProgress(count);
      ipcRenderer.on(channel, listener);
      try { return await ipcRenderer.invoke("oxlyc:tasks:run", payload, id); }
      finally { ipcRenderer.removeListener(channel, listener); }
    },
    result: (payload: unknown) => ipcRenderer.invoke("oxlyc:tasks:result", payload),
    previewCost: (payload: unknown) => ipcRenderer.invoke("oxlyc:tasks:preview-cost", payload),
    // 付费守卫：真人确认后铸一次性令牌（绑 nodeIds），返回不透明 grantId 随生成请求下传。
    grantSpend: (payload: unknown) => ipcRenderer.invoke("oxlyc:tasks:grant-spend", payload) as Promise<{ grantId: string }>,
    // 文本任务流式（逐 token）：start 返回 streamId，onTextEvent 收 delta/done/error。
    runTextStream: (payload: unknown) =>
      ipcRenderer.invoke("oxlyc:tasks:text:stream", payload) as Promise<{ streamId: string }>,
    cancelTextStream: (streamId: string) => ipcRenderer.invoke("oxlyc:tasks:text:cancel", { streamId }),
    onTextEvent: (streamId: string, callback: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: { streamId: string; event: unknown }) => {
        if (payload && payload.streamId === streamId) callback(payload.event);
      };
      ipcRenderer.on("oxlyc:tasks:text:event", listener as never);
      return () => {
        ipcRenderer.removeListener("oxlyc:tasks:text:event", listener as never);
      };
    },
    // ComfyUI ws 进度桥（P 轨）：watch 登记 → 主进程推 progress/preview/queue/done；interrupt=取消。
    comfyuiWatch: (payload: unknown) => ipcRenderer.invoke("oxlyc:tasks:comfyui:watch", payload),
    comfyuiUnwatch: (promptId: string) => ipcRenderer.invoke("oxlyc:tasks:comfyui:unwatch", promptId),
    comfyuiInterrupt: (promptId: string) => ipcRenderer.invoke("oxlyc:tasks:comfyui:interrupt", promptId),
    onComfyuiProgress: (callback: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: unknown) => callback(payload);
      ipcRenderer.on("oxlyc:tasks:comfyui:progress", listener as never);
      return () => {
        ipcRenderer.removeListener("oxlyc:tasks:comfyui:progress", listener as never);
      };
    },
  },
  events: {
    append: (projectId: string, events: unknown[]) =>
      ipcRenderer.invoke("oxlyc:events:append", { projectId, events }) as Promise<{
        ok: boolean;
        count: number;
        lastSeq: number;
      }>,
    read: (projectId: string, fromSeq: number) =>
      ipcRenderer.invoke("oxlyc:events:read", { projectId, fromSeq }) as Promise<{ ok: boolean; events: unknown[] }>,
  },
  memory: {
    get: (projectId: string) =>
      ipcRenderer.invoke("oxlyc:memory:get", { projectId }) as Promise<{ ok: boolean; facts: unknown[] }>,
    update: (projectId: string, factId: string, patch: { text?: string; pinned?: boolean }) =>
      ipcRenderer.invoke("oxlyc:memory:update", { projectId, factId, patch }) as Promise<{
        ok: boolean;
        facts: unknown[];
      }>,
    remove: (projectId: string, factId: string) =>
      ipcRenderer.invoke("oxlyc:memory:remove", { projectId, factId }) as Promise<{ ok: boolean; facts: unknown[] }>,
    add: (projectId: string, text: string, kind?: string) =>
      ipcRenderer.invoke("oxlyc:memory:add", { projectId, text, kind }) as Promise<{ ok: boolean; facts: unknown[] }>,
  },
  roleKnowledge: {
    get: (projectId: string, roleId: string) =>
      ipcRenderer.invoke("oxlyc:role-knowledge:get", { projectId, roleId }) as Promise<{
        ok: boolean;
        entries: unknown[];
      }>,
    add: (projectId: string, roleId: string, text: string) =>
      ipcRenderer.invoke("oxlyc:role-knowledge:add", { projectId, roleId, text }) as Promise<{
        ok: boolean;
        entries: unknown[];
      }>,
    update: (projectId: string, roleId: string, entryId: string, patch: { text?: string; pinned?: boolean }) =>
      ipcRenderer.invoke("oxlyc:role-knowledge:update", { projectId, roleId, entryId, patch }) as Promise<{
        ok: boolean;
        entries: unknown[];
      }>,
    remove: (projectId: string, roleId: string, entryId: string) =>
      ipcRenderer.invoke("oxlyc:role-knowledge:remove", { projectId, roleId, entryId }) as Promise<{
        ok: boolean;
        entries: unknown[];
      }>,
  },
  roleProfiles: {
    migrateTextApis: (payload: Record<string, unknown>) => ipcRenderer.invoke('oxlyc:role-profiles:migrate-text-apis', payload),
    textApis: () => ipcRenderer.invoke('oxlyc:role-profiles:text-apis'),
    canvasTextApi: (preferred?: import('./catalog/textApiSelectionContract').TextApiDefault) => ipcRenderer.invoke('oxlyc:role-profiles:canvas-text-api', preferred),
    setDefaultTextApi: (ref: import('./catalog/textApiSelectionContract').TextApiDefault) => ipcRenderer.invoke('oxlyc:role-profiles:set-default-text-api', ref),
    codexLogin: () => ipcRenderer.invoke('oxlyc:role-profiles:codex-login'),
    codexSignIn: () => ipcRenderer.invoke('oxlyc:role-profiles:codex-sign-in'),
    list: (projectId: string) => ipcRenderer.invoke("oxlyc:role-profiles:list", { projectId }),
    create: (projectId: string, name: string) => ipcRenderer.invoke("oxlyc:role-profiles:create", { projectId, name }),
    delete: (projectId: string, roleId: string) =>
      ipcRenderer.invoke("oxlyc:role-profiles:delete", { projectId, roleId }),
    getSettings: (projectId: string, roleId: string) =>
      ipcRenderer.invoke("oxlyc:role-profiles:get-settings", { projectId, roleId }),
    restoreDefaults: (projectId: string, roleId: string) =>
      ipcRenderer.invoke('oxlyc:role-profiles:restore-defaults', { projectId, roleId }),
    saveSettings: (projectId: string, roleId: string, patch: Record<string, unknown>) =>
      ipcRenderer.invoke("oxlyc:role-profiles:save-settings", { projectId, roleId, patch }),
    nativeSkills: () => ipcRenderer.invoke("oxlyc:role-profiles:native-skills"),
  },
  kanban: {
    desktopApi: (request: Record<string, unknown>) => ipcRenderer.invoke("oxlyc:kanban:desktop-api", request),
    agentStatus: (projectId?: string) =>
      ipcRenderer.invoke("oxlyc:kanban:agent-status", projectId) as Promise<{
        ok: boolean;
        agents: Array<{
          assignee: string;
          displayName: string;
          status: "working" | "blocked" | "done" | "idle";
          connectivity?: "online" | "offline";
          activity?: "idle" | "a2a" | "kanban";
          outcome?: "none" | "responded" | "done" | "error" | "stopped";
          projectScope?: "current" | "other";
          activeProjectId?: string;
          activeProjectName?: string;
          boardId?: string;
          usage?: { inputTokens: number; outputTokens: number; totalTokens: number; deltaTokens?: number };
          runningTask?: string;
          lastDoneTask?: string;
          counts: { running: number; blocked: number; pending: number; done: number };
          tasks: Array<{
            id: string;
            title: string;
            body?: string | null;
            status: string;
            createdBy?: string | null;
            result?: string | null;
            sessionId?: string | null;
            startedAt?: number | null;
            completedAt?: number | null;
            createdAt?: number | null;
            updatedAt?: number | null;
            currentRunId?: number | null;
            projectId?: string;
            projectName?: string;
            boardId?: string;
            usage?: { inputTokens: number; outputTokens: number; totalTokens: number; deltaTokens?: number };
          }>;
          diagnostic?: {
            phase: "running" | "thinking" | "tool" | "waiting" | "blocked" | "error" | "done" | "idle";
            latestActivity?: string;
            latestActivityAt?: number;
            lastError?: string;
            lastErrorAt?: number;
            events?: Array<{
              id: string;
              at: number;
              kind: "activity" | "thinking" | "tool" | "error" | "reply";
              summary: string;
            }>;
          };
        }>;
        a2aEvents?: Array<{
          id: string;
          taskId: string;
          kind: "a2a-request" | "a2a-reply";
          peer: string;
          sourceSessionId: string;
          content: string;
          at: number;
        }>;
        promptExports?: Array<{
          boardId: string;
          taskId: string;
          projectId: string;
          state: "saved" | "retrying" | "blocked";
          destinations: {
            project: {
              path: string | null;
              state: "saved" | "retrying" | "blocked";
              error?: string;
              updatedAt?: number;
            };
            desktop: {
              path: string | null;
              state: "saved" | "retrying" | "blocked";
              error?: string;
              updatedAt?: number;
            };
          };
          attempts: number;
          nextRetryAt?: number;
          lastError?: string;
          updatedAt: number;
        }>;
        runUsage?: {
          current?: {
            runId: string;
            startedAt: number;
            finished: boolean;
            inputTokens: number;
            outputTokens: number;
            totalTokens: number;
            deltaTokens?: number;
            roles: Array<{
              assignee: string;
              displayName: string;
              inputTokens: number;
              outputTokens: number;
              totalTokens: number;
              deltaTokens?: number;
            }>;
          };
          previous?: {
            runId: string;
            startedAt: number;
            finished: boolean;
            inputTokens: number;
            outputTokens: number;
            totalTokens: number;
            deltaTokens?: number;
            roles: Array<{
              assignee: string;
              displayName: string;
              inputTokens: number;
              outputTokens: number;
              totalTokens: number;
              deltaTokens?: number;
            }>;
          };
        };
        dbMtimeMs: number;
        activityMtimeMs?: number;
        fetchedAt: number;
        warning?: string;
      }>,
    agentStatusMtime: () => ipcRenderer.invoke("oxlyc:kanban:agent-status-mtime") as Promise<number>,
    stopTask: (payload: {
      boardId?: string;
      taskId?: string;
      projectId?: string;
      assignee?: string;
      expectedRunId?: number;
    }) => ipcRenderer.invoke("oxlyc:kanban:stop-task", payload) as Promise<{ ok: boolean; error?: string }>,
  },
  bots: {
    rendererUrl: () => ipcRenderer.invoke('oxlyc:hermes:renderer-url'),
    desktop: (projectId: string, request: Record<string, unknown>) => ipcRenderer.invoke('oxlyc:bots:desktop', { ...request, projectId }),
    onDesktopEvent: (listener: (payload: unknown) => void) => {
      const handle = (_event: unknown, payload: unknown) => listener(payload);
      ipcRenderer.on('oxlyc:bots:desktop-event', handle);
      return () => { ipcRenderer.removeListener('oxlyc:bots:desktop-event', handle); };
    },
  },
  styleProfiles: {
    get: (projectId: string) => ipcRenderer.invoke("oxlyc:style-profiles:get", { projectId }),
    generate: (kind: "director" | "cinematographer" | "gaffer" | "screenwriter" | "film", name: string) =>
      ipcRenderer.invoke("oxlyc:style-profiles:generate", { kind, name }),
    save: (projectId: string, selection: unknown) =>
      ipcRenderer.invoke("oxlyc:style-profiles:save", { projectId, selection }),
    delete: (projectId: string, roleId: string, name: string) =>
      ipcRenderer.invoke("oxlyc:style-profiles:delete", { projectId, roleId, name }),
  },
  promptLibrary: {
    sync: (remote?: string) => ipcRenderer.invoke('oxlyc:prompt-library:sync', remote),
    onSyncProgress: (listener: (progress: import('./shared/promptSyncProgress').PromptSyncProgress) => void) => {
      const handle = (_event: unknown, progress: import('./shared/promptSyncProgress').PromptSyncProgress) => listener(progress);
      ipcRenderer.on('oxlyc:prompt-library:sync-progress', handle);
      return () => { ipcRenderer.removeListener('oxlyc:prompt-library:sync-progress', handle); };
    },
    syncTarget: () => ipcRenderer.invoke('oxlyc:prompt-library:sync-target'),
    syncSetup: (action: import('./shared/promptSyncSetup').PromptSyncSetupAction) => ipcRenderer.invoke('oxlyc:prompt-library:sync-setup', action),
    syncQr: (action: import('./shared/promptSyncSetup').PromptQrAction) => ipcRenderer.invoke('oxlyc:prompt-library:sync-qr', action),
    setSyncTarget: (remote: string, expectedRemote?: string) => ipcRenderer.invoke('oxlyc:prompt-library:sync-target-set', remote, expectedRemote),
    textBrain: () =>
      ipcRenderer.invoke("oxlyc:prompt-library:text-brain") as Promise<{
        ok: boolean;
        brain: { vendor: string; modelKey: string } | null;
      }>,
    uploadCover: (input: { fileName: string; bytes: ArrayBuffer; promptType: 'image' | 'video' }) =>
      ipcRenderer.invoke('oxlyc:prompt-library:upload-cover', input) as Promise<{ url: string; type: 'image' | 'video' }>,
    userList: () =>
      ipcRenderer.invoke("oxlyc:prompt-library:user-list") as Promise<{
        ok: boolean;
        prompts: unknown[];
        error?: string;
      }>,
    userAdd: (input: {
      title?: string;
      prompt: string;
      promptType: "image" | "video";
      tags?: string[];
      referenceImages?: { url: string; title?: string; sourceUrl?: string }[];
    }) =>
      ipcRenderer.invoke("oxlyc:prompt-library:user-add", input) as Promise<{
        ok: boolean;
        prompts: unknown[];
        error?: string;
      }>,
    userUpdate: (
      id: string,
      patch: {
        title?: string;
        prompt?: string;
        promptType?: "image" | "video";
        referenceImages?: { url: string; title?: string; sourceUrl?: string }[];
      },
    ) =>
      ipcRenderer.invoke("oxlyc:prompt-library:user-update", { id, patch }) as Promise<{
        ok: boolean;
        prompts: unknown[];
        error?: string;
      }>,
    userDelete: (id: string) =>
      ipcRenderer.invoke("oxlyc:prompt-library:user-delete", { id }) as Promise<{
        ok: boolean;
        prompts: unknown[];
        error?: string;
      }>,
  },
  review: {
    onEvent: (callback: (payload: unknown) => void) => {
      const listener = (_event: unknown, payload: unknown) => callback(payload);
      ipcRenderer.on("oxlyc:review:event", listener as never);
      return () => ipcRenderer.removeListener("oxlyc:review:event", listener as never);
    },
  },
  conversations: {
    read: (projectId: string) => ipcRenderer.invoke("oxlyc:conversations:read", { projectId }),
    write: (projectId: string, payload: { roles: unknown; committedProposal?: unknown; resetAt?: number }) =>
      ipcRenderer.invoke("oxlyc:conversations:write", { projectId, ...payload }),
  },
  agents: {
    chatV2Start: (payload: unknown) =>
      ipcRenderer.invoke("oxlyc:agents:chatV2:start", payload) as Promise<{ sessionId: string }>,
    confirmTool: (sessionId: string, toolCallId: string, decision: unknown) =>
      ipcRenderer.invoke("oxlyc:agents:chatV2:confirmTool", { sessionId, toolCallId, decision }),
    cancelChatV2: (sessionId: string, waitForRelease?: boolean) => ipcRenderer.invoke("oxlyc:agents:chatV2:cancel", { sessionId, ...(waitForRelease && { waitForRelease }) }),
    steerChatV2: (sessionId: string, input: string) =>
      ipcRenderer.invoke("oxlyc:agents:chatV2:steer", { sessionId, input }),
    clearChatV2Session: (sessionKey: string) => ipcRenderer.invoke("oxlyc:agents:chatV2:clearSession", { sessionKey }),
    seedChatV2Session: (sessionKey: string, messages: Array<{ role: string; content: string }>) =>
      ipcRenderer.invoke("oxlyc:agents:chatV2:seedSession", { sessionKey, messages }),
    chatV2SessionAlive: (sessionKey: string) =>
      ipcRenderer.invoke("oxlyc:agents:chatV2:sessionAlive", { sessionKey }) as Promise<{ alive: boolean }>,
    onChatV2Event: (sessionId: string, callback: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: { sessionId: string; event: unknown }) => {
        if (payload && payload.sessionId === sessionId) callback(payload.event);
      };
      ipcRenderer.on("oxlyc:agents:chatV2:event", listener as never);
      return () => {
        ipcRenderer.removeListener("oxlyc:agents:chatV2:event", listener as never);
      };
    },
  },
  crewRevision: {
    resolveScope: (payload: unknown) => ipcRenderer.invoke("oxlyc:crew-revision:resolve-scope", payload),
    submit: (payload: unknown) => ipcRenderer.invoke("oxlyc:crew-revision:submit", payload),
  },
  crewFileChoice: {
    list: (projectId: string) => ipcRenderer.invoke('oxlyc:crew-files:list', projectId),
    answer: (payload: unknown) => ipcRenderer.invoke('oxlyc:crew-files:answer', payload),
  },
  agentRuntime: {
    hasVisitedBotWebapp: (projectId: string) => ipcRenderer.invoke('oxlyc:bots:webapp:visited', projectId),
    openBotWebapp: (projectId: string, viewId: string, bounds: Electron.Rectangle | null) =>
      ipcRenderer.invoke('oxlyc:bots:webapp:open', projectId, viewId, bounds),
    focusBotWebappSession: (viewId: string, profile: string, sessionId: string) =>
      ipcRenderer.invoke('oxlyc:bots:webapp:focus-session', viewId, profile, sessionId),
    setBotWebappBounds: (viewId: string, bounds: Electron.Rectangle | null) => ipcRenderer.send('oxlyc:bots:webapp:bounds', viewId, bounds),
    closeBotWebapp: (viewId: string) => ipcRenderer.send('oxlyc:bots:webapp:close', viewId),
    onBotWebappProgress: (callback: (progress: { viewId: string; stage: 'gateway' | 'page' | 'stalled' | 'responsive' }) => void) => {
      const listener = (_event: unknown, progress: Parameters<typeof callback>[0]) => callback(progress);
      ipcRenderer.on('oxlyc:bots:webapp:progress', listener);
      return () => ipcRenderer.removeListener('oxlyc:bots:webapp:progress', listener);
    },
    onBotWebappFailure: (callback: (failure: { viewId: string; message: string }) => void) => {
      const listener = (_event: unknown, failure: { viewId: string; message: string }) => callback(failure);
      ipcRenderer.on('oxlyc:bots:webapp:failed', listener);
      return () => ipcRenderer.removeListener('oxlyc:bots:webapp:failed', listener);
    },
    openWebapp: (projectId: string) => ipcRenderer.invoke('oxlyc:hermes:webapp:open', projectId),
    portable: {
      status: () => ipcRenderer.invoke('oxlyc:hermes:portable:status'),
      setSource: (source: PortableRuntimeSource) => ipcRenderer.invoke('oxlyc:hermes:portable:source', source),
      prepare: () => ipcRenderer.invoke('oxlyc:hermes:portable:prepare'),
      repair: () => ipcRenderer.invoke('oxlyc:hermes:portable:repair'),
      onStatus: (callback: (status: PortableRuntimeStatus) => void) => {
        const listener = (_event: unknown, status: PortableRuntimeStatus) => callback(status);
        ipcRenderer.on('oxlyc:hermes:portable:event', listener);
        return () => ipcRenderer.removeListener('oxlyc:hermes:portable:event', listener);
      },
    },
    probe: () => ipcRenderer.invoke("oxlyc:hermes:probe"),
    checkUpdate: (channel?: "stable" | "latest") => ipcRenderer.invoke("oxlyc:hermes:update:check", channel),
    installUpdate: (target: unknown) => ipcRenderer.invoke("oxlyc:hermes:update:install", target),
    onUpdateEvent: (callback: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: unknown) => callback(payload);
      ipcRenderer.on("oxlyc:hermes:update:event", listener as never);
      return () => ipcRenderer.removeListener("oxlyc:hermes:update:event", listener as never);
    },
  },
  onboarding: {
    adapterStart: (payload: unknown) => ipcRenderer.invoke("oxlyc:provider-adapter:start", payload),
    adapterGet: (payload: unknown) => ipcRenderer.invoke("oxlyc:provider-adapter:get", payload),
    adapterLatest: (payload: unknown) => ipcRenderer.invoke("oxlyc:provider-adapter:latest", payload),
    manualCommit: (payload: unknown) =>
      ipcRenderer.invoke("oxlyc:onboarding:manual-commit", payload) as Promise<{
        ok: boolean;
        vendorKey?: string;
        committed?: Array<{ modelKey: string; displayName: string }>;
        error?: string;
      }>,
    guessKinds: (payload: unknown) =>
      ipcRenderer.invoke("oxlyc:onboarding:guess-kinds", payload) as Promise<{
        kinds: Record<string, "text" | "image" | "video" | "audio">;
      }>,
    testConnection: (payload: unknown) =>
      ipcRenderer.invoke("oxlyc:onboarding:test-connection", payload) as Promise<{
        ok: boolean;
        status?: number;
        error?: string;
      }>,
    listModels: (payload: unknown) =>
      ipcRenderer.invoke("oxlyc:onboarding:list-models", payload) as Promise<{
        ok: boolean;
        models?: string[];
        status?: number;
        error?: string;
      }>,
  },
  update: {
    appInfo: () => ipcRenderer.invoke("oxlyc:app:version"),
    check: () => ipcRenderer.invoke("oxlyc:update:check"),
    download: () => ipcRenderer.invoke("oxlyc:update:download"),
    install: () => ipcRenderer.invoke("oxlyc:update:install"),
    openRelease: () => ipcRenderer.invoke("oxlyc:update:open-release"),
    onEvent: (callback: (event: unknown) => void) => {
      const listener = (_event: unknown, payload: unknown) => callback(payload);
      ipcRenderer.on("oxlyc:update:event", listener as never);
      return () => {
        ipcRenderer.removeListener("oxlyc:update:event", listener as never);
      };
    },
  },
  modelCatalog: createModelCatalogBridge(ipcRenderer, invokeSync),
  skill: {
    list: () => invokeSync("oxlyc:skill:list"),
    exportPackage: (dirName: string) => invokeSync("oxlyc:skill:export", dirName),
    importPackage: (payload: unknown) => invokeSync("oxlyc:skill:import", payload),
    deleteByDir: (dirName: string) => invokeSync("oxlyc:skill:delete", dirName),
  },
  // 能力核：上报当前窗口打开的项目，供外部调用的 A/B 路由（决定走渲染层网关还是磁盘网关）。
  capability: {
    onGenerationActivity(callback: (running: GenerationCanvasScope[]) => void) {
      let acceptInitial = true;
      const changed = (_event: Electron.IpcRendererEvent, running: GenerationCanvasScope[]) => {
        acceptInitial = false;
        callback(running);
      };
      ipcRenderer.on(GENERATION_ACTIVITY_CHANNEL, changed);
      void ipcRenderer.invoke(GENERATION_ACTIVITY_CHANNEL).then(running => {
        if (acceptInitial) callback(running);
      }).catch(() => {});
      return () => { acceptInitial = false; ipcRenderer.removeListener(GENERATION_ACTIVITY_CHANNEL, changed); };
    },
    retryGeneration: (input: { projectId: string; canvasId: string; deliveryId: string }) => ipcRenderer.invoke('oxlyc:capability:retry-generation', input),
    resolvePendingShotBlocking: (projectId: string, canvasId: string, imageId: string) =>
      ipcRenderer.invoke('oxlyc:capability:resolve-pending-shot-blocking', projectId, canvasId, imageId),
    validateAdoptedShotBase: (projectId: string, canvasId: string, videoId: string, imageId: string, deliveryId: string) =>
      ipcRenderer.invoke('oxlyc:capability:validate-adopted-shot-base', projectId, canvasId, videoId, imageId, deliveryId),
    setActiveProject: (projectId: string) => ipcRenderer.send("oxlyc:capability:active-project", projectId),
    // 「接入 AI 编程助手」卡：读状态/配置 + 一键写入/撤销 ~/.claude.json。
    mcpInfo: () => invokeSync("oxlyc:capability:mcp-info"),
    mcpInfoAsync: () => ipcRenderer.invoke('oxlyc:capability:mcp-info-async'),
    installMcp: (client?: string) => invokeSync("oxlyc:capability:mcp-install", client),
    uninstallMcp: (client?: string) => invokeSync("oxlyc:capability:mcp-uninstall", client),
    // 实连验证（异步）：真起一次配置里那条命令握手，用来分辨「配置里有这行字」和「还真连得上」。
    verifyMcp: (client?: string) => ipcRenderer.invoke("oxlyc:capability:mcp-verify", client),
    // A 模式实时桥：主进程把外部 MCP 的画布读/写/付费确认转发到这里，渲染层处理后回结果（按 id 配对）。
    onApply: (handler: (op: string, payload: unknown) => unknown | Promise<unknown>) => {
      const listener = (_event: unknown, message: { id?: number; op?: string; payload?: unknown }) => {
        const id = message?.id;
        void (async () => {
          try {
            const result = await handler(String(message?.op || ""), message?.payload);
            ipcRenderer.send("oxlyc:capability:apply-reply", { id, ok: true, result });
          } catch (error) {
            ipcRenderer.send("oxlyc:capability:apply-reply", {
              id,
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        })();
      };
      ipcRenderer.on("oxlyc:capability:apply", listener);
      return () => ipcRenderer.removeListener("oxlyc:capability:apply", listener);
    },
  },
});
