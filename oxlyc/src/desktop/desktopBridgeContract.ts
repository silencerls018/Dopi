import type { PortableRuntimeBridge } from '../../electron/shared/portableRuntime'
import type { ModelCatalogBridge } from './modelCatalogBridgeTypes'
import type { NativeMediaBridge } from './nativeMediaBridgeTypes'
import type { NativeAccountNetworkBridge } from '../../electron/ai/nativeAccountNetworkTypes'
import type { RoleApiType } from './roleApiTypes'
import type { QoderAgentBridge } from './qoderAgentBridgeTypes'
import type { WorkBuddyAgentBridge } from './workbuddyAgentBridgeTypes'
import type { CodexAgentBridge } from './codexAgentBridgeTypes'
import type { AntigravityAgentBridge } from './antigravityAgentBridgeTypes'
import type { DoubaoAgentBridge } from './doubaoAgentBridgeTypes'
import type { CrewRevisionBridge } from './crewRevisionBridgeTypes'
import type { CrewFileChoiceBridge } from './crewFileChoiceBridgeTypes'
import type { WorkspaceFileListResult } from '../../electron/workspace/workspaceFileIndex'
import type { AssistantFileRequest, AssistantFileResult } from '../../electron/shared/assistantFiles'
import type { DesktopMediaBridge } from './bridgeMedia'
import type { McpInfo, McpVerifyResult } from './mcpBridgeTypes'
import type { DesktopSettingsBridge } from './settingsBridge'
import type { DesktopOnboardingBridge } from './onboardingBridgeTypes'
import type { DesktopProductionRunBridge } from './productionRunBridgeTypes'
import type { SimpaiBridge } from './simpaiBridgeTypes'
import type {
  DesktopAppInfo,
  DesktopAssetDto,
  DesktopAssetFoldersState,
  DesktopProxyMode,
  DesktopProxyProbe,
  DesktopProxyStatus,
  DesktopUpdateEvent,
  PersistedConversationArea,
  PersistedConversationsV3,
} from './bridgeSharedTypes'
export type DesktopBridge = DesktopMediaBridge & {
  nativeCanvas?: import('../../electron/shared/nativeCanvas').NativeCanvasBridge
  blockingBatch?: import('../../electron/shared/blockingBatch').BlockingBatchBridge
  blockingGeneration?: import('../../electron/shared/blockingGeneration').BlockingGenerationBridge
  sceneBlocking?: import('../../electron/shared/sceneBlocking').SceneBlockingBridge
  comfyuiWorkflow?: import('../../electron/comfyui/workflowContract').WorkflowBridge
  music?: {
    open: () => Promise<void>
    getSettings: () => Promise<import('../../electron/music/musicContract').MusicSettingsView>
    refreshModels?: () => Promise<import('../../electron/catalog/elevenLabsSchema').ElevenLabsRefreshResult>
    createVoice?: (value: import('../../electron/catalog/elevenLabsSchema').ElevenLabsCloneRequest) => Promise<import('../../electron/catalog/elevenLabsSchema').ElevenLabsCloneResult>
    listVoices?: () => Promise<import('../../electron/catalog/elevenLabsSchema').ElevenLabsVoiceLibrary>
    deleteVoice?: (value: import('../../electron/catalog/elevenLabsSchema').ElevenLabsDeleteVoiceRequest) => Promise<{ voiceId: string; message: string }>
    setSettings: (value: import('../../electron/music/musicContract').MusicSettingsUpdate) => Promise<import('../../electron/music/musicContract').MusicSettingsView>
    setTarget: (value: import('../../electron/music/musicContract').MusicTarget | null) => void
    acknowledge: (requestId: string, error?: string) => void
    onDelivery: (callback: (value: { requestId: string; delivery: import('../../electron/music/musicContract').MusicDelivery }) => void) => () => void
  }
  simpai?: SimpaiBridge
  platform: string
  i18n?: {
    setLocale: (locale: 'zh-CN' | 'en') => void
    /** OS 原生 locale（如 'en-US' / 'zh-CN'）；仅真 Electron 有，jsdom/测试无 → 首启回落默认语言。老 preload 可能无此口。 */
    getSystemLocale?: () => string
  }
  /** 窗口控制（Windows 自绘标题栏用；mac 原生 chrome 时不调用）。老 preload 可能无此口。 */
  window?: {
    minimize: () => Promise<void>
    setColorScheme?: (scheme: 'light' | 'dark') => void
    maximize: () => Promise<void>
    setFullscreen?: (fullscreen: boolean) => Promise<boolean>
    getFullscreen?: () => Promise<boolean>
    close: () => Promise<void>
    confirmClose?: (requestId: string) => void
    cancelClose?: (requestId: string) => void
    onCloseRequest?: (cb: (payload: { requestId: string; hasDramaDraft?: boolean }) => void) => () => void
    onMaximized: (cb: (maximized: boolean) => void) => () => void
    onFullscreenChanged?: (cb: (fullscreen: boolean) => void) => () => void
    onCanvasZoomShortcut?: (cb: (direction: -1 | 1) => void) => () => void
  }
  app?: {
    onServicesReady?: (callback: () => void) => () => void
    reopenLibraryWindow: () => void
    hardReloadWindow?: () => void
  }
  settings?: DesktopSettingsBridge
  productionRuns?: DesktopProductionRunBridge
  startupProbe?: {
    enabled: boolean
    mark: (label: string, payload?: Record<string, unknown>) => void
  }
  workspace: {
    selectFolder: (purpose?: 'project-parent') => Promise<import('../../electron/workspace/workspaceIpc').WorkspaceFolderSelection>
    openArchive?: () => Promise<{ id: string } | null>
    previewArchive?: (projectId: string) => Promise<import('../../electron/shared/projectPackage').PackagePreview>
    exportArchive?: (projectId: string, selection: import('../../electron/shared/projectPackage').PackageSelection) => Promise<string | null>
    openFolder: (payload: { rootPath: string; initialize?: boolean; name?: string }) => Promise<unknown>
    listFiles: (payload: { projectId: string; limit?: number }) => Promise<WorkspaceFileListResult>
    revealFile: (payload: { projectId: string; relativePath: string }) => Promise<{ ok: boolean }>
    assistantFile?: (payload: AssistantFileRequest) => Promise<AssistantFileResult>
    deleteFiles?: (payload: {
      projectId: string
      relativePaths: string[]
    }) => Promise<{ ok: boolean; deletedCount: number; failedCount: number }>
    revealProjectFolder: (payload: { projectId: string }) => Promise<{ ok: boolean }>
    ensureSceneFolder?: (payload: {
      projectId: string
      name: string
    }) => Promise<{ ok: boolean; name: string; relativePath: string }>
    activateSceneFolder?: (payload: {
      projectId: string
      name: string
    }) => Promise<{ ok: boolean; name: string; relativePath: string }>
    revealSceneFolder?: (payload: {
      projectId: string
      name: string
    }) => Promise<{ ok: boolean; name: string; relativePath: string }>
    renameSceneFolder?: (payload: { projectId: string; oldName: string; newName: string }) => Promise<{
      ok: boolean
      oldName: string
      name: string
      oldRelativePath: string
      relativePath: string
    }>
    deleteSceneFolder?: (payload: {
      projectId: string
      name: string
    }) => Promise<{ ok: boolean; name: string; relativePath: string }>
  }
  script?: {
    import: () => Promise<{ ok: boolean; canceled: boolean; fileName?: string; text?: string; error?: string }>
    extract?: (name: string, bytes: ArrayBuffer) => Promise<{ ok: boolean; text?: string; error?: string }>
  }
  /** 系统通知（任务中心：跑完且窗口失焦才发）。可选 —— 老 preload / 测试环境没有时调用端降级到自制提示音。 */
  notifications?: {
    show: (payload: { title: string; body?: string; silent?: boolean }) => Promise<{ ok: boolean; reason?: string }>
  }
  projects: {
    rename?: (projectId: string, name: string) => Promise<{
      id: string; name: string; rootPath: string; previousRootPath: string
      revision: number; updatedAt: number; savedAt: number
    }>
    resetTaskHistory?: (projectId: string) => Promise<{ projectId: string; deletedTasks: number; backupPath: string; resetAt: number }>
    list: () => unknown[]
    listAsync?: () => Promise<unknown[]>
    create: (record: unknown) => unknown
    read: (projectId: string) => unknown | null
    readAsync?: (projectId: string) => Promise<unknown | null>
    diagnose?: (projectId: string) => Promise<{
      projectId: string
      rootPath?: string
      status: 'ok' | 'not-registered' | 'missing-folder' | 'missing-manifest' | 'corrupt-manifest' | 'id-mismatch'
      recoverable: boolean
      backupAvailable: boolean
    }>
    recover?: (projectId: string) => Promise<unknown>
    save: (projectId: string, record: unknown) => unknown
    saveAsync?: (projectId: string, record: unknown) => Promise<unknown>
    delete: (projectId: string) => { id: string; deleted: boolean; preservedPath?: string }
    deleteAsync?: (projectId: string) => Promise<{
      id: string
      deleted: boolean
      preservedPath?: string
      stoppedTasks: number
      boardDeleted: boolean
    }>
  }
  dramaAssets?: {
    focusWindow?: (target: "canvas" | "library") => void
    closeLibraryWindow?: () => void
    onLibraryWindowChanged?: (listener: () => void) => () => void
    onAnalysisCardsPublished?: (callback: (projectId: string) => void) => () => void
    writeWithApi: (projectId: string, requestId: string, apiId: string, prompt: string,
      attachments?: import('../../electron/shared/canvasAttachments').CanvasAssistantAttachment[]) => Promise<string>
    cancelWritingApi: (projectId: string, requestId: string) => Promise<void>
    listExecutionApis: (projectId: string, draftToken?: string) => Promise<import('../../electron/shared/dramaExecution').DramaExecutionApiChoice[]>
    runExecutionApi: (projectId: string, draftToken: string, apiId: string, prompt: string,
      attachments?: import('../../electron/shared/canvasAttachments').CanvasAssistantAttachment[]) => Promise<string>
    videoAssetDirectory?: (projectId: string) => Promise<import('../../electron/shared/drama/videoAssetDirectory').DramaVideoAsset[]>
    videoLibraryState?: (projectId: string) => Promise<import('../../electron/shared/drama/videoAssetDirectory').DramaDirectoryState>
    videoReferenceState?: (projectId: string) => Promise<{
      cards: import('../../electron/shared/drama/videoAssetDirectory').DramaVideoAsset[]
      removed?: import('../../electron/shared/drama/videoAssetDirectory').RemovedDramaAsset[]
      mayHaveShotBoard: boolean
    }>
    analyses: (id: string) => Promise<import('../../electron/shared/drama/projectAnalysis').ProjectAnalysisSummary[]>
    analysis: (id: string, task: string) => Promise<import('../../electron/shared/drama/projectAnalysis').AnalysisDetail>
    analysisPrompts: (id: string, task: string, revision: number, raw: Record<string,unknown>) => Promise<import('../../electron/shared/drama/projectAnalysis').AnalysisDetail>
    publishAnalysisCards: (id: string, task: string, revision: number) => Promise<{ added: number; total: number; alreadyPublished: boolean }>
    prepareAnalysis: (id: string, task: string) => Promise<{ base: string; source: import('../../electron/shared/dramaSkill').DramaSkillSource }>
    beginDraft: (projectId: string, revision: number) => Promise<string>
    endDraft: (projectId: string, token: string) => Promise<void>
    skillInfo: (projectId: string, skillId: string, readPromptMaterials?: boolean) => Promise<import('../../electron/shared/dramaSkill').DramaSkillInfo>
    promptSkill: (projectId: string, skillId: string) => Promise<import('../../electron/shared/dramaSkill').DramaPromptSkill>
    bindWritingSkill: (projectId: string, skillId: string, fingerprint?: string, draftToken?: string) => Promise<import('../../electron/shared/dramaSkill').BoundWritingSkill>
    readWritingSkillFile: (projectId: string, boundId: string, path: string, draftToken?: string) => Promise<import('../../electron/shared/dramaSkill').WritingSkillResource>
    getWritingDefault: (projectId: string) => Promise<string | undefined>
    listWritingSkills: (projectId: string) => Promise<import('../../electron/shared/dramaSkill').DramaWritingSkillInventory>
    importWritingSkill: (projectId: string, kind: 'file' | 'directory') => Promise<{ id: string; inventory: import('../../electron/shared/dramaSkill').DramaWritingSkillInventory } | null>
    deleteWritingSkill: (projectId: string, skillId: string) => Promise<import('../../electron/shared/dramaSkill').DramaWritingSkillInventory>
    onWritingSkillsChanged: (callback: () => void) => () => void
    chooseWritingDirectory: (projectId: string) => Promise<import('../../electron/shared/dramaSkill').DramaWritingSkillInventory | null>
    openWritingDirectory: (projectId: string) => Promise<void>
    setWritingDefault: (projectId: string, skillId: string) => Promise<void>
    savePromptFile: (projectId: string, title: string, markdown: string, draftToken?: string) => Promise<import('../../electron/shared/drama/promptMarkdown').DramaPromptFile>
    renderSkill: (projectId: string, raw: unknown, script?: string) => Promise<{ html: string; sourceChecked: boolean }>
    readDraft: (projectId: string) => Promise<import('../../electron/shared/dramaSkill').DramaDraftSnapshot>
    readWritingPreview: (id: string, scope: string) => Promise<import('../../electron/shared/dramaSkill').DramaDraftSnapshot>
    saveWritingPreview: (id: string, scope: string, revision: number, value: unknown) => Promise<number>
    onWritingPreviewSaved?: (projectId: string, notify: (event: import('../../electron/shared/writingPreviewDelivery').WritingPreviewSaved) => void) => () => void
    hasPendingDraft: (projectId: string) => Promise<boolean>
    saveDraft: (projectId: string, revision: number, value: unknown) => Promise<number>
    backup: (projectId: string, restore: boolean) => Promise<{ canceled: boolean; path?: string }>
    read: (projectId: string) => Promise<{ revision: number; document: unknown | null }>
    write: (projectId: string, expectedRevision: number, data: unknown, finishDraftRevision?: number, analysis?: import('../../electron/shared/drama/projectAnalysis').AnalysisImportGuard) => Promise<{ ok: boolean; revision: number }>
    image: (projectId: string, name: string, input: string | ArrayBuffer) =>
      Promise<{ url: string; name: string; projectId: string; mediaKey: string }>
    prepareNamedImage: (projectId: string, mediaKey: string, name: string) => Promise<string>
    recoverOriginal: (projectId: string, mediaKey: string) => Promise<'restored' | 'available' | 'not-found'>
    export: (projectId: string, name: string, contents: string) => Promise<{ canceled: boolean; path?: string }>
  }
  assets: {
    identicalProjectImages?: (projectId: string, urls: readonly string[]) => Promise<string[][]>
    organize?: (payload: { projectId: string; relativePath: string; title?: string; tag?: 'character' | 'scene' | 'prop' | null }) => Promise<{ title: string; key: string; relativePath: string } | null>
    audioTagsGet?: (payload: { projectId: string }) => Promise<Record<string, 'music' | 'voice' | 'sound' | null>>
    audioTagsPatch?: (payload: { projectId: string; updates: Record<string, 'music' | 'voice' | 'sound' | null>; onlyMissing?: boolean }) => Promise<Record<string, 'music' | 'voice' | 'sound' | null>>
    list: (payload: {
      projectId: string
      cursor?: string | null
      limit?: number
      kind?: string
    }) => Promise<{ items: DesktopAssetDto[]; cursor: string | null }>
    /** 素材文件夹（素材面收敛 2026-07-22 转正）：per-project 落盘 .oxlyc/folders.json,归属键=renderUrl。 */
    foldersGet?: (payload: {
      projectId: string
    }) => Promise<{ ok: boolean; state: DesktopAssetFoldersState; error?: string }>
    foldersSave?: (payload: {
      projectId: string
      state: DesktopAssetFoldersState
    }) => Promise<{ ok: boolean; state: DesktopAssetFoldersState; error?: string }>
    /** 写入层落盘广播（oxlyc:assets:updated）——素材库的统一刷新信号。 */
    onUpdated?: (cb: (payload: { projectId: string }) => void) => () => void
    importRemoteUrl: (payload: {
      copyToProject?: boolean
      projectId: string
      url: string
      kind?: string
      fileName?: string
      ownerNodeId?: string | null
      sceneName?: string
      nodeTitle?: string
      preferredFileName?: string
    }) => Promise<DesktopAssetDto>
    importFile: (payload: {
      projectId: string
      fileName: string
      contentType?: string
      bytes: ArrayBuffer
      kind?: string
    }) => Promise<DesktopAssetDto>
    /** 播放懒自愈：oxlyc-local 视频解不了（HEVC 存量/供应商 HEVC 产物）→ 转码出新 MP4 资产；不适用 → null。 */
    ensurePlayable?: (payload: { url: string }) => Promise<DesktopAssetDto | null>
    download: (payload: {
      url: string
      suggestedName?: string
    }) => Promise<{ ok: boolean; canceled?: boolean; path?: string }>
    /** 自动另存（集中设置页开启时，生成完成即调；best-effort）+ 设置读写/选目录。 */
    autoSave?: (payload: { url: string; suggestedName?: string }) => Promise<{ ok: boolean; path?: string }>
    getAutoSavePrefs?: () => Promise<{ enabled: boolean; dir: string }>
    setAutoSavePrefs?: (payload: { enabled: boolean; dir: string }) => Promise<{ enabled: boolean; dir: string }>
    pickSaveDir?: () => Promise<{ dir: string }>
  }
  video: {
    extractFrame: (payload: unknown) => Promise<{ url: string }>
    extractFilmstrip: (payload: unknown) => Promise<{ url: string; tiles: number; tileHeight: number }>
    detectShotCuts: (payload: unknown) => Promise<unknown>
    generateDepth: (payload: {
      projectId: string
      ownerNodeId?: string
      sourceUrl: string
      settings: {
        model: 'vda-small'
        inputSize: number
        maxResolution: number
        targetFps: number
        precision: 'fp16'
        polarity: 'near-white' | 'near-black'
        normalization: 'global' | 'per-frame'
        preserveAudio: boolean
        colorMap: 'grayscale' | 'inferno'
      }
    }) => Promise<{ url: string; assetId?: string; model: string }>
  }
  image: {
    /** 元素拆解：一张图 → Replicate qwen-image-layered → N 张落地 RGBA 图层 URL（对标 Lovart Edit Elements）。
     *  走付费令牌（grantId）；见 electron/image/decomposeLayers.ts。 */
    decomposeLayers: (payload: {
      nodeId?: string
      imageUrl: string
      numLayers?: number
      grantId?: string
      projectId?: string
    }) => Promise<{ layers: string[] }>
  }
  scene3d: {
    /** N 帧 PNG dataURL（沿相机轨迹采样）→ ffmpeg 拼 H.264 mp4 → 项目素材。
     *  AI 运镜工具的「轨迹→视频文件」桥，见 electron/video/framesToVideo.ts。 */
    framesToVideo: (payload: {
      projectId: string
      ownerNodeId?: string | null
      fileName?: string
      fps: number
      frames: string[]
    }) => Promise<{ url: string; assetId?: string }>
  }
  tasks: {
    run: (payload: unknown, onTextProgress?: (count: number) => void) => Promise<unknown>
    result: (payload: unknown) => Promise<unknown>
    previewCost?: (payload: import('../../electron/shared/generationCost').GenerationCostRequest) => Promise<import('../../electron/shared/generationCost').GenerationCost>
    grantSpend: (payload: { nodeIds: string[]; maxAttemptsPerNode?: number; priceTicket?: string }) => Promise<{ grantId: string }>
    runTextStream: (payload: unknown) => Promise<{ streamId: string }>
    cancelTextStream: (streamId: string) => Promise<unknown>
    onTextEvent: (streamId: string, callback: (event: unknown) => void) => () => void
    /** ComfyUI ws 进度桥（P 轨）。旧 preload 可能没有 → 全部可选。 */
    comfyuiWatch?: (payload: {
      promptId: string
      nodeId: string
      projectId?: string
      taskKind?: string
      modelKey?: string | null
      vendorKey?: string
    }) => Promise<{ ok: boolean }>
    comfyuiUnwatch?: (promptId: string) => Promise<void>
    comfyuiInterrupt?: (promptId: string) => Promise<{ ok: boolean }>
    onComfyuiProgress?: (callback: (event: unknown) => void) => () => void
  }
  agents: {
    chatV2Start: (payload: unknown) => Promise<{ sessionId: string }>
    confirmTool: (
      sessionId: string,
      toolCallId: string,
      decision: { ok: true; result?: unknown } | { ok: false; message?: string },
    ) => Promise<{ ok: boolean; error?: string }>
    cancelChatV2: (sessionId: string, waitForRelease?: boolean) => Promise<{ ok: boolean; error?: string }>
    steerChatV2?: (sessionId: string, input: string) => Promise<{ ok: boolean; error?: string }>
    clearChatV2Session: (sessionKey: string) => Promise<{ ok: boolean; error?: string }>
    /** 会话历史:从线程气泡重建模型工作缓存(翻回旧对话接着聊)。 */
    seedChatV2Session?: (
      sessionKey: string,
      messages: Array<{ role: string; content: string }>,
    ) => Promise<{ ok: boolean }>
    /** S1b 诚实探针:LLM 是否还记得这个会话(气泡在而记忆空 → 必须画「新会话」分隔线)。 */
    chatV2SessionAlive?: (sessionKey: string) => Promise<{ alive: boolean }>
    onChatV2Event: (sessionId: string, callback: (event: unknown) => void) => () => void
  }
  crewRevision?: CrewRevisionBridge
  crewFileChoice?: CrewFileChoiceBridge
  agentRuntime?: {
    hasVisitedBotWebapp?: (projectId: string) => Promise<boolean>
    openBotWebapp?: (projectId: string, viewId: string, bounds: { x: number; y: number; width: number; height: number } | null) => Promise<void>
    focusBotWebappSession?: (viewId: string, profile: string, sessionId: string) => Promise<boolean>
    setBotWebappBounds?: (viewId: string, bounds: { x: number; y: number; width: number; height: number } | null) => void
    closeBotWebapp?: (viewId: string) => void
    onBotWebappProgress?: (callback: (progress: { viewId: string; stage: 'gateway' | 'page' | 'stalled' | 'responsive' }) => void) => () => void
    onBotWebappFailure?: (callback: (failure: { viewId: string; message: string }) => void) => () => void
    openWebapp?: (projectId: string) => Promise<void>
    portable?: PortableRuntimeBridge
    probe: () => Promise<{
      status: 'ready' | 'unconfigured' | 'unavailable' | 'incompatible'
      version?: string
      model?: string
      issues: string[]
      details?: string
      features?: {
        sessionContinuity: boolean
        runSteer: boolean
        toolProgressEvents: boolean
        sessionChat: boolean
        browserControl: boolean
      }
    }>
    checkUpdate: (channel?: 'stable' | 'latest') => Promise<{
      channel: 'stable' | 'latest'
      available: boolean
      currentVersion: string
      latestVersion: string
      currentSha: string
      latestSha: string
      source: 'git' | 'github' | 'cnb' | 'pypi'
      distribution?: 'portable' | 'official'
      action?: 'install' | 'update' | 'switch' | 'none'
      behindCount?: number
      error?: string
      desktopVersion?: string
      desktopUpdateRequired?: boolean
    }>
    installUpdate: (target: {
      channel: 'stable' | 'latest'
      available: boolean
      currentVersion: string
      latestVersion: string
      currentSha: string
      latestSha: string
      source: 'git' | 'github' | 'cnb' | 'pypi'
      distribution?: 'portable' | 'official'
      action?: 'install' | 'update' | 'switch' | 'none'
      behindCount?: number
    }) => Promise<{ ok: boolean; version?: string; error?: string; details?: string }>
    onUpdateEvent: (
      callback: (event: { phase: string; percent: number; message?: string; version?: string }) => void,
    ) => () => void
  }
  /** S5-a/b 画布事件 → 单写者日志仓库(seq/脱敏/截断在主进程单点);read 供 hydrate 尾部重放与轨迹。 */
  events?: {
    append: (projectId: string, events: unknown[]) => Promise<{ ok: boolean; count: number; lastSeq: number }>
    read: (projectId: string, fromSeq: number) => Promise<{ ok: boolean; events: unknown[] }>
  }
  /** S9 项目记忆卡:get=增量提炼+读;update=pin/纠正(text→origin:user);remove=删+墓碑。 */
  memory?: {
    get: (projectId: string) => Promise<{ ok: boolean; facts: unknown[] }>
    update: (
      projectId: string,
      factId: string,
      patch: { text?: string; pinned?: boolean },
    ) => Promise<{ ok: boolean; facts: unknown[] }>
    remove: (projectId: string, factId: string) => Promise<{ ok: boolean; facts: unknown[] }>
    add: (projectId: string, text: string, kind?: string) => Promise<{ ok: boolean; facts: unknown[] }>
  }
  roleKnowledge?: {
    get: (projectId: string, roleId: string) => Promise<{ ok: boolean; entries: unknown[] }>
    add: (projectId: string, roleId: string, text: string) => Promise<{ ok: boolean; entries: unknown[] }>
    update: (
      projectId: string,
      roleId: string,
      entryId: string,
      patch: { text?: string; pinned?: boolean },
    ) => Promise<{ ok: boolean; entries: unknown[] }>
    remove: (projectId: string, roleId: string, entryId: string) => Promise<{ ok: boolean; entries: unknown[] }>
  }
  roleProfiles?: {
    migrateTextApis?: (payload: Record<string, unknown>) => Promise<{ ok: boolean }>
    textApis?: () => Promise<import('../../electron/catalog/textApiSelectionContract').TextApiSelection>
    canvasTextApi?: (preferred?: import('../../electron/catalog/textApiSelectionContract').TextApiDefault) => Promise<import('../../electron/catalog/textApiSelectionContract').TextApiSelection>
    setDefaultTextApi?: (ref: import('../../electron/catalog/textApiSelectionContract').TextApiDefault) => Promise<import('../../electron/catalog/textApiSelectionContract').TextApiSelection>
    codexLogin?: () => Promise<{ ok: boolean; accountType?: 'chatgpt' | 'api-key'; error?: string }>
    codexSignIn?: () => Promise<{ ok: boolean; accountType?: 'chatgpt' | 'api-key'; error?: string }>
    list: (projectId: string) => Promise<{ ok: boolean; roles: unknown[] }>
    create: (projectId: string, name: string) => Promise<{ ok: boolean; role: unknown; roles: unknown[] }>
    delete: (projectId: string, roleId: string) => Promise<{ ok: boolean; roles: unknown[] }>
    restoreDefaults?: (projectId: string, roleId: string) => Promise<{ ok: boolean; profile: string; backupPath: string; projectBackupPath?: string; restoredSkills: string[]; settings: import('./roleApiTypes').RoleSettingsSnapshot }>
    /** 路线 A：Hermes 原生（bundled）skills，按分类分组，供角色设置的「原生 skill」面板展示。 */
    nativeSkills: () => Promise<{
      ok: boolean
      groups: Array<{
        category: string
        description: string
        skills: Array<{ category: string; directoryName: string; name: string; description: string; filePath: string }>
      }>
      total: number
    }>
    getSettings: (
      projectId: string,
      roleId: string,
    ) => Promise<{
      ok: boolean
      defaultsAvailable?: boolean
      settings: {
        roleId: string
        wikiReadEnabled: boolean
        soul: string
        skills: Array<{ name: string; content: string }>
        apiMode: 'general' | 'catalog' | 'custom'
        catalogVendorKey?: string
        catalogModelKey?: string
        customApiBaseUrl: string
        customApiKey: string
        customApiModel: string
        customApiType: RoleApiType
      }
    }>
    saveSettings: (
      projectId: string,
      roleId: string,
      patch: Record<string, unknown>,
    ) => Promise<{
      ok: boolean
      syncWarning?: string
      settings: {
        roleId: string
        wikiReadEnabled: boolean
        soul: string
        skills: Array<{ name: string; content: string }>
        apiMode: 'general' | 'catalog' | 'custom'
        catalogVendorKey?: string
        catalogModelKey?: string
        customApiBaseUrl: string
        customApiKey: string
        customApiModel: string
        customApiType: RoleApiType
      }
    }>
  }
  bots?: {
    rendererUrl?: () => Promise<string>
    desktop?: (projectId: string, request: Record<string, unknown>) => Promise<unknown>
    onDesktopEvent?: (listener: (payload: unknown) => void) => () => void
  }
  styleProfiles?: {
    get: (projectId: string) => Promise<{ ok: boolean; selection: unknown }>
    generate: (
      kind: 'director' | 'cinematographer' | 'gaffer' | 'screenwriter' | 'film',
      name: string,
    ) => Promise<{ ok: boolean; profile: unknown }>
    save: (projectId: string, selection: unknown) => Promise<{ ok: boolean }>
    delete: (projectId: string, roleId: string, name: string) => Promise<{ ok: boolean; selection: unknown }>
  }
  /** 看板 Agent 工作状态（横幅用）：谁在干活 / 谁干完了。 */
  kanban?: {
    desktopApi?: (request: Record<string, unknown>) => Promise<unknown>
    agentStatus: (projectId?: string) => Promise<{
      ok: boolean
      agents: import('../../electron/shared/agentWork').AgentWorkStatus[]
      a2aEvents?: Array<{
        id: string
        taskId: string
        kind: 'a2a-request' | 'a2a-reply'
        peer: string
        sourceSessionId: string
        content: string
        at: number
      }>
      promptExports?: Array<{
        boardId: string
        taskId: string
        projectId: string
        state: 'saved' | 'retrying' | 'blocked'
        destinations: {
          project: { path: string | null; state: 'saved' | 'retrying' | 'blocked'; error?: string; updatedAt?: number }
          desktop: { path: string | null; state: 'saved' | 'retrying' | 'blocked'; error?: string; updatedAt?: number }
        }
        attempts: number
        nextRetryAt?: number
        lastError?: string
        updatedAt: number
      }>
      botUsage?: import('../../electron/shared/desktopBotUsage').DesktopBotUsage
      runUsage?: {
        current?: {
          runId: string
          startedAt: number
          finished: boolean
          inputTokens: number
          outputTokens: number
          totalTokens: number
          deltaTokens?: number
          roles: Array<{
            assignee: string
            displayName: string
            inputTokens: number
            outputTokens: number
            totalTokens: number
            deltaTokens?: number
          }>
        }
        previous?: {
          runId: string
          startedAt: number
          finished: boolean
          inputTokens: number
          outputTokens: number
          totalTokens: number
          deltaTokens?: number
          roles: Array<{
            assignee: string
            displayName: string
            inputTokens: number
            outputTokens: number
            totalTokens: number
            deltaTokens?: number
          }>
        }
      }
      dbMtimeMs: number
      activityMtimeMs?: number
      fetchedAt: number
      warning?: string
    }>
    agentStatusMtime: () => Promise<number>
    stopTask: (payload: {
      boardId?: string
      taskId?: string
      projectId?: string
      assignee?: string
      expectedRunId?: number
    }) => Promise<{ ok: boolean; error?: string }>
  }
  /** 我的提示词库（用户级、跨项目）以及节点提示词优化使用的文本大脑。 */
  promptLibrary?: {
    onSyncProgress?: (listener: (progress: import('../../electron/shared/promptSyncProgress').PromptSyncProgress) => void) => () => void
    sync?: (remote?: string) => Promise<{ ok: boolean; prompts?: unknown[]; added?: number; updated?: number; preserved?: number; unchanged?: number; pushed?: number; conflicts?: number; branch?: string; version?: string; error?: string }>
    syncTarget?: () => Promise<{ ok: boolean; target?: { remote: string; branch: string }; error?: string }>
    syncSetup?: (action: import('../../electron/shared/promptSyncSetup').PromptSyncSetupAction) => Promise<import('../../electron/shared/promptSyncSetup').PromptSyncSetupResult>
    syncQr?: (action: import('../../electron/shared/promptSyncSetup').PromptQrAction) => Promise<import('../../electron/shared/promptSyncSetup').PromptQrResult>
    setSyncTarget?: (remote: string, expectedRemote?: string) => Promise<{ ok: boolean; target?: { remote: string; branch: string }; error?: string }>
    uploadCover: (input: { fileName: string; bytes: ArrayBuffer; promptType: 'image' | 'video' }) => Promise<{ url: string; type: 'image' | 'video' }>
    textBrain: () => Promise<{ ok: boolean; brain: { vendor: string; modelKey: string } | null }>
    /** 我的库(用户级·跨项目):手写攒的提示词 CRUD,返回全量供渲染层本地过滤。 */
    userList: () => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
    userAdd: (input: {
      title?: string
      prompt: string
      promptType: 'image' | 'video'
      tags?: string[]
      cover?: { url: string; type: 'image' | 'video' } | null
      referenceImages?: { url: string; title?: string; sourceUrl?: string }[]
    }) => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
    userUpdate: (
      id: string,
      patch: {
        title?: string
        prompt?: string
        promptType?: 'image' | 'video'
        cover?: { url: string; type: 'image' | 'video' } | null
        referenceImages?: { url: string; title?: string; sourceUrl?: string }[]
      },
    ) => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
    userDelete: (id: string) => Promise<{ ok: boolean; prompts: unknown[]; error?: string }>
  }
  /** S4-2b 技术自检结果广播(主进程异步旁路 → 节点 ⚠ 投影)。 */
  review?: {
    onEvent: (callback: (payload: unknown) => void) => () => void
  }
  /** S1b-3 对话持久化(conversation 域独立文件,不混画布 payload)。committedProposal=S6-5 事务回执(审计 A6),形状由画布层校验。 */
  conversations?: {
    read: (projectId: string) => Promise<{ ok: boolean; conversations: PersistedConversationsV3 | null; resetAt?: number }>
    write: (
      projectId: string,
      payload: {
        roles: Record<string, { creation: PersistedConversationArea; generation: PersistedConversationArea }>
        resetAt?: number
        preserveLegacyCanvas?: boolean
        committedProposal?: unknown
      },
    ) => Promise<{ ok: boolean }>
  }
  onboarding: DesktopOnboardingBridge
  /** 版本号 + 检查更新 + 一键更新（功能需求1/2/3）。check/download/install 用户显式触发，进度/状态走 onEvent。 */
  update?: {
    appInfo: () => Promise<DesktopAppInfo>
    check: () => Promise<{ ok: boolean; reason?: string }>
    download: () => Promise<{ ok: boolean }>
    install: () => Promise<{ ok: boolean }>
    /** 手动更新兜底：开浏览器到 CNB 发布页（未签名 mac 无法就地装时用）。 */
    openRelease: () => Promise<{ ok: boolean }>
    onEvent: (callback: (event: DesktopUpdateEvent) => void) => () => void
  }
  /**
   * 应用内代理设置（见 docs/archive/plan/2026-08-01-in-app-proxy-setting.md）。
   * set 会**即时重装 dispatcher**并返回新状态，调用方直接用返回值刷 UI，不必重新 get。
   */
  nativeAccountNetwork?: NativeAccountNetworkBridge
  proxy?: {
    get: () => Promise<{ ok: boolean; status: DesktopProxyStatus }>
    set: (payload: {
      mode: DesktopProxyMode
      customUrl: string
    }) => Promise<{ ok: boolean; status: DesktopProxyStatus }>
    test: () => Promise<{ ok: boolean; result: DesktopProxyProbe; status: DesktopProxyStatus }>
  }
  modelCatalog: ModelCatalogBridge
  nativeMedia?: NativeMediaBridge
  skill: {
    list: () => unknown[]
    exportPackage: (dirName: string) => unknown
    importPackage: (payload: unknown) => unknown
    deleteByDir: (dirName: string) => unknown
  }
  /** 即梦会员（dreamina CLI）：设备码登录/账户检测/安装（可选——老 preload 无此口）。 */
  dreamina?: {
    status: () => Promise<{
      installed: boolean
      loggedIn: boolean
      totalCredit: number | null
      vipLevel: string
      notMaestroVip: boolean
    }>
    loginStart: () => Promise<{ verificationUri: string; userCode: string; deviceCode: string; expiresAt: string }>
    loginPoll: (deviceCode: string) => Promise<{ status: 'success' | 'pending' | 'error'; message: string }>
    logout: () => Promise<{ ok: boolean }>
    install: () => Promise<{ ok: boolean; message: string }>
  }
  /** 独立的 LibTV Agent MCP 授权，与画布 CLI 可同时启用。 */
  libtvMcp?: import('./libtvMcpBridgeTypes').LibtvMcpBridge
  tapnow?: import('./tapnowBridgeTypes').TapnowBridge
  updream?: import('../../electron/catalog/updreamContract').UpdreamBridge
  oiioii?: import('../../electron/catalog/oiioiiContract').OiioiiBridge
  mediaCli?: import('../../electron/catalog/mediaCliContract').MediaCliBridge
  creativeMedia?: import('../../electron/catalog/creativeMediaContract').CreativeMediaBridge
  /** LibTV：本地 CLI 安装、浏览器登录与账户状态。 */
  libtv?: {
    diagnostics?: () => Promise<string>
    video?: import('../../electron/catalog/libtvVideoContract').LibtvVideoBridge
    canvases?: import('./libtvCanvasBridgeTypes').LibtvCanvasBridge
    syncModels?: (force?: boolean) => Promise<{ ok: boolean; updated: number; skipped: number; message: string }>
    status: () => Promise<{
      installed: boolean
      loggedIn: boolean
      account: string
      version: string
      needsUpdate: boolean
      updateAvailable?: boolean
      latestVersion?: string
      connectionState?: 'authenticated' | 'unauthenticated' | 'unavailable'
    }>
    install: () => Promise<{ ok: boolean; message: string }>
    loginStart: () => Promise<{ ok: boolean; message: string }>
    logout: () => Promise<{ ok: boolean }>
  }
  /**
   * 6home：账号密码登录 + **两套连接方式**（纯 HTTP / 浏览器驱动）由用户自选。
   * 两套共用同一持久分区，登录态互通。
   */
  sixhome?: {
    syncModels: () => Promise<{ image: number; video: number }>
    status: () => Promise<{
      loggedIn: boolean
      hasCredentials: boolean
      mode: 'http' | 'browser'
    }>
    login: (input: { username: string; password: string; remember?: boolean }) => Promise<{
      ok: boolean
      loggedIn: boolean
      hasCredentials: boolean
      mode: 'http' | 'browser'
    }>
    logout: () => Promise<{ ok: boolean }>
    setConnectionMode: (mode: 'http' | 'browser') => Promise<{ ok: boolean; mode: 'http' | 'browser' }>
  }
  /** Qoder 本机文本后端（免 Key，走本机 CLI 登录额度）。老 preload 无此口 → 设置页据此显示「需更新」。 */
  qoderAgent?: QoderAgentBridge
  workbuddyAgent?: WorkBuddyAgentBridge
  codexAgent?: CodexAgentBridge
  antigravityAgent?: AntigravityAgentBridge
  doubaoAgent?: DoubaoAgentBridge
  /** 能力核：上报当前打开项目，供外部调用的 A/B 守卫（可选——老 preload 无此口）。 */
  capability?: {
    resolvePendingShotBlocking?: (projectId: string, canvasId: string, imageId: string) => Promise<void>
    onGenerationActivity?: (listener: (running: import('../../electron/shared/canvasGenerationDelivery').GenerationCanvasScope[]) => void) => () => void
    retryGeneration?: (input: { projectId: string; canvasId: string; deliveryId: string }) => Promise<{ status: string; error?: string }>
    validateAdoptedShotBase?: (projectId: string, canvasId: string, videoId: string, imageId: string, deliveryId: string) =>
      Promise<import('../../electron/shared/generationResult').GenerationNodeResult>
    setActiveProject: (projectId: string) => void
    /** 「接入 AI 编程助手」卡：读接入状态 + 各客户端配置片段（类型见 mcpBridgeTypes）。 */
    mcpInfo: () => McpInfo
    mcpInfoAsync?: () => Promise<McpInfo>
    /** 一键写入指定客户端配置的 oxlyc 条目（合并 + 备份）。默认 Claude Code。 */
    installMcp: (client?: string) => { ok: boolean; client: string; configPath: string; backupPath: string | null }
    /** 撤销接入指定客户端：删 oxlyc 条目。默认 Claude Code。 */
    uninstallMcp: (client?: string) => { ok: boolean; client: string }
    /**
     * 实连验证：真起一次**配置里那条**命令握手。可选（老 preload 无此口 → 卡片退回只读配置的老口径）。
     * 「配置里有 oxlyc 这行字」≠「还连得上」：老版本写的脚本已被删、dev 构建钉的 worktree 被删都会失效。
     */
    verifyMcp?: (client?: string) => Promise<McpVerifyResult>
    /** A 模式实时桥：注册处理器，接主进程转发来的外部 MCP 画布读写与生成协议。返回反注册函数。 */
    onApply?: (handler: (op: string, payload: unknown) => unknown | Promise<unknown>) => () => void
  }
}

declare global {
  interface Window {
    oxlycDesktop?: DesktopBridge
  }
}
