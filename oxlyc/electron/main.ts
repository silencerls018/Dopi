import { startEnabledNativeTextBridges, stopNativeTextBridges } from './ai/nativeTextBridgeLifecycle';
import { registerBotWebappPane } from './bots/botWebappPane';
import { app, BrowserWindow, dialog, ipcMain, powerMonitor, protocol, screen, session, shell } from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createActiveProjectInitialization } from "./activeProjectInitialization";
import { createDesktopServiceStartup } from './desktopServiceStartup';
import { listenForProjectArchives } from './window/projectArchiveLaunch';
import { setDesktopStartupReadiness } from './desktopStartupReadiness';
import { contentSecurityPolicyForUrl } from "./contentSecurityPolicy";
import {
  createProject,
  deleteProject,
  diagnoseProject,
  listProjects,
  listProjectsAsync,
  projectDirById,
  resolveProjectRelativePath,
  readProject,
  recoverProject,
  saveProject,
} from "./projects/repository";
import { deleteProjectWithCleanup } from "./projects/projectDeletion";
import { resetProjectTaskHistory } from './projects/projectTaskReset';
import { invalidateAgentWorkStatusCache } from './kanban/agentWorkStatusIpc';
import { registerAssetsIpc } from "./assets/assetsIpc";
import { registerProjectRenameIpc } from "./projects/projectRenameIpc";
import { registerDramaLibraryIpc } from "./dramaAssets/libraryIpc";
import { registerSceneBlockingIpc } from "./sceneBlocking/ipc";
import { registerBlockingBatchIpc } from "./sceneBlocking/batch";
import { registerBlockingGenerationIpc } from "./sceneBlocking/generationIpc";
import { getWritingDirectory } from "./dramaAssets/writingDirectory";
import {
  clearModelCatalogVendorApiKey,
  deleteModelCatalogMapping,
  deleteModelCatalogModel,
  deleteModelCatalogModels,
  deleteModelCatalogVendor,
  ensureBuiltinModelSeeds,
  initializeCatalogKeys,
  exportModelCatalogPackage,
  getModelCatalogHealth,
  importModelCatalogPackage,
  listModelCatalogMappings,
  listModelCatalogModels,
  listModelCatalogVendors,
  upsertModelCatalogMapping,
  upsertModelCatalogModel,
  upsertModelCatalogVendor,
} from "./catalog/catalogStore";
import { runTaskWithIdempotency } from "./submissionLedger";
import { runTaskIpcGuard } from "./tasks/taskIpcGuard";
import { grantTaskSpend } from "./grantTaskSpend";
import { registerNotificationIpc } from "./notificationIpc";
import { openWorkspaceFolder, selectWorkspaceFolder } from "./workspace/workspaceIpc";
import { getProjectsRoot } from "./runtimePaths";
import { openProjectFolderPath, registerProjectArchiveIpc } from "./workspace/projectArchiveIpc";
import { findExtractedProjectFolder } from "./workspace/projectTransfer";
import { listWorkspaceFiles, resolveWorkspaceFilePath } from "./workspace/workspaceFileIndex";
import { registerWorkspaceFileDeleteIpc } from "./workspace/workspaceFileDelete";
import { handleAssistantFile } from './workspace/assistantFile';
import { projectIdFromUrl } from './ai/canvasProjectWindow';
import { activateSceneFolder, deleteSceneFolder, ensureSceneFolder, renameSceneFolder } from "./workspace/sceneFolder";
import { logCrash } from "./crashLog";
import { installMainProcessLifecycle } from "./mainProcessLifecycle";
import { registerHermesAgentChatIpc } from "./ai/hermes/agentChatIpc";
import { registerLibtvMcpIpc } from './catalog/libtvMcpIpc';
import { registerLibtvCanvasIpc } from './catalog/libtvCanvasIpc';
import { registerOiioiiIpc } from './catalog/oiioiiIpc';
import { registerTapnowIpc } from './catalog/tapnowIpc';
import { registerMediaCliIpc } from './catalog/mediaCliIpc';
import { registerCreativeMediaIpc } from './catalog/creativeMediaIpc';
import { registerLibtvVideoIpc } from './catalog/libtvVideoIpc';
import { connectCodexLogin } from './roles/codexLogin';
import { registerHermesRuntimeIpc } from "./ai/hermes/runtimeIpc";
import { initializePortableHermesRuntime, ensurePortableHermesPrepared,
  closePortableHermesRuntime, portableHermesEnabled, portableHermesStatus, setPortableHermesSource, preparePortableHermesRuntime,
  checkPortableHermesUpdate, installPortableHermesUpdate, warmExistingPortableHermes, portableHermesPrepared } from './ai/hermes/portableRuntimeHost';
