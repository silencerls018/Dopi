import type { PortableRuntimeSource, PortableRuntimeStatus } from './shared/portableRuntime';
import type { McpPolicy } from './capabilityCore/mcpConfig';
import { contextBridge, ipcRenderer } from "electron";
import { createModelCatalogBridge } from './catalog/preloadBridge';
import { workspaceBridge } from './workspace/preloadBridge';
import { createWorkflowBridge } from './comfyui/workflowPreload';
import { createNativeCanvasBridge } from './ai/nativeCanvas/preload';
import { createCreationAgentBridge } from './ai/creationAgent/preload';
import { createDramaAssetsBridge } from "./dramaAssets/preloadBridge";
import { createMediaBridge } from "./media/preloadBridge";
import { createMediaPlatformBridge } from "./catalog/mediaPlatformPreload";
import { GENERATION_ACTIVITY_CHANNEL, type GenerationCanvasScope } from './shared/canvasGenerationDelivery';
import { DRAMA_OPEN_EVENT, type DramaLibraryRequest } from './shared/dramaAnalysisTool';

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
  creationAgent: createCreationAgentBridge(ipcRenderer),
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
    elevenConnection: (action: import('./catalog/elevenConnectionContract').ElevenConnectionAction) =>
      ipcRenderer.invoke('oxlyc:music:eleven-connection', action),
    refreshModels: () => ipcRenderer.invoke('oxlyc:music:models-refresh'),
    composePlan: (value: unknown) => ipcRenderer.invoke('oxlyc:music:compose-plan', value),
    createVoice: (value: unknown) => ipcRenderer.invoke('oxlyc:music:voice-create', value),
    listVoices: () => ipcRenderer.invoke('oxlyc:music:voices-list'),
    deleteVoice: (value: unknown) => ipcRenderer.invoke('oxlyc:music:voice-delete', value),
    musicFinetunes: (value: unknown) => ipcRenderer.invoke('oxlyc:music:finetunes', value),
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
  ...createDramaAssetsBridge(ipcRenderer),
  ...createMediaBridge(ipcRenderer),
  ...createMediaPlatformBridge(ipcRenderer),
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
    canvasTextApi: (preferred?: import('./catalog/textApiSelectionContract').TextApiDefault, direct?: boolean) => ipcRenderer.invoke('oxlyc:role-profiles:canvas-text-api', preferred, direct),
    setDefaultTextApi: (ref: import('./catalog/textApiSelectionContract').TextApiDefault) => ipcRenderer.invoke('oxlyc:role-profiles:set-default-text-api', ref),
    codexLogin: () => ipcRenderer.invoke('oxlyc:role-profiles:codex-login'),
    codexSignIn: () => ipcRenderer.invoke('oxlyc:role-profiles:codex-sign-in'),
    list: (projectId: string) => ipcRenderer.invoke("oxlyc:role-profiles:list", { projectId }),
    maintenance: (projectId: string, scope?: 'connections') => ipcRenderer.invoke("oxlyc:role-profiles:maintenance", { projectId, scope }),
    getApiSettings: (projectId: string, roleId: string) => ipcRenderer.invoke("oxlyc:role-profiles:get-api-settings", { projectId, roleId }),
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
      ipcRenderer.invoke("oxlyc:kanban:agent-status", projectId) as Promise<import('./shared/agentWork').AgentWorkStatusPayload>,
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
    steerChatV2: (sessionId: string, input: string, messageId?: string) =>
      ipcRenderer.invoke("oxlyc:agents:chatV2:steer", { sessionId, input, ...(messageId && { messageId }) }),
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
    installMcp: (client?: string, policy?: McpPolicy) =>
      invokeSync("oxlyc:capability:mcp-install", client, policy),
    uninstallMcp: (client?: string) => invokeSync("oxlyc:capability:mcp-uninstall", client),
    // 自检只运行内置启动器。已接入客户端还会核对注册项是否匹配。
    verifyMcp: (client?: string) => ipcRenderer.invoke("oxlyc:capability:mcp-verify", client),
    verifyMcpTemplate: (policy: McpPolicy) => ipcRenderer.invoke("oxlyc:capability:mcp-verify-template", policy),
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