import { hermesRuntimeManager } from "./ai/hermes/runtimeManager";
import {
  ensureRoleProfile as ensureRoleProfileSync,
  ensureAllRoleProfiles,
  configureA2aForRoleProfiles,
  syncGeneralApiRuntimeToMainProfile,
  syncApiRuntimeToProfile,
  syncCrewApiRuntimes,
} from "./ai/hermes/roleProfileSync";
import { stopQoderAgentBackendOnQuit } from "./ai/qoderAgent/service";
import { registerQoderAgentIpc } from "./ai/qoderAgent/ipc";
import { registerWorkBuddyAgentIpc } from "./ai/workbuddyAgent/ipc";
import { stopWorkBuddyAgentBackendOnQuit } from "./ai/workbuddyAgent/service";
import { registerCodexAgentIpc } from './ai/codexAgent/ipc';
import { registerNativeCanvasIpc } from './ai/nativeCanvas/ipc';
import { stopNativeCanvasWork } from './ai/nativeCanvas/activity';
import { stopCodexAgentBackendOnQuit } from './ai/codexAgent/service';
import { registerAntigravityAgentIpc } from './ai/antigravityAgent/ipc';
import { registerDoubaoAgentIpc } from './ai/doubaoAgent/ipc';
import { stopDoubaoAgentBackendOnQuit } from './ai/doubaoAgent/service';
import { registerNativeMediaIpc } from './ai/nativeMedia/service';
import { stopAntigravityAgentBackendOnQuit } from './ai/antigravityAgent/service';
import { listProjectRoleProfiles } from "./roles/roleProfileStore";
import { provisionFilmCrewProfiles } from "./roles/filmCrewProvision";
import { registerTextStreamIpc, textProgressReporter } from "./ai/textStreamIpc";
import { registerConversationsIpc } from "./conversations/conversationsIpc";
import { setEventLogSecretsProvider } from "./events/eventLogRepository";
import { registerEventsIpc } from "./events/eventsIpc";
import { registerMemoryIpc } from "./memory/memoryIpc";
import { registerPromptLibraryIpc } from "./promptLibrary/promptLibraryIpc";
import { applyProxyAtBoot, registerProxyIpc } from "./proxyIpc";
import { catalogSecretsProvider } from "./events/secretsProvider";
import { registerOnboardingIpc } from "./ai/onboarding/onboardingIpc";
import { registerProviderAdapterIpc } from "./providerAdapter/ipc";
import { registerUpdaterIpc } from "./update/autoUpdater";
import { readMcpInfo, installMcp, uninstallMcp } from "./capabilityCore/mcpConfig";
import { verifyMcp } from "./capabilityCore/mcpVerify";
import { readGenerationActivity } from "./capabilityCore/rendererBridge";
import { GENERATION_ACTIVITY_CHANNEL } from "./shared/canvasGenerationDelivery";
import { registerLocalProtocol, handleOxlycLocalRequest, setHermesRendererOrigin } from "./protocol/localProtocol";
import { startHermesRendererServer } from './protocol/hermesRendererServer';
import { registerPreviewCacheIpc } from './media/previewCache';
import {
  createWindow,
  getRendererUrl,
  isDesktopDev,
  isMainWindowRecreationInProgress,
  recreateMainWindowFromSender,
} from "./window/mainWindowLifecycle";
import { registerScreenshotIpc } from "./screenshot/screenshotIpc";
import { registerVideoAudioSplitIpc } from './video/videoAudioSplitIpc';
import { registerAudioTrimIpc } from './audio/audioTrimIpc';
import { desktopT, registerI18nIpc, setDesktopLocale } from "./i18n";
import { registerSettingsIpc } from "./settings/registerSettingsIpc";
import { registerModelSettingsIpc } from './catalog/settingsIpc';
import { readGraphicsSettings } from "./settings/graphicsSettings";
import { registerProductionRunIpc } from "./productionRun/productionRunIpc";
import { registerRoleProfileIpc } from "./roles/roleProfileIpc";
import { registerAgentWorkStatusIpc } from "./kanban/agentWorkStatusIpc";
import { stopAllProjectWorkersOnExit } from "./kanban/projectBoard";
import { registerUserCrewRevisionIpc } from "./kanban/userCrewRevisionIpc";
import { registerCrewFileChoiceIpc } from './kanban/crewFileChoice';
import { registerScriptImportIpc } from "./files/scriptImportIpc";
import { registerComfyuiIpc } from "./comfyuiIpc";
import { registerSimpaiIpc, stopSimpaiOnExit } from "./simpai/simpaiIpc";
import { registerCustomCallIpc } from "./catalog/customCallIpc";
import { listSkillsForRenderer } from "./skills/skillIpc";
import { deleteUserSkill, exportSkillPackageByName, importSkillPackageToUserDir } from "./skills/skillPackage";
import { registerBotIpc } from "./bots/botIpc";
import { ensureBotProfile } from "./bots/botProfileStore";
import { initializeMusicKeys } from "./music/musicSettings";
import { initializeLibtvMcpKeys } from "./catalog/libtvMcpStore";
import { registerMusicIpc } from "./music/musicHost";
installMainProcessLifecycle(app);
const configuredUserDataDir = String(process.env.OXLYC_ELECTRON_USER_DATA_DIR || "").trim();
if (configuredUserDataDir) {
  // dev-electron.mjs 按 renderer 端口隔离 profile，避免复用旧 Vite chunk/code cache。
  app.setPath("userData", configuredUserDataDir);
}
if (process.env.OXLYC_INPUT_DIAGNOSTICS === "1") {
  const logPath = path.join(app.getPath("userData"), "ipc-stalls.jsonl");
  const record = (kind: string, channel: string, startedAt: number, elapsedMs: number) => {
    if (elapsedMs < 50) return;
    void fs.appendFile(logPath, `${JSON.stringify({ at: Date.now(), kind, channel, startedAt, elapsedMs })}\n`).catch(() => undefined);
  };
  const originalHandle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = ((channel, listener) => originalHandle(channel, (event, ...args) => {
    const startedAt = Date.now();
    const start = performance.now();
    try { return listener(event, ...args); }
    finally { record("handle", channel, startedAt, performance.now() - start); }
  })) as typeof ipcMain.handle;
  const originalEmit = ipcMain.emit.bind(ipcMain);
  ipcMain.emit = ((channel, ...args) => {
    const startedAt = Date.now();
    const start = performance.now();
    try { return originalEmit(channel, ...args); }
    finally { record("on", String(channel), startedAt, performance.now() - start); }
  }) as typeof ipcMain.emit;
}
// Apply before ready: off uses the same GPU-disabled path as the successful A/B test.
// With acceleration on, prefer the discrete GPU unless startup flags explicitly choose otherwise.
if (!readGraphicsSettings().hardwareAccelerationEnabled) {
  app.commandLine.removeSwitch("force_high_performance_gpu");
  app.commandLine.removeSwitch("force_low_power_gpu");
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("disable-software-rasterizer");
  app.disableHardwareAcceleration();
} else if (
  !app.commandLine.hasSwitch("disable-gpu") &&
  !app.commandLine.hasSwitch("force_low_power_gpu") &&
  !app.commandLine.hasSwitch("force_high_performance_gpu") &&
  process.env.OXLYC_DISABLE_HARDWARE_ACCELERATION !== "1"
) {
  app.commandLine.appendSwitch("force_high_performance_gpu");
}
// 开发态进程名是通用 electron.exe。显式绑定与打包配置一致的 AppUserModelID，
// 避免 Windows 任务栏把窗口归到 Electron、使用空白图标或在重启后丢失固定项关联。
if (process.platform === "win32") {
  app.setAppUserModelId(process.env.OXLYC_CANVAS_EDITION === '1' ? "com.oxlyc.canvas" : "com.oxlyc.app");
}
// 单实例锁（能力核前提，docs/archive/plan/2026-06-20）：保证同一 user-data 只有一个 app 实例 = 工程文件的
// 唯一写者，外部 CLI/MCP 才能安全地「app 开着走 RPC、关着走 headless」。隔离实例（eval/promo 用独立
// --user-data-dir）拿到的是各自的锁，不受影响。拿不到锁 = 已有实例在跑 → 让出（聚焦老窗后退出）。
// MCP stdio 模式：Claude Code / Codex 用 oxlyc 自身二进制 + env OXLYC_MCP_STDIO=1 把它拉起当 MCP server
//（见 docs/archive/plan/2026-06-24-packaged-mcp-stdio-server.md）。此模式**绝不抢单实例锁**——否则 GUI 在跑时
// 它会被判第二实例而自杀；也不开窗、不起 IPC，只跑进程内 stdio JSON-RPC（下方 GUI whenReady 由
// hasSingleInstanceLock=false 自动跳过）。
const isMcpStdio = process.env.OXLYC_MCP_STDIO === "1";
const allowE2eMultiInstance = process.env.OXLYC_E2E_ALLOW_MULTI_INSTANCE === "1";
const hasSingleInstanceLock = isMcpStdio ? false : allowE2eMultiInstance ? true : app.requestSingleInstanceLock();
const releaseArchiveOpens = hasSingleInstanceLock ? listenForProjectArchives() : undefined;
if (!isMcpStdio && !allowE2eMultiInstance) {
  if (!hasSingleInstanceLock) {
    app.quit();
  } else {
    app.on("second-instance", () => {
      const [existing] = BrowserWindow.getAllWindows();
      if (existing) {
        if (existing.isMinimized()) existing.restore();
        existing.focus();
      }
    });
  }
}
if (isMcpStdio) {
  void app
    .whenReady()
    .then(async () => {
      const { startMcpStdioServer } = await import("./capabilityCore/mcpStdioServer");
      await startMcpStdioServer();
    })
    .catch((error) => {
      process.stderr.write(`[oxlyc:mcp-stdio] 启动失败: ${error instanceof Error ? error.message : String(error)}\n`);
      app.exit(1);
    });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "hermes-media",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
  {
    scheme: "oxlyc-local",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

const devRemoteDebuggingPort = process.env.OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT;
const lowMemoryMode = process.env.OXLYC_LOW_MEMORY_MODE === "1";
const capabilityCoreDisabled =
  process.env.OXLYC_DISABLE_CAPABILITY_CORE === "1" ||
  (lowMemoryMode && process.env.OXLYC_KEEP_CAPABILITY_CORE !== "1");
let runtimeModulePromise: Promise<typeof import("./runtime")> | null = null;
let capabilityCoreModule: typeof import("./capabilityCore/appIntegration") | null = null;
let capabilityCoreModulePromise: Promise<typeof import("./capabilityCore/appIntegration")> | null = null;
let activeCapabilityProjectId = "";
let closeBotWebappPanes: (() => void) | undefined;
let openingProjectBot: Promise<void> | undefined;
const startupAbort = new AbortController();
let lastCapabilityProjectId = "";
let capabilityPortCache: number | null = null;

function loadRuntimeModule(): Promise<typeof import("./runtime")> {
  runtimeModulePromise ??= import("./runtime");
  return runtimeModulePromise;
}

async function loadCapabilityCoreModule(): Promise<typeof import("./capabilityCore/appIntegration")> {
  if (capabilityCoreModule) return capabilityCoreModule;
  capabilityCoreModulePromise ??= import("./capabilityCore/appIntegration").then((module) => {
    capabilityCoreModule = module;
    return module;
  });
  return capabilityCoreModulePromise;
}

const initializeActiveProjectRoles = createActiveProjectInitialization(async (projectId) => {
  if (!portableHermesPrepared()) return false;
  let succeeded = true;
  // 项目打开/切换时全量同步：补齐每个角色 Profile 的推理提供方，清掉残留 A2A，
  // 供给 Film Crew Kanban。幂等且失败静默：任何一步失败都不阻断项目打开。
  if (projectId) {
    try {
      await ensureAllRoleProfiles(projectId);
    } catch {
      succeeded = false;
      // 角色 Profile 同步失败不阻断项目打开；后续仍可触发。
    }
    // 项目打开/切换时从 Oxlyc 剧组母版恢复 Hermes 岗位内容。
    // 以后修改受管岗位 Skill 时必须同时更新母版与 Hermes 运行版。
    try {
      provisionFilmCrewProfiles();
    } catch {
      succeeded = false;
      // 工具包供给失败不阻断项目打开。
    }
    try {
      await configureA2aForRoleProfiles(projectId);
    } catch {
      succeeded = false;
      // A2A 残留清理失败不阻断项目打开。
    }
  }
  return succeeded;
});

function setActiveCapabilityProject(projectId: string): void {
  activeCapabilityProjectId = String(projectId || "").trim();
  if (activeCapabilityProjectId) lastCapabilityProjectId = activeCapabilityProjectId;
  if (capabilityCoreModule) capabilityCoreModule.setOpenProjectId(activeCapabilityProjectId);
  void import("./tasks/activeProjectFallback").then((m) => m.rememberActiveProjectForTasks(activeCapabilityProjectId));
  // Autosave rebinds the renderer's save target. Preserve identity reporting,
  // but do not mistake the same ID for another project-open event.
  // Explicit API/collaboration settings refreshes bypass this gate.
  void desktopServices.ensureReady().then(() => {
    return initializeActiveProjectRoles(activeCapabilityProjectId);
  }).catch(() => undefined);
}

function getActiveCapabilityPort(): number | null {
  return capabilityPortCache;
}

async function startDesktopCapabilityCore(): Promise<void> {
  const core = await loadCapabilityCoreModule();
  core.setOpenProjectId(activeCapabilityProjectId);
  await core.startCapabilityCore(
    async (payload) => {
      const { runTask } = await loadRuntimeModule();
      return runTask(payload);
    },
    async (payload) => {
      const { fetchTaskResult } = await loadRuntimeModule();
      const { queryCanvasImageSubmission } = await import('./tasks/canvasImageSubmissions');
      return queryCanvasImageSubmission(payload, fetchTaskResult);
    },
  );
  capabilityPortCache = core.getCapabilityPort();
}

function stopDesktopCapabilityCore(): void {
  capabilityCoreModule?.stopCapabilityCore();
  capabilityPortCache = null;
}

function onceRuntimePrepared(task: () => unknown) {
  let complete = false;
  return () => {
    if (complete || !portableHermesPrepared()) return;
    task();
    complete = true;
  };
}
const provisionStartupCrew = onceRuntimePrepared(() => provisionFilmCrewProfiles());
const syncStartupModel = onceRuntimePrepared(() => syncGeneralApiRuntimeToMainProfile());

function notifyStartupServicesReady(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('oxlyc:startup:services-ready');
  }
}

const desktopServices = createDesktopServiceStartup({
  stages: [
    [{ name: 'crew-profiles', start: provisionStartupCrew }],
    [{ name: 'native-text-compatibility', start: async () => {
      const warnings = await startEnabledNativeTextBridges();
      if (warnings.length) console.warn('[oxlyc:compatibility]', warnings.join('；'));
    }, stop: () => { void stopNativeTextBridges().catch(error => console.warn('[oxlyc:compatibility] 关闭失败', error)); } }],
    [{ name: 'model-profile', start: syncStartupModel }],
    [{ name: 'capability-core', start: () => capabilityCoreDisabled ? undefined : startDesktopCapabilityCore(), stop: stopDesktopCapabilityCore }],
  ],
  onError: (name, error) => console.error(`[oxlyc:startup] ${name} 后台初始化失败（画布可继续使用）:`, error),
  onTiming: process.env.OXLYC_STARTUP_DIAGNOSTICS === '1'
    ? (name, elapsed) => console.log(`[oxlyc:startup] ${name}: ${Math.round(elapsed)} ms`) : undefined,
  onReady: () => {
    void initializeActiveProjectRoles(activeCapabilityProjectId);
    notifyStartupServicesReady();
    // MCP registration and explicitly enabled compatibility endpoints precede Hermes consumers.
    // Native accounts and canvas services never wait for an optional download.
    // Even if a user starts downloading during boot, this work is detached.
    void warmExistingPortableHermes().then(async () => {
      if (!portableHermesPrepared()) return;
      provisionStartupCrew();
      syncStartupModel();
      await initializeActiveProjectRoles(activeCapabilityProjectId);
      // Interactive consumers can always start the main gateway on demand. Give a
      // project being opened at launch first use of the Python runtime and disk.
      const options = { signal: startupAbort.signal, ref: false };
      await delay(5000, undefined, options);
      if (openingProjectBot) await Promise.race([openingProjectBot, delay(60_000, undefined, options)]);
      startupAbort.signal.throwIfAborted();
      return hermesRuntimeManager.start();
    }).catch(error => { if (!startupAbort.signal.aborted) console.error('[oxlyc:startup] Agent:', error); });
  },
});
setDesktopStartupReadiness(desktopServices.ensureReady);

if (devRemoteDebuggingPort) {
  app.commandLine.appendSwitch("remote-debugging-port", devRemoteDebuggingPort);
}
if (
  (lowMemoryMode && process.env.OXLYC_KEEP_HARDWARE_ACCELERATION !== "1") ||
  process.env.OXLYC_DISABLE_HARDWARE_ACCELERATION === "1"
) {
  app.disableHardwareAcceleration();
}
if (lowMemoryMode) {
  app.commandLine.appendSwitch("disable-features", "AudioServiceOutOfProcess");
}
if ((lowMemoryMode && process.env.OXLYC_KEEP_GPU_PROCESS !== "1") || process.env.OXLYC_IN_PROCESS_GPU === "1") {
  app.commandLine.appendSwitch("in-process-gpu");
}
// Opt-in low-memory mode for constrained machines. V8 --jitless removes the
// large executable-code reservation that dominates the studio renderer on
// Windows, but it also disables WebAssembly-backed features such as local
// background removal. Keep the default on the full-capability path.
if (lowMemoryMode || process.env.OXLYC_DISABLE_V8_JIT === "1") {
  app.commandLine.appendSwitch("js-flags", "--jitless");
} else if (process.env.OXLYC_V8_FLAGS) {
  app.commandLine.appendSwitch("js-flags", process.env.OXLYC_V8_FLAGS);
}

function registerSyncIpc<TArgs extends unknown[], TResult>(
  channel: string,
  handler: (...args: TArgs) => TResult,
): void {
  ipcMain.on(channel, (event, ...args: TArgs) => {
    try {
      event.returnValue = { ok: true, value: handler(...args) };
    } catch (error) {
      event.returnValue = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
}
/** 前端更新通用模型配置后，立即刷新当前项目所有角色 Profile 的 API runtime。 */
async function syncActiveRoleApiProfiles(): Promise<void> {
  if (!portableHermesPrepared()) return;
  const projectId = activeCapabilityProjectId || lastCapabilityProjectId;
  // The main profile is also an LLM consumer (gateway wake, decision/judge
  // helpers), so update it even when no project is currently open.
  syncGeneralApiRuntimeToMainProfile();
  if (!projectId) {
    scheduleHermesApiRuntimeReload();
    return;
  }
  try {
    await ensureAllRoleProfiles(projectId);
  } catch {
    // 配置保存成功优先；项目切换时还会再次补同步。
  }
  scheduleHermesApiRuntimeReload();
}

let hermesApiRuntimeReloadTimer: NodeJS.Timeout | undefined;
function scheduleHermesApiRuntimeReload(): void {
  if (!portableHermesPrepared()) return;
  if (hermesApiRuntimeReloadTimer) clearTimeout(hermesApiRuntimeReloadTimer);
  // A single frontend save may upsert vendor, key and model in succession.
  // Debounce those writes into one sidecar restart so the new profile .env is
  // loaded immediately without restart storms.
  hermesApiRuntimeReloadTimer = setTimeout(() => {
    hermesApiRuntimeReloadTimer = undefined;
    void hermesRuntimeManager.restart().catch(() => undefined);
  }, 300);
}

async function registerIpc(): Promise<void> {
  registerDramaLibraryIpc();
  registerSceneBlockingIpc();
  registerBlockingBatchIpc();
  registerBlockingGenerationIpc();
  const selectedWorkspaceRoots = new Set<string>();
  // A parent selected for a new child must never authorize opening the parent as a workspace.
  let selectedProjectParent: string | undefined;
  registerI18nIpc();
  // 渲染层崩溃（RootErrorBoundary）也落到同一崩溃日志（P0-8）。
  ipcMain.on("oxlyc:log:renderer-crash", (_event, message: unknown) => logCrash("renderer", String(message)));
  // 窗口控制（Windows 自绘标题栏）：只注册一次，作用于发起请求的那个窗口（fromWebContents），
  // 而非闭包捕获某个窗口实例——后者会在第二次 createWindow（重开库/activate）时重复注册 handle 抛错、崩窗。
  ipcMain.handle("oxlyc:window:minimize", (event) => BrowserWindow.fromWebContents(event.sender)?.minimize());
  ipcMain.on("oxlyc:window:set-color-scheme", (event, scheme: unknown) => {
    if (scheme !== "light" && scheme !== "dark") return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed() || win.getBackgroundColor() === "#00000000") return;
    // sRGB equivalents of --oxlyc-bg in tailwind.config.ts. Native window colors do not accept OKLCH.
    win.setBackgroundColor(scheme === "dark" ? "#13110f" : "#fbfaf8");
  });
  ipcMain.handle("oxlyc:window:maximize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle("oxlyc:window:set-fullscreen", (event, fullscreen: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || typeof fullscreen !== "boolean") return false;
    win.setFullScreen(fullscreen);
    return win.isFullScreen();
  });
  ipcMain.handle("oxlyc:window:get-fullscreen", (event) =>
    BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false,
  );
  ipcMain.handle("oxlyc:window:close", (event) => BrowserWindow.fromWebContents(event.sender)?.close());
  registerSyncIpc("oxlyc:projects:list", listProjects);
  ipcMain.handle('oxlyc:projects:reset-task-history', async (_event, projectId: unknown) => {
    const result = await resetProjectTaskHistory(String(projectId || ''));
    invalidateAgentWorkStatusCache();
    return result;
  });
  ipcMain.handle("oxlyc:projects:list-async", () => listProjectsAsync());
  registerSyncIpc("oxlyc:projects:create", (record: unknown) => {
    if (record && typeof record === "object" && typeof (record as { rootPath?: unknown }).rootPath === "string") {
      throw new Error("Use oxlyc:workspace:open-folder to create or open folder-backed projects");
    }
    const parent = (record as { parentPath?: unknown } | null)?.parentPath;
    if (parent !== undefined && (typeof parent !== 'string' || (parent !== getProjectsRoot() && parent !== selectedProjectParent))) {
      throw new Error('请先在目录选择器中选择项目位置');
    }
    const project = createProject(record);
    if (parent !== undefined) selectedProjectParent = undefined;
    return project;
  });
  registerSyncIpc("oxlyc:projects:read", readProject);
  registerProjectRenameIpc();
  ipcMain.handle("oxlyc:projects:read-async", (_event, projectId: unknown) => readProject(String(projectId || "")));
  ipcMain.handle("oxlyc:projects:diagnose", (_event, projectId: unknown) => diagnoseProject(String(projectId || "")));
  ipcMain.handle("oxlyc:projects:recover", (_event, projectId: unknown) => recoverProject(String(projectId || "")));
  registerSyncIpc("oxlyc:projects:save", saveProject);
  ipcMain.handle("oxlyc:projects:save-async", (_event, projectId: unknown, record: unknown) =>
    saveProject(String(projectId || ""), record),
  );
  registerSyncIpc("oxlyc:projects:delete", deleteProject);
  ipcMain.handle("oxlyc:projects:delete-async", (_event, projectId: unknown) =>
    deleteProjectWithCleanup(String(projectId || "")),
  );
  ipcMain.on("oxlyc:app:reopen-library-window", (event) => {
    recreateMainWindowFromSender(event.sender, { preserveRoute: false, reason: "reopen library window" });
  });
  ipcMain.on("oxlyc:app:hard-reload-window", (event) => {
    recreateMainWindowFromSender(event.sender, { preserveRoute: true, reason: "hard reload window" });
  });
  registerSyncIpc("oxlyc:model-catalog:vendors:list", listModelCatalogVendors);
  registerSyncIpc("oxlyc:model-catalog:models:list", listModelCatalogModels);
  registerModelSettingsIpc(syncActiveRoleApiProfiles);
  registerSyncIpc("oxlyc:model-catalog:mappings:list", listModelCatalogMappings);
  ipcMain.handle("oxlyc:model-catalog:mappings:list-async", (_event, params: unknown) => listModelCatalogMappings(params));
  registerSyncIpc("oxlyc:model-catalog:health", getModelCatalogHealth);
  registerSyncIpc("oxlyc:model-catalog:vendor:upsert", (payload: unknown) => {
    const result = upsertModelCatalogVendor(payload);
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:vendor:delete", (vendorKey: unknown) => {
    const result = deleteModelCatalogVendor(String(vendorKey || ""));
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:vendor-api-key:clear", (vendorKey: unknown) => {
    const result = clearModelCatalogVendorApiKey(String(vendorKey || ""));
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:model:upsert", (payload: unknown) => {
    const result = upsertModelCatalogModel(payload);
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:model:delete", (vendorKey: unknown, modelKey: unknown) => {
    const result = deleteModelCatalogModel(String(vendorKey || ""), String(modelKey || ""));
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:models:delete", (payload: unknown) => {
    const result = deleteModelCatalogModels(payload as Parameters<typeof deleteModelCatalogModels>[0]);
    syncActiveRoleApiProfiles();
    return result;
  });
  registerSyncIpc("oxlyc:model-catalog:mapping:upsert", upsertModelCatalogMapping);
  registerSyncIpc("oxlyc:model-catalog:mapping:delete", deleteModelCatalogMapping);
  registerSyncIpc("oxlyc:model-catalog:export", exportModelCatalogPackage);
  ipcMain.handle("oxlyc:model-catalog:import", async (_event, payload: unknown) => {
    const result = await importModelCatalogPackage(payload);
    await syncActiveRoleApiProfiles();
    return result;
  });
  // ComfyUI 域 IPC（探测/导入/缺件对账）全住 electron/comfyuiIpc.ts（main.ts 800 行门腾空间）。
  registerComfyuiIpc(registerSyncIpc);
  registerSimpaiIpc();
  await registerMusicIpc();
  // 自定义调用域（契约/AI 指令/试跑）住 electron/catalog/customCallIpc.ts（同上，腾 800 行门）。
  registerCustomCallIpc(registerSyncIpc);
  // 系统通知（任务跑完且窗口失焦时）住 electron/notificationIpc.ts，同样为 800 行门腾空间。
  // 静态 import 而非惰性 require：该文件只依赖 electron 本身，载入零成本，且不吃 no-require-imports 警告配额。
  registerNotificationIpc();
  // Skill / Playbook 域（业务函数在 electron/skills/*，这里只接同步 IPC 管道）。
  registerSyncIpc("oxlyc:skill:list", listSkillsForRenderer);
  registerSyncIpc("oxlyc:skill:export", (dirName: unknown) =>
    exportSkillPackageByName(String(dirName || ""), Date.now()),
  );
  registerSyncIpc("oxlyc:skill:import", importSkillPackageToUserDir);
  registerSyncIpc("oxlyc:skill:delete", (dirName: unknown) => deleteUserSkill(String(dirName || "")));

  ipcMain.handle("oxlyc:model-catalog:docs:fetch", async (_event, payload) => {
    const { fetchModelCatalogDocs } = await import("./catalog/catalogCommit");
    return fetchModelCatalogDocs(payload);
  });
  // 即梦会员（dreamina CLI）：设备码登录/账户检测/安装（异步，spawn 本地 CLI）。
  ipcMain.handle("oxlyc:dreamina:status", async () => {
    const { dreaminaStatus } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaStatus();
  });
  ipcMain.handle("oxlyc:dreamina:login-start", async () => {
    const { dreaminaLoginStart } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaLoginStart();
  });
  ipcMain.handle("oxlyc:dreamina:login-poll", async (_event, deviceCode: unknown) => {
    const { dreaminaLoginPoll } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaLoginPoll(String(deviceCode || ""));
  });
  ipcMain.handle("oxlyc:dreamina:logout", async () => {
    const { dreaminaLogout } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaLogout();
  });
  ipcMain.handle("oxlyc:dreamina:install", async () => {
    const { dreaminaInstall } = await import("./catalog/dreaminaLoginIpc");
    return dreaminaInstall();
  });
  registerLibtvMcpIpc();
  registerLibtvCanvasIpc();
  registerOiioiiIpc();
  registerTapnowIpc();
  registerMediaCliIpc();
  registerCreativeMediaIpc();
  registerLibtvVideoIpc();
  ipcMain.handle('oxlyc:libtv:diagnostics', async () => (await import('./catalog/libtvDiagnostics')).libtvDiagnostics());
  // LibTV（Live TV 无线画布）：浏览器回调式登录/状态/登出（本地 libtv CLI，异步 spawn）。
  ipcMain.handle("oxlyc:libtv:status", async () => {
    const { libtvStatus } = await import("./catalog/libtvLoginIpc");
    return libtvStatus();
  });
  ipcMain.handle("oxlyc:libtv:sync-models", async (_event, force: unknown) => {
    const { syncLibtvModels } = await import("./catalog/libtvModelSync");
    return syncLibtvModels(force === true);
  });
  ipcMain.handle("oxlyc:libtv:install", async () => {
    const { libtvInstall } = await import("./catalog/libtvLoginIpc");
    return libtvInstall();
  });
  ipcMain.handle("oxlyc:libtv:login-start", async () => {
    const { libtvLoginStart } = await import("./catalog/libtvLoginIpc");
    return libtvLoginStart();
  });
  ipcMain.handle("oxlyc:libtv:logout", async () => {
    const { libtvLogout } = await import("./catalog/libtvLoginIpc");
    return libtvLogout();
  });
  // 6home：登录只有账号密码一条路；**连接方式两套**（纯 HTTP / 浏览器驱动），用户自选。
  ipcMain.handle("oxlyc:sixhome:sync-models", async () => {
    const { sixhomeSyncModelsRequest } = await import("./catalog/sixhomeLoginIpc");
    return sixhomeSyncModelsRequest();
  });
  ipcMain.handle("oxlyc:sixhome:status", async () => {
    const { sixhomeConnectionStatus } = await import("./catalog/sixhomeLoginIpc");
    return sixhomeConnectionStatus();
  });
  ipcMain.handle("oxlyc:sixhome:login", async (_event, input: unknown) => {
    const { sixhomeLoginRequest } = await import("./catalog/sixhomeLoginIpc");
    const payload = (input || {}) as { username?: unknown; password?: unknown; remember?: unknown };
    return sixhomeLoginRequest({
      username: String(payload.username ?? ""),
      password: String(payload.password ?? ""),
      remember: payload.remember !== false,
    });
  });
  ipcMain.handle("oxlyc:sixhome:logout", async () => {
    const { sixhomeLogoutRequest } = await import("./catalog/sixhomeLoginIpc");
    return sixhomeLogoutRequest();
  });
  ipcMain.handle("oxlyc:sixhome:connection-mode", async (_event, mode: unknown) => {
    const { sixhomeSetConnectionModeRequest } = await import("./catalog/sixhomeLoginIpc");
    return sixhomeSetConnectionModeRequest(mode);
  });
  registerProjectArchiveIpc();
  ipcMain.handle("oxlyc:workspace:select-folder", async (_event, purpose?: unknown) => {
    const selection = await selectWorkspaceFolder(
      { showOpenDialog: (options) => dialog.showOpenDialog(options) },
      purpose === 'project-parent' ? { projectParentDefault: getProjectsRoot() } : {},
    );
    if (!selection.canceled && !('rejected' in selection)) {
      if (purpose === 'project-parent') selectedProjectParent = selection.rootPath;
      else selectedWorkspaceRoots.add(selection.rootPath);
    }
    return selection;
  });
  ipcMain.handle("oxlyc:workspace:open-folder", (_event, payload) =>
    openWorkspaceFolder(payload, {
      createProject,
      findProjectFolder: findExtractedProjectFolder,
      openProjectFolder: openProjectFolderPath,
      selectedRootPaths: selectedWorkspaceRoots,
      confirmInitialize: async (rootPath) => {
        const result = await dialog.showMessageBox({
          type: "question",
          buttons: [desktopT("common.cancel"), desktopT("common.initialize")],
          defaultId: 1,
          cancelId: 0,
          message: desktopT("workspace.initializeTitle"),
          detail: desktopT("workspace.initializeDetail", { path: rootPath }),
        });
        return result.response === 1;
      },
    }),
  );
  ipcMain.handle("oxlyc:workspace:list-files", (_event, payload) => {
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const project = readProject(projectId) as { lastKnownRootPath?: unknown } | null;
    const rootPath = typeof project?.lastKnownRootPath === "string" ? project.lastKnownRootPath : "";
    if (!rootPath) throw new Error("Project folder is unavailable");
    return listWorkspaceFiles({
      rootPath,
      maxFiles:
        typeof (payload as { limit?: unknown } | null)?.limit === "number"
          ? (payload as { limit: number }).limit
          : undefined,
    });
  });
  ipcMain.handle("oxlyc:workspace:reveal-file", (_event, payload) => {
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    const relativePath = String((payload as { relativePath?: unknown } | null)?.relativePath || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const project = readProject(projectId) as { lastKnownRootPath?: unknown } | null;
    const rootPath = typeof project?.lastKnownRootPath === "string" ? path.resolve(project.lastKnownRootPath) : "";
    if (!rootPath) throw new Error("Project folder is unavailable");
    const absolutePath = resolveWorkspaceFilePath(rootPath, relativePath);
    shell.showItemInFolder(absolutePath);
    return { ok: true };
  });
  registerWorkspaceFileDeleteIpc({ readProject });
  ipcMain.handle('oxlyc:workspace:assistant-file', (event, payload) => {
    if (payload?.action === 'preview' && (event.senderFrame?.parent || projectIdFromUrl(event.sender.getURL()) !== payload.projectId)) {
      throw new Error('请在图片所属的项目中预览。');
    }
    return handleAssistantFile(payload, projectDirById, shell, resolveProjectRelativePath);
  });
  ipcMain.handle("oxlyc:workspace:reveal-project-folder", (_event, payload) => {
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const project = readProject(projectId) as { lastKnownRootPath?: unknown } | null;
    const rootPath = typeof project?.lastKnownRootPath === "string" ? path.resolve(project.lastKnownRootPath) : "";
    if (!rootPath) throw new Error("Project folder is unavailable");
    void shell.openPath(rootPath);
    return { ok: true };
  });
  ipcMain.handle("oxlyc:workspace:scene-folder-ensure", (_event, payload) => {
    const raw = payload as { projectId?: unknown; name?: unknown } | null;
    return { ok: true, ...ensureSceneFolder(String(raw?.projectId || ''), raw?.name) };
  });
  ipcMain.handle("oxlyc:workspace:scene-folder-activate", (_event, payload) => {
    const raw = payload as { projectId?: unknown; name?: unknown } | null;
    return { ok: true, ...activateSceneFolder(String(raw?.projectId || ''), raw?.name) };
  });
  ipcMain.handle("oxlyc:workspace:scene-folder-reveal", async (_event, payload) => {
    const raw = payload as { projectId?: unknown; name?: unknown } | null;
    const info = ensureSceneFolder(String(raw?.projectId || ''), raw?.name);
    const error = await shell.openPath(info.absolutePath);
    if (error) throw new Error(error);
    return { ok: true, ...info };
  });
  ipcMain.handle("oxlyc:workspace:scene-folder-rename", (_event, payload) => {
    const raw = payload as { projectId?: unknown; oldName?: unknown; newName?: unknown } | null;
    return { ok: true, ...renameSceneFolder(String(raw?.projectId || ''), raw?.oldName, raw?.newName) };
  });
  ipcMain.handle("oxlyc:workspace:scene-folder-delete", (_event, payload) => {
    const raw = payload as { projectId?: unknown; name?: unknown } | null;
    return { ok: true, ...deleteSceneFolder(String(raw?.projectId || ''), raw?.name) };
  });
  ipcMain.handle("oxlyc:model-catalog:mapping:test", async (_event, id, payload) => {
    const { testModelCatalogMapping } = await import("./catalog/catalogCommit");
    return testModelCatalogMapping(id, payload);
  });
  ipcMain.handle("oxlyc:assets:import-remote-url", async (_event, payload) => {
    const { importRemoteAsset } = await loadRuntimeModule();
    return importRemoteAsset(payload);
  });
  ipcMain.handle("oxlyc:assets:list", async (_event, payload) => {
    const { listProjectAssetsAsync } = await loadRuntimeModule();
    return listProjectAssetsAsync(payload);
  });
  registerAssetsIpc();
  registerSettingsIpc({
    onCollaborationChanged: () => {
      if (!activeCapabilityProjectId || !portableHermesPrepared()) return;
      void ensureAllRoleProfiles(activeCapabilityProjectId).then(() => hermesRuntimeManager.restart()).catch(() => undefined);
    },
  });
  ipcMain.handle("oxlyc:video:extract-frame", async (_event, payload) => {
    const { extractVideoFrameToAsset } = await import("./video/extractVideoFrame");
    return extractVideoFrameToAsset(payload);
  });
  registerVideoAudioSplitIpc();
  registerAudioTrimIpc();
  ipcMain.handle("oxlyc:video:extract-filmstrip", async (_event, payload) => {
    const { extractVideoFilmstripToAsset } = await import("./video/extractVideoFrame");
    return extractVideoFilmstripToAsset(payload);
  });
  registerScreenshotIpc();
  registerPreviewCacheIpc();
  ipcMain.handle("oxlyc:video:detect-shot-cuts", async (_event, payload) => {
    const { detectShotCuts } = await import("./video/detectShotCuts");
    return detectShotCuts(payload);
  });
  ipcMain.handle("oxlyc:media:asset-info", async (_event, payload) => {
    const { readMediaAssetInfo } = await import("./media/mediaAssetInfo");
    return readMediaAssetInfo(payload);
  });
  ipcMain.handle("oxlyc:video:generate-depth", async (_event, payload) => {
    const { generateDepthVideo } = await import("./video/depthVideo");
    return generateDepthVideo(payload as never);
  });
  ipcMain.handle("oxlyc:image:decompose-layers", async (_event, payload) => {
    const { decomposeLayers } = await import("./image/decomposeLayers");
    return decomposeLayers(payload);
  });
  ipcMain.handle("oxlyc:scene3d:frames-to-video", async (_event, payload) => {
    const { framesToVideoAsset } = await import("./video/framesToVideo");
    return framesToVideoAsset(payload);
  });
  // 估价不产生生成授权。
  ipcMain.handle("oxlyc:tasks:preview-cost", async (_event, payload) => {
    const { previewGenerationCost } = await import("./catalog/generationCost");
    return previewGenerationCost(payload);
  });
  ipcMain.handle("oxlyc:tasks:grant-spend", (_event, payload) => grantTaskSpend(payload));
  // 提交幂等包在 IPC 边界：渲染层每次提交（含控制器重试）都经此，同 idempotencyKey 的提交内核 at-most-once
  // （堵「提交瞬间丢回执 → 重试 → 二次下单」；query 类 oxlyc:tasks:result 不包，查结果本就免费）。
  ipcMain.handle("oxlyc:tasks:run", (event, payload, progressId?: string) =>
    runTaskIpcGuard(payload, async () => {
      const { runTask } = await loadRuntimeModule();
      const { recordCanvasImageSubmission } = await import('./tasks/canvasImageSubmissions');
      return runTaskWithIdempotency(payload, () => recordCanvasImageSubmission(payload, () => runTask(payload, textProgressReporter(event.sender, progressId))));
    }),
  );
  ipcMain.handle("oxlyc:tasks:result", (_event, payload) =>
    runTaskIpcGuard(payload, async () => {
      const { fetchTaskResult } = await loadRuntimeModule();
      const { queryCanvasImageSubmission } = await import('./tasks/canvasImageSubmissions');
      return queryCanvasImageSubmission(payload, fetchTaskResult);
    }),
  );
  // 能力核 A/B 守卫：renderer 在打开/切换/关闭项目时上报当前打开的 projectId，
  // 让外部调用拒绝直写「正在窗口里编辑」的工程（防内存 store 回盘覆盖，见 capabilityCore/rpcServer）。
  ipcMain.on("oxlyc:capability:active-project", (_event, projectId: unknown) =>
    setActiveCapabilityProject(String(projectId || "")),
  );
  // 「接入 AI 编程助手」卡：读接入状态/配置片段 + 一键写入/撤销 ~/.claude.json 的 mcpServers.oxlyc。
  registerSyncIpc("oxlyc:capability:mcp-info", () => readMcpInfo(getActiveCapabilityPort()));
  ipcMain.handle("oxlyc:capability:mcp-info-async", () => readMcpInfo(getActiveCapabilityPort()));
  ipcMain.handle(GENERATION_ACTIVITY_CHANNEL, readGenerationActivity);
  ipcMain.handle('oxlyc:capability:resolve-pending-shot-blocking', async (_event, projectId:string, canvasId:string, imageId:string) => {
    if (!projectId || projectId !== activeCapabilityProjectId || ![canvasId,imageId].every(id => typeof id === 'string' && id.trim() && id.length <= 200))
      throw new Error('找不到当前项目中的站位图。');
    const { createRendererGateway } = await import('./capabilityCore/gateway');
    const { resolvePendingShotBlocking } = await import('./capabilityCore/resolvePendingShotBlocking');
    await resolvePendingShotBlocking(createRendererGateway(projectId),projectId,canvasId,imageId);
  });
  ipcMain.handle('oxlyc:capability:validate-adopted-shot-base', async (_event, projectId: string, canvasId: string,
    videoId: string, imageId: string, deliveryId: string) => {
    if (![projectId, canvasId, videoId, imageId, deliveryId].every(id => typeof id === 'string' && id.trim() && id.length <= 200))
      throw new Error('缺少核对已采用站位底图所需的项目、画布或交付记录。');
    const { validateAdoptedShotBase } = await import('./capabilityCore/adoptShotDelivery');
    return validateAdoptedShotBase(projectId, canvasId, videoId, imageId, deliveryId);
  });
  ipcMain.handle('oxlyc:capability:retry-generation', async (_event, input: { projectId: string; canvasId: string; deliveryId: string }) => {
    const { readGenerationDelivery, deliverSavedGeneration } = await import('./capabilityCore/generationDeliveries');
    const { createRendererGateway } = await import('./capabilityCore/gateway');
    const delivery = readGenerationDelivery(String(input?.projectId || ''), String(input?.deliveryId || ''));
    if (delivery.canvasId !== input.canvasId) throw new Error('生成结果不属于当前画布');
    return deliverSavedGeneration(delivery, createRendererGateway(delivery.projectId));
  });
  registerSyncIpc("oxlyc:capability:mcp-install", installMcp);
  registerSyncIpc("oxlyc:capability:mcp-uninstall", uninstallMcp);
  // 实连验证（异步：真起一次配置里那条命令握手）。「配置里有这行字」≠「还连得上」，见 mcpVerify 头注释。
  ipcMain.handle("oxlyc:capability:mcp-verify", (_event, client: unknown) =>
    verifyMcp(typeof client === "string" ? client : undefined),
  );
  registerHermesAgentChatIpc({
    connectCodexLogin,
    createClient: () => hermesRuntimeManager.createClient(),
    // 每个角色 = 一个 Hermes Profile（multiplex）：
    // 导演/编剧/摄影/灯光/美术以及自定义角色都走 /p/<roleId> 独立路由，
    // 角色 SOUL/skills/memory 在同步器里落到对应 Profile。
    createRoleClient: (roleId) => hermesRuntimeManager.createClientForRole(roleId),
    createBotClient: (profile) => hermesRuntimeManager.createClientForProfile(profile),
    reloadCanvasTools: (profile) => hermesRuntimeManager.reloadCanvasTools(profile),
    ensureBotProfile,
    ensureRoleProfile: async (projectId, roleId, runtime) => {
      const role = listProjectRoleProfiles(projectId).find((item) => item.id === roleId);
      if (!role) return false;
      const profile = await ensureRoleProfileSync(projectId, role, { throwOnError: true });
      if (!profile) return false;
      if (runtime) syncApiRuntimeToProfile(runtime, profile.home);
      if (roleId === 'director') await syncCrewApiRuntimes(projectId);
      return true;
    },
  });
  const projectBotTicket = async (projectId: string, signal: AbortSignal, connecting: () => void) => {
    await desktopServices.ensureReady();
    signal.throwIfAborted();
    if (projectId !== activeCapabilityProjectId || !capabilityCoreModule?.getMcpHttpPort())
      throw new Error('请在项目画布服务就绪后重新打开 BOT 模式。');
    const { prepareBotWebapp } = await import('./bots/prepareBotWebapp');
    await initializeActiveProjectRoles(projectId);
    const { home, profile, preflight } = await prepareBotWebapp(projectId, signal);
    signal.throwIfAborted();
    connecting();
    return hermesRuntimeManager.projectWebappTicket(home, profile, signal, preflight);
  };
  closeBotWebappPanes = registerBotWebappPane((projectId, signal, connecting) => {
    const ticket = projectBotTicket(projectId, signal, connecting);
    const settled = ticket.then(() => {}, () => {});
    openingProjectBot = settled;
    void settled.then(() => { if (openingProjectBot === settled) openingProjectBot = undefined; });
    return ticket;
  });
  registerHermesRuntimeIpc({
    probe: () => hermesRuntimeManager.probe(),
    openWebapp: async projectId => {
      await desktopServices.ensureReady();
      if (projectId !== activeCapabilityProjectId) throw new Error('当前项目已切换，请从目标画布重新打开 Hermes。');
      const port = capabilityCoreModule?.getMcpHttpPort();
      if (!port) throw new Error('DOPI 画布 MCP 服务尚未就绪，请稍后重试。');
      const { ensureToken } = await import('./capabilityCore/security');
      const { registerOxlycMcpInHermes } = await import('./capabilityCore/hermesMcpRegistration');
      if (!registerOxlycMcpInHermes({ url: `http://127.0.0.1:${port}/mcp`, token: ensureToken(), officialWebapp: true }))
        throw new Error('无法把画布 MCP 服务注册到 Hermes 当前配置。');
      await hermesRuntimeManager.openOfficialWebapp();
    },
  }, {
    enabled: portableHermesEnabled, status: portableHermesStatus, setSource: setPortableHermesSource, prepare: preparePortableHermesRuntime,
    checkUpdate: checkPortableHermesUpdate, installUpdate: installPortableHermesUpdate,
  });
  registerTextStreamIpc();
  registerConversationsIpc();
  registerEventsIpc();
  registerMemoryIpc();
  registerRoleProfileIpc();
  registerQoderAgentIpc();
  registerWorkBuddyAgentIpc();
  registerCodexAgentIpc();
  registerNativeCanvasIpc();
  registerAntigravityAgentIpc();
  registerDoubaoAgentIpc();
  registerNativeMediaIpc(notifyStartupServicesReady);
  registerBotIpc();
  registerAgentWorkStatusIpc();
  registerCrewFileChoiceIpc(ipcMain, projectDirById);
  const promptExportLedgerPath = path.join(app.getPath("userData"), "prompt-export-ledger-v1.json");
  registerUserCrewRevisionIpc(ipcMain, {
    ledgerPath: promptExportLedgerPath,
    resolveProjectRoot: projectDirById,
  });
  // Hermes owns task completion and handoffs. No app-owned assembly, acceptance,
  // automatic rework, or background publication participates in its workflow.
  registerScriptImportIpc();
  registerPromptLibraryIpc();
  registerProxyIpc();
  registerOnboardingIpc();
  registerProviderAdapterIpc();
  registerProductionRunIpc();
  registerUpdaterIpc();
  // S4-1 评测安全铁律:事件落盘前,已配置的 vendor key 精确匹配脱敏(形态兜底之外的地基)。
  setEventLogSecretsProvider(catalogSecretsProvider);
}
// COOP/COEP 开 cross-origin isolation（ONNX 的 SharedArrayBuffer 需要），但有两类桌面场景必须跳过：
// 1) Playwright/E2E：CDP target 握手会卡死（_electron.launch / connectOverCDP 都连不上）。
// 2) Windows frame:false 自绘标题栏：Electron 31/Chromium 在 COOP/COEP 下会把
//    -webkit-app-region: drag 命中测试全部返回 HTCLIENT，导致真实窗口无法拖动。
// 注：只关 isolation，CSP 仍照常注入（安全基线不降）。相关 WASM/ONNX 能力在这些场景退到非 SAB 路径。
const SKIP_CROSS_ORIGIN_ISOLATION = process.env.OXLYC_E2E === "1";
let hermesRenderer: Awaited<ReturnType<typeof startHermesRendererServer>> | undefined;
const SKIP_CROSS_ORIGIN_ISOLATION_FOR_WINDOWS_FRAMELESS = process.platform === "win32";

function installContentSecurityPolicy(targetSession: Electron.Session): void {
  const crossOriginIsolationDisabled =
    lowMemoryMode ||
    SKIP_CROSS_ORIGIN_ISOLATION ||
    SKIP_CROSS_ORIGIN_ISOLATION_FOR_WINDOWS_FRAMELESS ||
    process.env.OXLYC_DISABLE_CROSS_ORIGIN_ISOLATION === "1";
  targetSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = contentSecurityPolicyForUrl(details.url, isDesktopDev, hermesRenderer?.url, getRendererUrl());
    if (!csp) { callback({ responseHeaders: details.responseHeaders }); return; }
    const responseHeaders: Record<string, string[]> = {
      ...details.responseHeaders,
      "Content-Security-Policy": [csp],
    };
    if (!crossOriginIsolationDisabled) {
      // ONNX Runtime Web 需要 SharedArrayBuffer 才能多线程推理；SharedArrayBuffer 要求 renderer 跨源隔离。
      responseHeaders["Cross-Origin-Opener-Policy"] = ["same-origin"];
      responseHeaders["Cross-Origin-Embedder-Policy"] = ["require-corp"];
    }
    callback({
      responseHeaders,
    });
  });
}

// 非主实例（没拿到单实例锁）不启动 UI / RPC——已让出给老实例（second-instance 已聚焦它）。
// 单实例锁本身在文件顶部定义（main 与本批独立都加了同一锁，合并去重，根治全局 index 并发覆盖）。
if (hasSingleInstanceLock)
  app
    .whenReady()
    .then(async () => {
      await Promise.all([initializeCatalogKeys(true), initializeMusicKeys(), initializeLibtvMcpKeys()]);
      initializePortableHermesRuntime(async () => {
        provisionFilmCrewProfiles();
        syncGeneralApiRuntimeToMainProfile();
        await initializeActiveProjectRoles(activeCapabilityProjectId);
        notifyStartupServicesReady();
      });
      setDesktopLocale(app.getLocale());
      // Prepare the editable starter on first desktop launch, including before any project exists.
      // The picker can retry or select a new folder if this profile is temporarily read-only.
      try { getWritingDirectory(); } catch (error) { console.warn('[writing-skills] Could not initialize the user directory', error); }
      registerLocalProtocol();
      hermesRenderer = await startHermesRendererServer(handleOxlycLocalRequest);
      setHermesRendererOrigin(hermesRenderer.url);
      ipcMain.handle('oxlyc:hermes:renderer-url', async () => {
        await ensurePortableHermesPrepared();
        return hermesRenderer!.url;
      });
      installContentSecurityPolicy(session.defaultSession);
      // 视口度量粘滞自愈：高 DPI 缩放下睡眠唤醒/显示度量变化可能让 Chromium 布局视口
      // 卡在旧尺寸（症状：画布被挤到上半屏、下半露底色）。事件到时用一次 CSS zoom
      // 抖动逼渲染层重取视口度量；页面缩放走 webContents.setZoomLevel，与此不冲突。
      const kickRendererViewport = (): void => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (win.isDestroyed()) continue;
          win.webContents
            .executeJavaScript(
              `(() => { const el = document.documentElement; el.style.zoom = '1.0001';` +
                ` requestAnimationFrame(() => { el.style.zoom = ''; window.dispatchEvent(new Event('resize')); }); })()`,
            )
            .catch(() => {});
        }
      };
      screen.on("display-metrics-changed", kickRendererViewport);
      powerMonitor.on("resume", kickRendererViewport);
      // A locked OS keyring at startup can become available later.
      powerMonitor.on("unlock-screen", () => {
        void Promise.all([initializeCatalogKeys(true), initializeMusicKeys(), initializeLibtvMcpKeys()])
          .catch(() => console.warn("[oxlyc:desktop] 暂时无法重新加载系统凭据。"));
      });
      // 写入内置模型种子（Seedance 等主流模型档案）；幂等、存在即跳过，不覆盖用户已有记录。
      // sync 且渲染层一进库就读 catalog → 须在 createWindow 前完成。
      try {
        ensureBuiltinModelSeeds();
      } catch (error) {
        console.error("[oxlyc:desktop] ensureBuiltinModelSeeds failed:", error);
      }
      // Resolve the global route before any account probe/native process starts.
      await applyProxyAtBoot().catch(error => console.error('[oxlyc:desktop] proxy boot failed:', error));
      await registerIpc();
      const mainWindow = await createWindow();
      releaseArchiveOpens?.();
      // Let Chromium present the shell before account probes/profile I/O. Hidden
      // windows may not run rAF, so the bounded fallback also permits background use.
      await Promise.race([
        mainWindow.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))').catch(() => undefined),
        new Promise<void>(resolve => setTimeout(resolve, 1000)),
      ]);
      if (process.env.OXLYC_STARTUP_DIAGNOSTICS === '1') console.log('[oxlyc:startup] window ready; background services released');
      desktopServices.windowReady(lowMemoryMode ? 3000 : 750);
      void import("./catalog/relayNativeWireUpgrade").then((m) => m.scheduleRelayNativeWireUpgrade()).catch(() => {});
      setTimeout(
        () => {
          // 全局截图热键：默认关，只有用户在设置里开过才会真注册（见 screenshot/screenshotHotkey.ts）。
          void import("./screenshot/screenshotHotkey")
            .then(({ applyScreenshotHotkey }) => applyScreenshotHotkey())
            .catch((error) => console.error("[oxlyc:desktop] screenshot hotkey boot failed:", error));
          // Proxy setup already completed before native account startup.
          void import("./vendor/vendorBaseFallbackBoot")
            .then((m) => m.configureVendorBaseFallbackAtBoot())
            .catch((error) => console.error("[oxlyc:desktop] vendor base fallback boot failed:", error));
        },
        lowMemoryMode ? 15000 : 3000,
      );

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          void createWindow().catch((error) => {
            console.error("[oxlyc:desktop] failed to recreate window:", error);
          });
        }
      });
    })
    .catch((error) => {
      logCrash("startup", error);
      app.quit();
    });

app.on("window-all-closed", () => {
  if (isMainWindowRecreationInProgress()) return;
  if (process.platform !== "darwin") app.quit();
});

// 退出时停止当前桌面服务和所属后台任务。
app.on("before-quit", () => {
  startupAbort.abort();
  closeBotWebappPanes?.();
  stopNativeCanvasWork();
  closePortableHermesRuntime();
  desktopServices.stop();
  hermesRenderer?.close();
  stopSimpaiOnExit();
  try {
    const stoppedWorkers = stopAllProjectWorkersOnExit();
    if (stoppedWorkers > 0) console.log(`[oxlyc:desktop] stopped ${stoppedWorkers} Kanban worker(s) on quit`);
  } catch (error) {
    console.error("[oxlyc:desktop] failed to stop Kanban workers on quit:", error);
  }
  hermesRuntimeManager.stop();
  // Qoder 本机文本后端：关监听。不动 catalog 的 enabled——下次启动仍按用户开关恢复。
  stopQoderAgentBackendOnQuit();
  stopWorkBuddyAgentBackendOnQuit();
  stopCodexAgentBackendOnQuit();
  stopAntigravityAgentBackendOnQuit();
  stopDoubaoAgentBackendOnQuit();
  // 能力核退出清理：清实例广告 + 关 RPC，让外部探测立刻知道「app 已关」。同步、不抛。
  stopDesktopCapabilityCore();
});
